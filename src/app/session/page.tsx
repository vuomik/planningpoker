'use client';

import { useEffect, useState, useRef, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { getPubNubClient } from '@/lib/pubnub';
import PubNub from 'pubnub';

type Player = {
  name: string;
  vote: string | null;
  reasons?: string[];
  confidence?: 'high' | 'medium' | 'low' | null;
  comment?: string;
  lastSeen?: number;
};

type HistoryEntry = {
  storyName: string;
  estimate: string;
  timestamp: number;
};

type SessionState = {
  players: Record<string, Player>;
  isRevealed: boolean;
  currentStory?: string;
  history?: HistoryEntry[];
};

const FIBONACCI = ['0', '1', '2', '3', '5', '8', '13', '21', '34', '55', '89', '?', '☕'];

const PRESET_REASONS = [
  'Unknown requirements',
  'Technical complexity',
  'Testing effort',
  'Dependencies',
  'External team waiting',
  'Data migration',
  'New technology'
];

const OUTLIER_REASONS = [
  'API already exists',
  'Requirements clarified',
  'Another team finishes dependency',
  'Testing scope reduced',
  'Design/Architecture simplified',
  'No data migration needed'
];

function SessionContent() {
  const searchParams = useSearchParams();
  const sessionId = searchParams.get('id');
  const router = useRouter();

  const [name, setName] = useState('');
  const [hasJoined, setHasJoined] = useState(false);
  const [isHost, setIsHost] = useState(false);
  const [state, setState] = useState<SessionState>({ players: {}, isRevealed: false, currentStory: '', history: [] });
  
  // Local voting inputs (for current player)
  const [myVote, setMyVote] = useState<string | null>(null);
  const [localReasons, setLocalReasons] = useState<string[]>([]);
  const [localConfidence, setLocalConfidence] = useState<'high' | 'medium' | 'low' | null>(null);
  const [localComment, setLocalComment] = useState('');

  // UI state
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [storyInput, setStoryInput] = useState('');
  const [finalEstimateInput, setFinalEstimateInput] = useState('5');
  const [modalType, setModalType] = useState<'privacy' | 'terms' | 'about' | null>(null);

  const isHostRef = useRef(isHost);
  const stateRef = useRef(state);
  const nameRef = useRef(name);
  const pubnubRef = useRef<PubNub | null>(null);

  useEffect(() => { isHostRef.current = isHost; }, [isHost]);
  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => { nameRef.current = name; }, [name]);

  // Sync story input when received from host/PubNub
  useEffect(() => {
    if (state.currentStory !== undefined) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStoryInput(state.currentStory);
    }
  }, [state.currentStory]);

  useEffect(() => {
    if (!sessionId) return;

    const hostFlag = localStorage.getItem(`host_${sessionId}`);
    if (hostFlag) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsHost(true);
      const savedState = localStorage.getItem(`state_${sessionId}`);
      if (savedState) {
        try {
          setState(JSON.parse(savedState));
        } catch {
          // invalid JSON
        }
      }
    }

    const storedName = localStorage.getItem(`name_${sessionId}`);
    if (storedName) {
      setName(storedName);
      joinSession(storedName);
    }

    return () => {
      if (storedName) {
        leaveSession(storedName);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  useEffect(() => {
    if (!hasJoined || !sessionId) return;

    const pubnub = getPubNubClient();
    pubnubRef.current = pubnub;
    const channelName = `session-${sessionId}`;

    const listener = {
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      message: (event: any) => {
        const data = event.message;
        if (isHostRef.current) {
          handleEventAsHost(data);
        } else {
          if (data.action === 'sync') {
            setState(data.state);
            if (nameRef.current) {
              const serverPlayer = data.state.players[nameRef.current];
              if (serverPlayer) {
                setMyVote(serverPlayer.vote);
                // If vote is reset by host, clear local state
                if (!serverPlayer.vote) {
                  setLocalReasons([]);
                  setLocalConfidence(null);
                  setLocalComment('');
                }
              }
            }
          }
        }
      }
    };

    pubnub.addListener(listener);
    pubnub.subscribe({ channels: [channelName] });

    // Start Ping interval to announce presence
    const pingInterval = setInterval(() => {
      publishAction({ action: 'ping', name: nameRef.current });
    }, 10000);

    // Immediately notify others when the window/tab is closed
    const handleBeforeUnload = () => {
      if (nameRef.current) {
        pubnub.publish({
          channel: channelName,
          message: { action: 'leave', name: nameRef.current }
        });
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      clearInterval(pingInterval);
      window.removeEventListener('beforeunload', handleBeforeUnload);

      if (nameRef.current) {
        pubnub.publish({
          channel: channelName,
          message: { action: 'leave', name: nameRef.current }
        });
      }

      pubnub.removeListener(listener);
      pubnub.unsubscribe({ channels: [channelName] });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasJoined, sessionId]);

  // Host-side cleanup interval for inactive players (heartbeat check)
  useEffect(() => {
    if (!isHost || !sessionId) return;

    const cleanupInterval = setInterval(() => {
      const now = Date.now();
      const newState = { 
        ...stateRef.current, 
        players: { ...stateRef.current.players } 
      };
      let shouldSync = false;

      for (const [pName, p] of Object.entries(newState.players)) {
        // Skip checking ourselves
        if (pName === nameRef.current) continue;

        // If player has not pinged for 20 seconds, prune them
        if (p.lastSeen && now - p.lastSeen > 20000) {
          delete newState.players[pName];
          shouldSync = true;
        }
      }

      if (shouldSync) {
        setState(newState);
        syncState(newState);
      }
    }, 5000);

    return () => clearInterval(cleanupInterval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, sessionId]);

  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  async function publishAction(body: any) {
    if (!sessionId || !pubnubRef.current) return;
    try {
      await pubnubRef.current.publish({
        channel: `session-${sessionId}`,
        message: body
      });
    } catch (err) {
      console.error("Failed to publish to PubNub", err);
    }
  }

  async function syncState(stateToSync: SessionState) {
    localStorage.setItem(`state_${sessionId}`, JSON.stringify(stateToSync));
    await publishAction({ action: 'sync', state: stateToSync });
  }

  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  function handleEventAsHost(data: any) {
    // If it's just a sync echoed back to us, ignore it
    if (data.action === 'sync') return;

    const newState = { 
      ...stateRef.current, 
      players: { ...stateRef.current.players },
      history: stateRef.current.history || []
    };
    let shouldSync = false;

    switch (data.action) {
      case 'join':
      case 'ping':
        if (data.name) {
          if (!newState.players[data.name]) {
            newState.players[data.name] = { 
              name: data.name, 
              vote: null, 
              reasons: [], 
              confidence: null, 
              comment: '', 
              lastSeen: Date.now() 
            };
          } else {
            newState.players[data.name].lastSeen = Date.now();
          }
          shouldSync = true;
        }
        break;
      case 'vote':
        if (data.name && newState.players[data.name]) {
          newState.players[data.name].vote = data.vote;
          newState.players[data.name].reasons = data.reasons || [];
          newState.players[data.name].confidence = data.confidence || null;
          newState.players[data.name].comment = data.comment || '';
          newState.players[data.name].lastSeen = Date.now();
          shouldSync = true;
        }
        break;
      case 'leave':
        if (data.name && newState.players[data.name]) {
          delete newState.players[data.name];
          shouldSync = true;
        }
        break;
      case 'setStory':
        newState.currentStory = data.currentStory;
        shouldSync = true;
        break;
      case 'saveHistory':
        if (data.entry) {
          newState.history = [...newState.history!, data.entry];
          shouldSync = true;
        }
        break;
    }

    if (shouldSync) {
      setState(newState);
      syncState(newState);
      
      // Update our own vote state if we were the ones voting
      if (data.name === nameRef.current && data.action === 'vote') {
        setMyVote(data.vote);
      }
    }
  }

  async function joinSession(playerName: string) {
    localStorage.setItem(`name_${sessionId}`, playerName);
    setName(playerName);
    setHasJoined(true);

    if (isHostRef.current) {
      setTimeout(async () => {
        await publishAction({ action: 'join', name: playerName });
      }, 500);
    } else {
      await publishAction({ action: 'join', name: playerName });
    }
  }

  async function leaveSession(playerName: string) {
    await publishAction({ action: 'leave', name: playerName });
  }

  // Submit vote with all active local context
  async function submitVote(value: string) {
    const newVote = myVote === value ? null : value;
    setMyVote(newVote);
    
    await publishAction({ 
      action: 'vote', 
      name: nameRef.current, 
      vote: newVote,
      reasons: newVote ? localReasons : [],
      confidence: newVote ? localConfidence : null,
      comment: newVote ? localComment : ''
    });
  }

  // Toggle reason selection during voting
  async function toggleReason(reason: string) {
    const nextReasons = localReasons.includes(reason)
      ? localReasons.filter(r => r !== reason)
      : [...localReasons, reason];
    
    setLocalReasons(nextReasons);
    
    // Sync context update if already voted
    if (myVote) {
      await publishAction({
        action: 'vote',
        name: nameRef.current,
        vote: myVote,
        reasons: nextReasons,
        confidence: localConfidence,
        comment: localComment
      });
    }
  }

  // Select confidence level during voting
  async function selectConfidence(level: 'high' | 'medium' | 'low') {
    const nextConfidence = localConfidence === level ? null : level;
    setLocalConfidence(nextConfidence);
    
    // Sync context update if already voted
    if (myVote) {
      await publishAction({
        action: 'vote',
        name: nameRef.current,
        vote: myVote,
        reasons: localReasons,
        confidence: nextConfidence,
        comment: localComment
      });
    }
  }

  // Change comment during voting
  async function handleCommentChange(val: string) {
    setLocalComment(val);
    
    // Sync context update if already voted
    if (myVote) {
      await publishAction({
        action: 'vote',
        name: nameRef.current,
        vote: myVote,
        reasons: localReasons,
        confidence: localConfidence,
        comment: val
      });
    }
  }

  async function flipCards() {
    const newState = { ...stateRef.current, isRevealed: true };
    setState(newState);
    syncState(newState);
  }

  async function resetRound() {
    const newState = { ...stateRef.current, isRevealed: false };
    for (const p in newState.players) {
      newState.players[p].vote = null;
      newState.players[p].reasons = [];
      newState.players[p].confidence = null;
      newState.players[p].comment = '';
    }
    setState(newState);
    syncState(newState);
  }

  // Save current story estimation to history & start new round
  async function saveAndReset() {
    const newEntry: HistoryEntry = {
      storyName: state.currentStory || 'Untitled Task',
      estimate: finalEstimateInput,
      timestamp: Date.now()
    };

    // Save locally to this browser's cross-session history
    if (typeof window !== 'undefined') {
      try {
        const savedGlobal = localStorage.getItem('planning_poker_global_history');
        const globalHistory = savedGlobal ? JSON.parse(savedGlobal) : [];
        localStorage.setItem('planning_poker_global_history', JSON.stringify([...globalHistory, newEntry]));
      } catch {
        // ignore
      }
    }

    const newState = { 
      ...stateRef.current, 
      isRevealed: false,
      currentStory: '', // reset story
      history: [...(stateRef.current.history || []), newEntry]
    };

    // Reset votes
    for (const p in newState.players) {
      newState.players[p].vote = null;
      newState.players[p].reasons = [];
      newState.players[p].confidence = null;
      newState.players[p].comment = '';
    }

    setState(newState);
    syncState(newState);
  }

  // Sync current story from Host to all players
  function handleStoryInputChange(val: string) {
    setStoryInput(val);
    publishAction({ action: 'setStory', currentStory: val });
  }

  // Combine session history and global storage history (deduplicated)
  function getCombinedHistory(): HistoryEntry[] {
    let globalHist: HistoryEntry[] = [];
    if (typeof window !== 'undefined') {
      try {
        const savedGlobal = localStorage.getItem('planning_poker_global_history');
        if (savedGlobal) globalHist = JSON.parse(savedGlobal);
      } catch {
        // ignore
      }
    }
    const sessionHist = state.history || [];
    const combined = [...sessionHist];
    
    globalHist.forEach(g => {
      if (!combined.some(s => s.storyName.toLowerCase() === g.storyName.toLowerCase() && Math.abs(s.timestamp - g.timestamp) < 5000)) {
        combined.push(g);
      }
    });
    return combined;
  }

  // Find analogous similar stories based on matching terms
  function getSimilarStories(currentText: string): HistoryEntry[] {
    if (!currentText || currentText.trim() === '') return [];
    const words = currentText.toLowerCase().split(/\s+/).filter(w => w.length > 2);
    if (words.length === 0) return [];

    const combinedHistory = getCombinedHistory();
    const scored = combinedHistory
      .map(entry => {
        let score = 0;
        const entryNameLower = entry.storyName.toLowerCase();
        words.forEach(word => {
          if (entryNameLower.includes(word)) score += 1;
        });
        return { entry, score };
      })
      .filter(item => item.score > 0)
      .sort((a, b) => b.score - a.score || b.entry.timestamp - a.entry.timestamp);

    const seen = new Set<string>();
    const result: HistoryEntry[] = [];
    for (const item of scored) {
      if (!seen.has(item.entry.storyName.toLowerCase())) {
        seen.add(item.entry.storyName.toLowerCase());
        result.push(item.entry);
      }
      if (result.length >= 4) break;
    }
    return result;
  }

  // Outlier detection using Fibonacci indices
  function getOutliersAndConsensus(playersList: Player[]) {
    const numericPlayers = playersList.filter(p => p.vote && FIBONACCI.includes(p.vote) && p.vote !== '?' && p.vote !== '☕');
    if (numericPlayers.length < 3) {
      return { outliers: [], consensusVote: null };
    }

    const numericFib = ['0', '1', '2', '3', '5', '8', '13', '21', '34', '55', '89'];
    const mapped = numericPlayers.map(p => {
      const idx = numericFib.indexOf(p.vote!);
      return { player: p, index: idx };
    }).filter(m => m.index !== -1);

    const sortedMapped = [...mapped].sort((a, b) => a.index - b.index);
    const len = sortedMapped.length;
    let medianIndex = 0;
    if (len % 2 === 1) {
      medianIndex = sortedMapped[Math.floor(len / 2)].index;
    } else {
      medianIndex = (sortedMapped[len / 2 - 1].index + sortedMapped[len / 2].index) / 2;
    }

    const distances = mapped.map(item => {
      const dist = Math.abs(item.index - medianIndex);
      return { ...item, dist };
    });

    const maxDist = Math.max(...distances.map(d => d.dist));
    
    // If maximum deviation from median is >= 1.5 steps in Fibonacci index space
    const outliers: Player[] = [];
    if (maxDist >= 1.5) {
      distances.forEach(d => {
        if (d.dist >= 1.5) {
          outliers.push(d.player);
        }
      });
    }

    const consensusIndex = Math.round(medianIndex);
    const consensusVote = numericFib[Math.min(Math.max(consensusIndex, 0), numericFib.length - 1)];

    return { outliers, consensusVote };
  }

  const players = Object.values(state.players);
  const { outliers, consensusVote } = getOutliersAndConsensus(players);
  const similarStories = getSimilarStories(state.currentStory || '');

  // Check if I am an outlier player after reveal
  const isMeOutlier = state.isRevealed && outliers.some(o => o.name === name);

  if (!sessionId) {
    return (
      <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div className="glass-panel animate-fade-in" style={{ padding: '40px', textAlign: 'center', maxWidth: '400px', width: '90%' }}>
          <h2 style={{ marginBottom: '16px' }}>Invalid Session</h2>
          <p style={{ color: 'rgba(255,255,255,0.7)', marginBottom: '24px' }}>No session ID was specified in the URL query string.</p>
          <button className="btn-primary" onClick={() => router.push('/')} style={{ width: '100%' }}>
            Go Home
          </button>
        </div>
      </main>
    );
  }

  if (!hasJoined) {
    return (
      <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div className="glass-panel animate-fade-in" style={{ padding: '40px', textAlign: 'center', maxWidth: '400px', width: '90%' }}>
          <h2 style={{ marginBottom: '24px' }}>Join Session</h2>
          <input 
            type="text" 
            className="input-field" 
            placeholder="Enter your name" 
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && name.trim() && joinSession(name.trim())}
            style={{ marginBottom: '24px' }}
            autoFocus
          />
          <button 
            className="btn-primary" 
            onClick={() => name.trim() && joinSession(name.trim())}
            style={{ width: '100%' }}
          >
            Join Table
          </button>
        </div>
      </main>
    );
  }

  // Compile confidence vote summary counts
  const confidenceCounts = players.reduce((acc, p) => {
    if (p.vote && p.confidence) {
      acc[p.confidence] = (acc[p.confidence] || 0) + 1;
    }
    return acc;
  }, {} as Record<'high' | 'medium' | 'low', number>);

  // Compile voting reasons counts
  const reasonCounts = players.reduce((acc, p) => {
    if (p.vote && p.reasons) {
      p.reasons.forEach(r => {
        acc[r] = (acc[r] || 0) + 1;
      });
    }
    return acc;
  }, {} as Record<string, number>);

  return (
    <main className="container" style={{ padding: '24px', display: 'flex', flexDirection: 'column', minHeight: '100vh' }}>
      
      {/* Sidebar Toggle Button */}
      <button className="sidebar-toggle-btn" onClick={() => setSidebarOpen(!sidebarOpen)} title="View Session History">
        📜
      </button>

      {/* History Sidebar */}
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-header">
          <h3 style={{ margin: 0 }}>Estimation Panel</h3>
          <button style={{ color: 'white', fontSize: '1.25rem' }} onClick={() => setSidebarOpen(false)}>×</button>
        </div>
        <div className="sidebar-content">
          
          {/* Similar Stories Section */}
          <div style={{ marginBottom: '32px' }}>
            <h4 className="sidebar-section-title">Similar Past Stories</h4>
            {similarStories.length > 0 ? (
              similarStories.map((story, i) => (
                <div key={i} className="history-item">
                  <span className="history-item-name" title={story.storyName}>{story.storyName}</span>
                  <span className="history-item-val">{story.estimate} pts</span>
                </div>
              ))
            ) : (
              <p style={{ color: 'rgba(255,255,255,0.4)', fontSize: '0.85rem' }}>
                {state.currentStory ? "No matching analogous stories found." : "Type a task name to search analogous estimates."}
              </p>
            )}
          </div>

          {/* Session History Section */}
          <div>
            <h4 className="sidebar-section-title">Session History</h4>
            {state.history && state.history.length > 0 ? (
              state.history.map((story, i) => (
                <div key={i} className="history-item">
                  <span className="history-item-name" title={story.storyName}>{story.storyName}</span>
                  <span className="history-item-val">{story.estimate} pts</span>
                </div>
              ))
            ) : (
              <p style={{ color: 'rgba(255,255,255,0.4)', fontSize: '0.85rem' }}>No stories estimated in this session yet.</p>
            )}
          </div>

        </div>
      </aside>

      {/* Header */}
      <header className="glass-panel animate-fade-in" style={{ padding: '16px 24px', display: 'flex', flexWrap: 'wrap', gap: '16px', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
        <div style={{ flex: '1 1 300px' }}>
          <h2 style={{ fontSize: '1.25rem', margin: 0 }}>Room Table</h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
            <span style={{ fontSize: '0.8rem', color: 'rgba(255,255,255,0.5)' }}>Topic:</span>
            <input
              type="text"
              placeholder={isHost ? "Enter active task name (e.g. User Profile Edit)..." : "No active task..."}
              disabled={!isHost}
              value={storyInput}
              onChange={e => handleStoryInputChange(e.target.value)}
              style={{
                background: 'transparent',
                border: isHost ? '1px solid rgba(255,255,255,0.1)' : 'none',
                color: 'white',
                padding: '4px 8px',
                borderRadius: '4px',
                fontSize: '0.9rem',
                width: '100%',
                maxWidth: '350px',
                outline: 'none'
              }}
            />
          </div>
        </div>
        
        {isHost && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
            {state.isRevealed && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'rgba(255,255,255,0.05)', padding: '6px 12px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)' }}>
                <span style={{ fontSize: '0.85rem', color: 'rgba(255,255,255,0.7)' }}>Record Points:</span>
                <select
                  value={finalEstimateInput}
                  onChange={e => setFinalEstimateInput(e.target.value)}
                  style={{ background: '#0f172a', color: 'white', border: '1px solid var(--glass-border)', borderRadius: '4px', padding: '4px 8px', fontSize: '0.85rem', outline: 'none' }}
                >
                  {FIBONACCI.filter(f => f !== '?' && f !== '☕').map(f => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
                <button className="btn-primary" style={{ padding: '6px 12px', fontSize: '0.85rem' }} onClick={saveAndReset}>
                  Save & Reset
                </button>
              </div>
            )}
            <button className="btn-secondary" onClick={resetRound}>Reset</button>
            <button className="btn-primary" onClick={flipCards} disabled={state.isRevealed}>Flip Cards</button>
          </div>
        )}
      </header>

      {/* Outlier and Consensus Summary Banner */}
      {state.isRevealed && (
        <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '24px' }}>
          
          {/* Outliers Alert */}
          {outliers.length > 0 && (
            <div className="outlier-banner">
              <span>⚠️</span>
              <div>
                <strong>Outliers identified:</strong> {outliers.map(o => `${o.name} (${o.vote} pts)`).join(', ')} differ most from the group. Want them to explain first?
              </div>
            </div>
          )}

          {/* Aggregate Concerns & Confidence */}
          <div className="glass-panel" style={{ padding: '16px 20px', display: 'flex', flexWrap: 'wrap', gap: '24px', fontSize: '0.9rem' }}>
            
            {/* Reasons Count Breakdown */}
            {Object.keys(reasonCounts).length > 0 && (
              <div style={{ flex: '1 1 250px' }}>
                <strong style={{ display: 'block', marginBottom: '8px', color: 'rgba(255,255,255,0.7)' }}>Main concerns highlighted:</strong>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {Object.entries(reasonCounts).map(([reason, count]) => (
                    <span key={reason} style={{ background: 'rgba(59, 130, 246, 0.1)', border: '1px solid rgba(59, 130, 246, 0.2)', padding: '4px 10px', borderRadius: '12px', fontSize: '0.8rem', color: '#60a5fa' }}>
                      ✓ {reason} ({count})
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Confidence Count Breakdown */}
            {Object.keys(confidenceCounts).length > 0 && (
              <div style={{ flex: '1 1 200px' }}>
                <strong style={{ display: 'block', marginBottom: '8px', color: 'rgba(255,255,255,0.7)' }}>Confidence votes:</strong>
                <div style={{ display: 'flex', gap: '12px', fontSize: '0.85rem' }}>
                  {confidenceCounts.high && <span style={{ color: '#4ade80' }}>🟢 High ({confidenceCounts.high})</span>}
                  {confidenceCounts.medium && <span style={{ color: '#fde047' }}>🟡 Medium ({confidenceCounts.medium})</span>}
                  {confidenceCounts.low && <span style={{ color: '#fca5a5' }}>🔴 Low ({confidenceCounts.low})</span>}
                </div>
              </div>
            )}

          </div>
        </div>
      )}

      {/* Players Cards Grid */}
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '40px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '32px', justifyContent: 'center', maxWidth: '950px' }}>
          {players.map(p => {
            const isOutlier = state.isRevealed && outliers.some(o => o.name === p.name);
            return (
              <div key={p.name} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', animation: 'fadeIn 0.3s ease', position: 'relative' }}>
                
                {/* Outlier highlighting border */}
                <div 
                  className="glass-panel"
                  style={{
                    width: '110px', height: '150px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: '2rem', fontWeight: 'bold', marginBottom: '12px',
                    position: 'relative',
                    background: state.isRevealed 
                      ? (p.vote ? 'linear-gradient(135deg, rgba(59, 130, 246, 0.2), rgba(139, 92, 246, 0.2))' : 'rgba(0,0,0,0.2)')
                      : (p.vote ? '#3b82f6' : 'rgba(0,0,0,0.2)'),
                    color: state.isRevealed ? '#fff' : 'transparent',
                    transition: 'all 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275)',
                    transform: state.isRevealed ? 'rotateY(0deg)' : (p.vote ? 'rotateY(180deg)' : 'rotateY(0deg)'),
                    boxShadow: isOutlier 
                      ? '0 0 25px rgba(239, 68, 68, 0.6)' 
                      : (state.isRevealed && p.vote ? '0 0 20px rgba(59, 130, 246, 0.4)' : undefined),
                    border: isOutlier
                      ? '2px solid #ef4444'
                      : (p.vote ? '1px solid rgba(59, 130, 246, 0.5)' : '1px solid var(--glass-border)')
                  }}
                >
                  {isOutlier && (
                    <span style={{ position: 'absolute', top: '-8px', right: '-8px', background: '#ef4444', color: 'white', borderRadius: '50%', width: '22px', height: '22px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 'bold', border: '2px solid #0f172a' }} title="Outlier vote">
                      !
                    </span>
                  )}
                  <span style={{ transform: state.isRevealed ? 'rotateY(0deg)' : 'rotateY(-180deg)', display: 'block', transition: 'all 0.4s' }}>
                    {state.isRevealed ? (p.vote || '⏳') : ''}
                  </span>
                </div>

                <span style={{ fontSize: '1rem', fontWeight: 500, color: p.name === name ? '#60a5fa' : '#fff' }}>
                  {p.name} {p.name === name && '(You)'}
                </span>

                {/* Post-reveal details (Reasons, Confidence, Comments) */}
                {state.isRevealed && p.vote && (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '130px', marginTop: '6px' }}>
                    
                    {/* Confidence Tag */}
                    {p.confidence && (
                      <span className="player-confidence-tag" style={{
                        color: p.confidence === 'high' ? '#4ade80' : p.confidence === 'medium' ? '#fde047' : '#fca5a5'
                      }}>
                        {p.confidence === 'high' ? '🟢 High' : p.confidence === 'medium' ? '🟡 Med' : '🔴 Low'}
                      </span>
                    )}

                    {/* Reasons Tag */}
                    {p.reasons && p.reasons.length > 0 && (
                      <div className="player-reasons-list">
                        {p.reasons.slice(0, 3).map((r, i) => (
                          <span key={i} className="player-reason-tag" title={r}>{r}</span>
                        ))}
                        {p.reasons.length > 3 && <span className="player-reason-tag">+{p.reasons.length - 3} more</span>}
                      </div>
                    )}

                    {/* Comments */}
                    {p.comment && (
                      <div className="comment-bubble" title={p.comment}>
                        💬 &quot;{p.comment}&quot;
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {players.length === 0 && (
            <p style={{ color: 'rgba(255,255,255,0.5)' }}>Waiting for players...</p>
          )}
        </div>
      </div>

      {/* Outlier prompt: "What would change your estimate?" */}
      {isMeOutlier && consensusVote && (
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '24px', zIndex: 5 }}>
          <div className="glass-panel animate-fade-in" style={{ padding: '20px', maxWidth: '600px', width: '100%', border: '1px solid rgba(239, 68, 68, 0.4)' }}>
            <h4 style={{ color: '#fca5a5', marginBottom: '8px', fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>💡</span> You voted {myVote}. What would make this a {consensusVote}?
            </h4>
            <p style={{ fontSize: '0.8rem', color: 'rgba(255,255,255,0.6)', marginBottom: '12px' }}>
              Select factors that would reduce/change your estimate and discuss with the team.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
              {OUTLIER_REASONS.map(reason => {
                const isSelected = localReasons.includes(reason);
                return (
                  <button 
                    key={reason} 
                    className={`reason-chip ${isSelected ? 'selected' : ''}`}
                    onClick={() => toggleReason(reason)}
                    style={{ fontSize: '0.75rem', padding: '4px 10px' }}
                  >
                    {isSelected ? '✓' : '+'} {reason}
                  </button>
                );
              })}
            </div>
            <input 
              type="text" 
              className="input-field" 
              style={{ padding: '8px 12px', fontSize: '0.85rem' }} 
              placeholder="Add additional context to explain your estimate..." 
              value={localComment}
              onChange={e => handleCommentChange(e.target.value)}
            />
          </div>
        </div>
      )}

      {/* Voter Settings Input Panel (Visible before cards are revealed) */}
      {!state.isRevealed && (
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '120px' }}>
          <div className="glass-panel voting-context-panel animate-fade-in" style={{ width: '100%', maxWidth: '650px' }}>
            
            {/* Row 1: Confidence selector */}
            <div style={{ marginBottom: '16px' }}>
              <div className="context-section-title">Confidence rating:</div>
              <div className="confidence-selector">
                <button 
                  className={`confidence-btn ${localConfidence === 'high' ? 'selected' : ''}`} 
                  data-level="high"
                  onClick={() => selectConfidence('high')}
                >
                  🟢 High
                </button>
                <button 
                  className={`confidence-btn ${localConfidence === 'medium' ? 'selected' : ''}`} 
                  data-level="medium"
                  onClick={() => selectConfidence('medium')}
                >
                  🟡 Medium
                </button>
                <button 
                  className={`confidence-btn ${localConfidence === 'low' ? 'selected' : ''}`} 
                  data-level="low"
                  onClick={() => selectConfidence('low')}
                >
                  🔴 Low
                </button>
              </div>
            </div>

            {/* Row 2: Reasons selection */}
            <div style={{ marginBottom: '16px' }}>
              <div className="context-section-title">Tag primary concerns (optional):</div>
              <div className="reasons-grid">
                {PRESET_REASONS.map(reason => {
                  const isSelected = localReasons.includes(reason);
                  return (
                    <button 
                      key={reason} 
                      className={`reason-chip ${isSelected ? 'selected' : ''}`}
                      onClick={() => toggleReason(reason)}
                    >
                      {isSelected ? '✓' : '+'} {reason}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Row 3: Live comments */}
            <div>
              <div className="context-section-title">Attach notes/comment (revealed later):</div>
              <input 
                type="text" 
                className="input-field" 
                placeholder="e.g. Underestimating testing scope, API already exists..."
                value={localComment}
                onChange={e => handleCommentChange(e.target.value)}
              />
            </div>

          </div>
        </div>
      )}

      {/* Floating Fibonacci Vote selector bar */}
      <div style={{ position: 'fixed', bottom: '60px', left: '50%', transform: 'translateX(-50%)', width: '100%', maxWidth: '900px', padding: '0 24px', zIndex: 10 }}>
        <div className="glass-panel animate-fade-in" style={{ padding: '20px', display: 'flex', gap: '12px', overflowX: 'auto', justifyContent: 'center' }}>
          {FIBONACCI.map(val => (
            <button 
              key={val}
              onClick={() => !state.isRevealed && submitVote(val)}
              disabled={state.isRevealed}
              className="glass-panel"
              style={{
                minWidth: '60px', height: '80px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '1.25rem', fontWeight: 'bold', flexShrink: 0,
                cursor: state.isRevealed ? 'not-allowed' : 'pointer',
                background: myVote === val ? 'linear-gradient(135deg, var(--primary), var(--accent))' : undefined,
                transform: myVote === val ? 'translateY(-10px)' : 'translateY(0)',
                transition: 'all 0.2s',
                opacity: state.isRevealed ? 0.5 : 1,
                border: myVote === val ? '1px solid rgba(255,255,255,0.3)' : '1px solid var(--glass-border)'
              }}
              onMouseOver={e => {
                if (!state.isRevealed && myVote !== val) e.currentTarget.style.transform = 'translateY(-5px)';
              }}
              onMouseOut={e => {
                if (!state.isRevealed && myVote !== val) e.currentTarget.style.transform = 'translateY(0)';
              }}
            >
              {val}
            </button>
          ))}
        </div>
      </div>

      {/* Footer */}
      <footer className="footer">
        <span>© 2026 Planning Poker</span>
        <span className="footer-link" onClick={() => setModalType('about')}>About</span>
        |
        <span className="footer-link" onClick={() => setModalType('privacy')}>Privacy Policy</span>
        |
        <span className="footer-link" onClick={() => setModalType('terms')}>Terms of Service</span>
      </footer>

      {/* Legal & Info Modals */}
      {modalType && (
        <div className="modal-overlay" onClick={() => setModalType(null)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <span className="modal-close-btn" onClick={() => setModalType(null)}>×</span>
            
            {modalType === 'about' && (
              <>
                <h3 style={{ marginBottom: '16px' }}>About Planning Poker</h3>
                <p style={{ lineHeight: '1.6', color: 'rgba(255,255,255,0.8)' }}>
                  Planning Poker is a light, serverless, and privacy-conscious web utility designed to make team estimation quick and seamless. 
                </p>
                <p style={{ marginTop: '12px', lineHeight: '1.6', color: 'rgba(255,255,255,0.8)' }}>
                  This application operates entirely in your browser. It uses peer-to-peer real-time communication coordinates via PubNub, meaning estimates and discussions remain temporary and are never saved to a central database server.
                </p>
              </>
            )}

            {modalType === 'privacy' && (
              <>
                <h3 style={{ marginBottom: '16px' }}>Privacy Policy</h3>
                <p style={{ lineHeight: '1.6', color: 'rgba(255,255,255,0.8)' }}>
                  Your privacy is highly valued. This website does not log, collect, or share any personal identifiers or story details. 
                </p>
                <p style={{ marginTop: '12px', lineHeight: '1.6', color: 'rgba(255,255,255,0.8)' }}>
                  All estimates are transmitted temporarily through encrypted PubNub streams and are strictly stored in your browser&apos;s local memory or temporary state. No tracking scripts or tracking cookies are employed.
                </p>
              </>
            )}

            {modalType === 'terms' && (
              <>
                <h3 style={{ marginBottom: '16px' }}>Terms of Service</h3>
                <p style={{ lineHeight: '1.6', color: 'rgba(255,255,255,0.8)' }}>
                  This tool is provided completely free of charge and &quot;as is&quot;, without warranties or guarantees of any kind. 
                </p>
                <p style={{ marginTop: '12px', lineHeight: '1.6', color: 'rgba(255,255,255,0.8)' }}>
                  You are welcome to utilize it for personal or professional team scrum estimation sessions. We are not liable for any temporary connection interruptions or sync failures during sessions.
                </p>
              </>
            )}
          </div>
        </div>
      )}

    </main>
  );
}

export default function SessionPage() {
  return (
    <Suspense fallback={
      <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div className="glass-panel" style={{ padding: '40px', textAlign: 'center' }}>
          <h2>Loading Session...</h2>
        </div>
      </main>
    }>
      <SessionContent />
    </Suspense>
  );
}
