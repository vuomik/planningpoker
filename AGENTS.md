<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Development Guidelines

## 1. Git Commit Message Guidelines
Adopt the 7 rules of a great Git commit message, as defined in Chris Beams' guide (https://chris.beams.io/posts/git-commit/):
1. Separate subject from body with a blank line.
2. Limit the subject line to 50 characters.
3. Capitalize the subject line.
4. Do not end the subject line with a period.
5. Use the imperative mood in the subject line (e.g., "Add outlier detection", not "Added outlier detection" or "Adds outlier detection").
6. Wrap the body at 72 characters.
7. Use the body to explain *what* and *why* vs. *how*.

Make all changes as isolated, atomic commits that reflect specific, individual changes. Never combine unrelated changes into a single commit.

## 2. Serverless/P2P Architecture Boundary (PubNub)
This application must stay as a CloudFront static app and must not have a backend (database/server) except PubNub.
- **Philosophy**: Zero server maintenance, zero databases, fully client-side P2P orchestration.
- **State Model**:
  - The player who starts/creates the session acts as the room Host.
  - The Host's browser maintains the authoritative room state in local React state and persists it to `localStorage` under `state_<sessionId>`.
  - Players join, ping (heartbeat), vote, or leave by publishing lightweight messages to the PubNub channel `session-<sessionId>`.
  - The Host listens to these messages, performs state mutations (such as recording votes or pruning inactive players), and broadcasts a single `sync` message containing the complete authoritative state back to the channel.
  - Clients (non-hosts) listen only for `sync` events and update their local React state accordingly.

## 3. Fortinet (FortiGuard) Classification & Reputation Strategy
To ensure the app is categorized as a safe application (e.g., "Information Technology" or "Business") by enterprise web filters like Fortinet rather than "Miscellaneous or Unknown":
- **Web Visibility**: Maintain `public/robots.txt` and proper metadata (HTML titles/descriptions) so crawler bots recognize it as an active, legitimate utility.
- **Domain Legitimacy**: Keep footer links pointing to clear client-side dialogs for "Privacy Policy" and "Terms of Service" declaring no user data is collected.
- **Submission**: Submit the URL to the [FortiGuard Web Filter Lookup](https://fortiguard.com/webfilter) to request classification under "Information Technology" or "Business".
