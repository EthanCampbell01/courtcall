import PropTypes from 'prop-types';
import { useState } from 'react';
import { api } from '../utils/api';

const btn = {
  minHeight: 44, padding: '0 12px', borderRadius: 10, border: '1px solid var(--border)', background: 'transparent',
  color: 'var(--text-muted)', fontSize: 13, fontWeight: 600, cursor: 'pointer', display: 'inline-flex',
  alignItems: 'center', justifyContent: 'center', textDecoration: 'none', flex: 1,
};

/** Getting a whole club in: a poster for the noticeboard and, for the owner, a board for the clubhouse TV. */
export default function ClubhouseKit({ league, onTokenChange }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const [confirming, setConfirming] = useState(null); // 'new' | 'off': a second tap does it
  const tvUrl = league.tv_token ? `${window.location.origin}/tv/${league.tv_token}` : null;

  const run = async (fn, msg) => {
    setBusy(true);
    try { await fn(); setNote(msg); } catch (e) { setNote(e.message || 'That didn’t work. Try again.'); }
    finally { setBusy(false); setTimeout(() => setNote(null), 2500); }
  };
  const turnOn = () => run(async () => onTokenChange((await api.tvOn(league.id)).tv_token), 'TV board on 📺');
  const newLink = () => {
    if (confirming !== 'new') return setConfirming('new');
    setConfirming(null);
    run(async () => onTokenChange((await api.tvOn(league.id)).tv_token), 'New link made. The old one has stopped working.');
  };
  const turnOff = () => {
    if (confirming !== 'off') return setConfirming('off');
    setConfirming(null);
    run(async () => { await api.tvOff(league.id); onTokenChange(null); }, 'TV board off');
  };
  const copyLink = () => run(() => navigator.clipboard.writeText(tvUrl), 'TV link copied');

  return (
    <section aria-labelledby="kit-h" style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: 14, marginBottom: 16 }}>
      <h3 id="kit-h" style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', margin: '0 0 10px', fontWeight: 600 }}>
        Get the whole club in
      </h3>
      {/* A full page load: the poster is a page of its own, outside the app's header and tab bar */}
      <a href={`/leagues/${league.id}/poster`} style={{ ...btn, width: '100%', marginBottom: league.is_owner ? 12 : 0 }}>
        🖨️ Print a QR poster for the clubhouse
      </a>

      {!!league.is_owner && (
        <div>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>📺 Clubhouse TV</div>
          <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 10px', lineHeight: 1.5 }}>
            {tvUrl
              ? 'Open this link on the clubhouse TV (or a laptop plugged into it). It updates by itself every 30 seconds.'
              : 'A big-screen page with the table, what’s on court, the latest results and how the league picked. Anyone with the link can watch it without signing in, and it shows your join code.'}
          </p>
          {tvUrl ? (
            <>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <a href={tvUrl} target="_blank" rel="noopener" style={{ ...btn, background: 'var(--accent-glow)', border: 'none', color: 'var(--accent)' }}>Open TV board</a>
                <button type="button" onClick={copyLink} disabled={busy} style={btn}>🔗 Copy link</button>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" onClick={newLink} disabled={busy} style={btn}>{confirming === 'new' ? 'Tap again: old link stops' : 'New link'}</button>
                <button type="button" onClick={turnOff} disabled={busy} style={{ ...btn, color: 'var(--red)' }}>{confirming === 'off' ? 'Tap again to switch off' : 'Switch off'}</button>
              </div>
            </>
          ) : (
            <button type="button" onClick={turnOn} disabled={busy} style={{ ...btn, width: '100%', background: 'var(--accent-glow)', border: 'none', color: 'var(--accent)' }}>
              Switch on the TV board
            </button>
          )}
        </div>
      )}
      <div role="status" aria-live="polite" style={{ fontSize: 12, color: 'var(--accent)', minHeight: note ? 18 : 0, marginTop: note ? 8 : 0 }}>{note}</div>
    </section>
  );
}

ClubhouseKit.propTypes = {
  league: PropTypes.shape({
    id: PropTypes.string.isRequired,
    is_owner: PropTypes.bool,
    tv_token: PropTypes.string,
  }).isRequired,
  onTokenChange: PropTypes.func.isRequired,
};
