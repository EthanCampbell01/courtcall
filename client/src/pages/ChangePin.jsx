import { useState } from 'react';
import PropTypes from 'prop-types';
import { useAuth } from '../hooks/useAuth';
import { api } from '../utils/api';
import BackButton from '../components/BackButton';

ChangePin.propTypes = {
  forced: PropTypes.bool,
  showToast: PropTypes.func,
};

/**
 * Choose a new PIN. `forced`: you've just signed in with a one-time PIN from
 * an admin, and this is the only thing you can do until you pick your own.
 */
export default function ChangePin({ forced = false, showToast }) {
  const { user, lastPin, login, logout } = useAuth();
  // Straight after signing in with the one-time PIN we already know it.
  const knowCurrent = forced && !!lastPin;
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const digits = (v) => v.replace(/\D/g, '').slice(0, 8);
  const mismatch = again.length >= next.length && again.length > 0 && again !== next;
  const canSave = (knowCurrent || current.length >= 4) && next.length >= 4 && again === next && !saving;

  const submit = async (e) => {
    e.preventDefault();
    if (!canSave) return;
    setError(''); setSaving(true);
    try {
      await api.changePin(knowCurrent ? lastPin : current, next);
      login({ ...user, must_change_pin: false });
      if (!forced) {
        showToast?.('PIN changed. Your other devices are signed out.');
        setCurrent(''); setNext(''); setAgain('');
      }
    } catch (err) {
      setError(err.message || "Couldn't change your PIN");
    }
    setSaving(false);
  };

  const input = {
    width: '100%', padding: '14px 16px', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg)',
    color: 'var(--text)', fontSize: 22, letterSpacing: 8, textAlign: 'center', fontFamily: 'var(--mono)', marginTop: 6,
  };
  const label = { fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, display: 'block' };

  const form = (
    <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Hidden username helps password managers save the new PIN against the right account */}
      <input type="text" name="username" autoComplete="username" value={user.username} readOnly hidden />
      {!knowCurrent && (
        <div>
          <label htmlFor="pin-current" style={label}>{forced ? 'One-time PIN' : 'Current PIN'}</label>
          <input id="pin-current" type="password" inputMode="numeric" autoComplete="current-password" enterKeyHint="next"
            value={current} onChange={e => setCurrent(digits(e.target.value))} placeholder="••••" style={input} />
        </div>
      )}
      <div>
        <label htmlFor="pin-new" style={label}>New PIN (4–8 digits)</label>
        <input id="pin-new" type="password" inputMode="numeric" autoComplete="new-password" enterKeyHint="next"
          value={next} onChange={e => setNext(digits(e.target.value))} placeholder="••••" style={input} />
      </div>
      <div>
        <label htmlFor="pin-again" style={label}>New PIN again</label>
        <input id="pin-again" type="password" inputMode="numeric" autoComplete="new-password" enterKeyHint="go"
          value={again} onChange={e => setAgain(digits(e.target.value))} placeholder="••••" style={input}
          aria-invalid={mismatch} aria-describedby={mismatch ? 'pin-mismatch' : undefined} />
        {!!mismatch && <div id="pin-mismatch" style={{ fontSize: 12, color: 'var(--orange)', marginTop: 6 }}>The two PINs don't match yet</div>}
      </div>
      {!!error && <div role="alert" style={{ padding: '10px 14px', borderRadius: 10, background: 'var(--red-glow)', color: 'var(--red)', fontSize: 13, fontWeight: 500 }}>{error}</div>}
      <button type="submit" disabled={!canSave} style={{
        width: '100%', padding: 16, borderRadius: 14, border: 'none', cursor: canSave ? 'pointer' : 'default',
        background: canSave ? 'linear-gradient(135deg, var(--accent), var(--accent-dim))' : 'var(--border)',
        color: canSave ? 'var(--bg)' : 'var(--text-dim)', fontSize: 15, fontWeight: 700,
      }}>
        {saving ? 'Saving…' : forced ? 'Save my new PIN' : 'Change PIN'}
      </button>
    </form>
  );

  if (!forced) {
    return (
      <div>
        <BackButton label="Back" />
        <h2 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 6px' }}>Change your PIN</h2>
        <p style={{ fontSize: 14, color: 'var(--text-muted)', margin: '0 0 22px', lineHeight: 1.5 }}>
          You'll stay signed in here. Anywhere else you're signed in will need the new PIN.
        </p>
        {form}
      </div>
    );
  }

  return (
    <main style={{ maxWidth: 420, margin: '0 auto', padding: 'calc(32px + var(--safe-top)) 24px calc(24px + var(--safe-bottom))', minHeight: '100dvh' }}>
      <div aria-hidden="true" style={{ fontSize: 44, textAlign: 'center', marginBottom: 12 }}>🔑</div>
      <h1 style={{ fontSize: 24, fontWeight: 700, textAlign: 'center', marginBottom: 6 }}>Choose your new PIN</h1>
      <p style={{ fontSize: 14, color: 'var(--text-muted)', textAlign: 'center', margin: '0 0 24px', lineHeight: 1.5 }}>
        Hi {user.display_name}. You signed in with a one-time PIN, so pick one only you know.
      </p>
      {form}
      <button type="button" onClick={logout} style={{ display: 'block', margin: '18px auto 0', minHeight: 44, background: 'none', border: 'none', color: 'var(--text-dim)', fontSize: 13, cursor: 'pointer' }}>
        Sign out
      </button>
    </main>
  );
}
