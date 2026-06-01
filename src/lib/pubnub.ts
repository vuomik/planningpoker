import PubNub from 'pubnub';

let pubnubInstance: PubNub | null = null;

// Standard public sandbox/demo keys provided by PubNub
const DEMO_PUBLISH_KEY = 'pub-c-8a6230f7-333e-4bd4-9a84-7a312d1bbf34';
const DEMO_SUBSCRIBE_KEY = 'sub-c-f45511b0-13aa-11eb-b530-6644f6f1c499';

function isInvalidKey(key: string | undefined): boolean {
  if (!key) return true;
  const trimmed = key.trim();
  return trimmed === '' || trimmed.includes('your-') || trimmed === 'demo';
}

export function getPubNubClient(): PubNub {
  if (!pubnubInstance) {
    let publishKey = process.env.NEXT_PUBLIC_PUBNUB_PUBLISH_KEY;
    let subscribeKey = process.env.NEXT_PUBLIC_PUBNUB_SUBSCRIBE_KEY;

    if (isInvalidKey(publishKey) || isInvalidKey(subscribeKey)) {
      publishKey = DEMO_PUBLISH_KEY;
      subscribeKey = DEMO_SUBSCRIBE_KEY;
    }

    pubnubInstance = new PubNub({
      publishKey: publishKey!,
      subscribeKey: subscribeKey!,
      userId: `user-${Math.random().toString(36).substring(2, 10)}`,
    });
  }
  return pubnubInstance;
}
