import { useEffect, useState } from 'react';
import { pushState, enablePush } from '../utils/push';

const DISMISS_KEY = 'courtcall_push_prompt_dismissed';

// One-time prompt on the Draws page. Hidden once notifications are on or the
// player says no thanks.
export default function NotificationsCard() {
  const [state, setState] = useState(null);
  const [dismissed, setDismissed] = useState(() => {
    try { return window.localStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
  });

  useEffect(() => { pushState().then(setState).catch(() => setState('unsupported')); }, []);

  if (dismissed || !state || state === 'on' || state === 'unsupported' || state === 'blocked') return null;
  const dismiss = () => { try { window.localStorage.setItem(DISMISS_KEY, '1'); } catch { /* private mode */ } setDismissed(true); };

  return (
    <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: 14, marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center' }}>
      <span aria-hidden="true" style={{ fontSize: 22 }}>🔔</span>
      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 13, fontWeight: 600 }}>Know when your picks win</div>
        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 2 }}>
          {state === 'needs-install'
            ? 'On iPhone, tap Share, then Add to Home Screen, then open CourtCall from there.'
            : 'Results as they happen, a nudge before picks lock, and your league’s week on Monday mornings.'}
        </div>
      </div>
      {state === 'off' && (
        <button onClick={async () => setState(await enablePush().catch(() => 'off'))} style={{
          padding: '0 14px', minHeight: 44, borderRadius: 10, border: 'none', cursor: 'pointer', background: 'var(--accent)', color: 'var(--bg)', fontSize: 13, fontWeight: 700, flexShrink: 0,
        }}>Turn on</button>
      )}
      <button onClick={dismiss} aria-label="Dismiss" style={{ background: 'none', border: 'none', color: 'var(--text-dim)', cursor: 'pointer', fontSize: 20, width: 44, height: 44, margin: '-8px -10px -8px -4px', flexShrink: 0 }}>×</button>
    </div>
  );
}
