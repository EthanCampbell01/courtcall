import { useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { api } from '../utils/api';

const AVATARS = ['🎾', '🏆', '🔥', '⭐', '💪', '🎯', '👑', '🦁', '🐉', '☘️', '🍀', '⚡'];

/** The code from an invite link (/leagues/join?code=ABC123), if that's how they arrived. */
function inviteCodeFromLink() {
  if (!/^\/leagues\/join\/?$/.test(window.location.pathname)) return null;
  const code = (new URLSearchParams(window.location.search).get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length >= 4 ? code : null;
}

export default function AuthScreen() {
  const { login } = useAuth();
  const [inviteCode] = useState(inviteCodeFromLink);
  const [invite, setInvite] = useState(null); // { name, members } of the league they were invited to
  // Someone who scanned a poster or tapped an invite is almost always new: start on Create Account.
  const [mode, setMode] = useState(() => (inviteCode ? 'register' : 'login'));
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [pin, setPin] = useState('');
  const [avatar, setAvatar] = useState('🎾');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showForgot, setShowForgot] = useState(false);

  useEffect(() => {
    if (!inviteCode) return;
    api.inviteInfo(inviteCode).then(setInvite).catch(() => {});
  }, [inviteCode]);

  const canSubmit = !loading && !!username && pin.length >= 4 && (mode === 'login' || (!!displayName.trim() && username.length >= 3));
  const handleSubmit = async (e) => {
    e?.preventDefault();
    if (!canSubmit) return;
    setError('');
    setLoading(true);
    try {
      let user;
      if (mode === 'login') {
        user = await api.login(username, pin);
      } else {
        user = await api.register(username, displayName, pin, avatar);
      }
      login(user, pin);
    } catch (err) {
      setError(err.message);
    }
    setLoading(false);
  };

  const inputStyle = {
    width: '100%', padding: '14px 16px', borderRadius: 12,
    border: '1px solid var(--border)', background: 'var(--bg)',
    color: 'var(--text)', fontSize: 15, outline: 'none',
    transition: 'border-color 0.2s, box-shadow 0.2s',
  };

  return (
    <main style={{ maxWidth: 420, margin: '0 auto', padding: 'calc(24px + var(--safe-top)) 24px calc(24px + var(--safe-bottom))', minHeight: '100dvh', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
      {/* Ambient background glow */}
      <div style={{ position: 'fixed', top: '20%', left: '50%', transform: 'translateX(-50%)', width: 500, height: 500, background: 'radial-gradient(circle, var(--accent-glow2), transparent 60%)', pointerEvents: 'none', zIndex: 0 }} />

      <div style={{ position: 'relative', zIndex: 1 }}>
        {/* Logo */}
        {/* Smaller when there's an invite to show, so the form still fits on a phone */}
        <div style={{ textAlign: 'center', marginBottom: inviteCode ? 20 : 40 }}>
          <div style={{
            width: inviteCode ? 56 : 72, height: inviteCode ? 56 : 72, borderRadius: 20, margin: '0 auto 12px',
            background: 'linear-gradient(135deg, var(--accent), var(--accent-dim))',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: inviteCode ? 28 : 36,
            boxShadow: '0 8px 32px var(--accent-glow), 0 2px 8px rgba(0,0,0,0.3)',
          }}>
            🎾
          </div>
          <h1 className="gradient-text" style={{ fontSize: inviteCode ? 30 : 36, fontWeight: 700, letterSpacing: '-1px' }}>
            CourtCall
          </h1>
          <p style={{ fontSize: 14, color: 'var(--text-dim)', marginTop: 6 }}>Predict. Compete. Win.</p>
        </div>

        {!!invite && (
          <div role="status" style={{
            background: 'var(--accent-glow)', border: '1px solid rgba(0,232,123,0.35)', borderRadius: 16,
            padding: '14px 16px', marginBottom: 16, textAlign: 'center',
          }}>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>You&apos;re invited to join</div>
            <div style={{ fontSize: 18, fontWeight: 700, margin: '2px 0', overflowWrap: 'anywhere' }}>{invite.name}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {invite.members === 1 ? '1 player so far' : `${invite.members} players so far`} · {mode === 'register' ? 'pick a name and a PIN to join' : 'sign in to join'}
            </div>
          </div>
        )}

        {/* Card */}
        <form onSubmit={handleSubmit} noValidate style={{
          background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 20, padding: 24,
          boxShadow: '0 8px 40px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.03)',
        }}>
          {/* Toggle */}
          <div role="tablist" aria-label="Sign in or create an account" style={{ display: 'flex', background: 'var(--bg)', borderRadius: 12, padding: 3, marginBottom: 24 }}>
            {['login', 'register'].map(m => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setError(''); }} style={{
                flex: 1, padding: '0', minHeight: 44, borderRadius: 10, border: 'none', cursor: 'pointer',
                background: mode === m ? 'var(--border)' : 'transparent',
                color: mode === m ? 'var(--text)' : 'var(--text-dim)',
                fontSize: 14, fontWeight: 600, transition: 'all 0.2s',
              }}>
                {m === 'login' ? 'Sign In' : 'Create Account'}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <label htmlFor="auth-username" style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6, display: 'block', fontWeight: 600 }}>Username</label>
              <input id="auth-username" value={username} onChange={e => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 20).toLowerCase())} placeholder="e.g. ciaran_tennis" style={inputStyle} autoCapitalize="off" autoCorrect="off" spellCheck={false} autoComplete="username" enterKeyHint="next" />
              {mode === 'register' && username.length > 0 && username.length < 3 && (
                <div style={{ fontSize: 11, color: 'var(--orange)', marginTop: 4 }}>Min 3 characters</div>
              )}
            </div>

            {mode === 'register' && (
              <div>
                <label htmlFor="auth-display-name" style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6, display: 'block', fontWeight: 600 }}>Display Name</label>
                <input id="auth-display-name" value={displayName} onChange={e => setDisplayName(e.target.value)} placeholder="e.g. Ciaran" style={inputStyle} autoComplete="nickname" autoCapitalize="words" enterKeyHint="next" maxLength={30} />
              </div>
            )}

            {mode === 'register' && (
              <div>
                <div id="auth-avatar-label" style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6, display: 'block', fontWeight: 600 }}>Choose Your Avatar</div>
                <div role="radiogroup" aria-labelledby="auth-avatar-label" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 6 }}>
                  {AVATARS.map(e => (
                    <button key={e} onClick={() => setAvatar(e)} type="button" role="radio" aria-checked={avatar === e} style={{
                      width: '100%', height: 44, borderRadius: 12,
                      border: `2px solid ${avatar === e ? 'var(--accent)' : 'var(--border)'}`,
                      background: avatar === e ? 'var(--accent-glow)' : 'var(--bg)',
                      fontSize: 20, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                      transition: 'all 0.15s',
                      transform: avatar === e ? 'scale(1.06)' : 'scale(1)',
                    }}>
                      {e}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label htmlFor="auth-pin" style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6, display: 'block', fontWeight: 600 }}>PIN (4+ digits)</label>
              <input id="auth-pin" type="password" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} placeholder="••••" style={{ ...inputStyle, letterSpacing: 8, textAlign: 'center', fontSize: 22, fontFamily: 'var(--mono)' }} maxLength={8} inputMode="numeric" enterKeyHint="go" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
            </div>
          </div>

          {!!error && (
            <div role="alert" style={{ marginTop: 16, padding: '10px 14px', borderRadius: 10, background: 'var(--red-glow)', color: 'var(--red)', fontSize: 13, fontWeight: 500 }}>
              {error}
            </div>
          )}

          <button type="submit" disabled={!canSubmit} style={{
            width: '100%', padding: 16, borderRadius: 14, border: 'none', marginTop: 20, cursor: 'pointer',
            background: 'linear-gradient(135deg, var(--accent), var(--accent-dim))',
            color: 'var(--bg)', fontSize: 15, fontWeight: 700,
            opacity: canSubmit ? 1 : 0.5,
            boxShadow: '0 4px 20px var(--accent-glow)',
            transition: 'all 0.2s',
          }}>
            {loading ? (mode === 'login' ? 'Signing in…' : 'Creating account…') : mode === 'login' ? 'Sign In' : 'Create Account'}
          </button>
        </form>

        {mode === 'login' ? (
          <div style={{ textAlign: 'center', marginTop: 14 }}>
            <button type="button" onClick={() => setShowForgot(v => !v)} aria-expanded={showForgot} style={{
              background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer', minHeight: 44, padding: '0 8px',
            }}>
              Forgot your PIN?
            </button>
            {!!showForgot && (
              <p style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.55, margin: '4px 8px 0', textAlign: 'left',
                background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 14px' }}>
                There's no email to reset it with, so ask whoever runs your CourtCall (your league organiser or club).
                They can give you a one-time PIN from the Admin Panel, and you'll choose a new one as soon as you sign in.
                Your picks and leagues stay as they are.
              </p>
            )}
          </div>
        ) : (
          <p style={{ textAlign: 'center', marginTop: 20, fontSize: 12, color: 'var(--text-dim)' }}>
            No email needed: just a username and PIN. Pick a PIN you'll remember.
          </p>
        )}
      </div>
    </main>
  );
}
