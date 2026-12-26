import {
  sanitizeObservedUrl,
  serializePostMessagePayload,
  type PostMessageCapturePayload,
  type PostMessageSourceRelation,
} from '../../lib/domain/postmessage';
import { MESSAGE_TYPE_POSTMESSAGE_CAPTURE } from '../../lib/messaging/messages';

const LISTENER_GUARD_KEY = '__pwntabPostMessageListenerInstalled';

function detectSourceRelation(event: MessageEvent): PostMessageSourceRelation {
  try {
    const source = event.source;
    if (source === null) {
      return 'null';
    }
    if (source === window) {
      return 'self';
    }
    try {
      if (source === window.parent && window.parent !== window) {
        return 'parent';
      }
    } catch {
      return 'inaccessible';
    }
    try {
      if (source === window.top && window.top !== window) {
        return 'top';
      }
    } catch {
      return 'inaccessible';
    }
    try {
      if (window.opener !== null && source === window.opener) {
        return 'opener';
      }
    } catch {
      return 'inaccessible';
    }
    return 'child-or-other';
  } catch {
    return 'inaccessible';
  }
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  registration: 'runtime',
  runAt: 'document_start',
  allFrames: true,
  world: 'ISOLATED',
  main() {
    const scope = globalThis as Record<string, unknown>;
    if (scope[LISTENER_GUARD_KEY] === true) {
      return;
    }
    scope[LISTENER_GUARD_KEY] = true;

    const handleMessage = (event: MessageEvent): void => {
      let serialized: { dataType: string; preview: string; truncated: boolean };
      try {
        serialized = serializePostMessagePayload(event.data);
      } catch {
        serialized = {
          dataType: 'inaccessible',
          preview: '[Inaccessible postMessage payload]',
          truncated: false,
        };
      }

      let isTopFrame: boolean;
      try {
        isTopFrame = window === window.top;
      } catch {
        isTopFrame = false;
      }

      const payload: PostMessageCapturePayload = {
        origin: typeof event.origin === 'string' ? event.origin : '',
        destinationOrigin: window.location.origin,
        destinationUrl: sanitizeObservedUrl(window.location.href),
        sourceRelation: detectSourceRelation(event),
        isTopFrame,
        dataType: serialized.dataType,
        payloadPreview: serialized.preview,
        payloadTruncated: serialized.truncated,
        timestamp: Date.now(),
      };

      try {
        void browser.runtime
          .sendMessage({
            type: MESSAGE_TYPE_POSTMESSAGE_CAPTURE,
            payload,
          })
          .catch(() => {
            // Extension background may be reloading or logger disabled; fail silently.
          });
      } catch {
        // Ignore invalidated extension context errors.
      }
    };

    window.addEventListener('message', handleMessage, true);
  },
});
