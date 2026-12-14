import { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { plural } from '../utils/plural';
import { api } from '../utils/api';

/**
 * Onboarding screen shown after first registration.
 * Guides user to: pick their circuits, then join or create a league.
 */
export default function Onboarding({ onComplete }) {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  // Arrived from an invite link (/leagues/join?code=…): the code is waiting for them.
  const [leagueCode, setLeagueCode] = useState(() => (location.pathname === '/leagues/join'
    ? (new URLSearchParams(location.search).get('code') || '') : '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8));
  // Step 0 is the one-tap path for an invited player: join the league and the circuits it plays in.
  const [step, setStep] = useState(() => (leagueCode.length >= 4 ? 0 : 1));
  const [invite, setInvite] = useState(null); // { name, members, circuits }
  const [picked, setPicked] = useState([]); // circuits ticked on the invited step
  const [busy, setBusy] = useState(false);
  const [circuits, setCircuits] = useState([]);
  const [joined, setJoined] = useState([]);
  const [joinedLeague, setJoinedLeague] = useState(null);
  const [leagueError, setLeagueError] = useState('');
  const [joinError, setJoinError] = useState('');
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(false);

  const loadCircuits = () => {
    setFetchError(false);
    return api.getCircuits()
      .then(setCircuits)
      .catch(() => setFetchError(true))
      .finally(() => setLoading(false));
  };
  useEffect(() => { loadCircuits(); }, []);

  // Invited: find out which league, and tick the circuits its players follow.
  useEffect(() => {
    if (step !== 0) return;
    api.inviteInfo(leagueCode)
      .then((info) => { setInvite(info); setPicked(info.circuits || []); })
      .catch(() => setStep(1)); // unknown code: the normal steps, code still filled in
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the code they arrived with
  }, []);

  const joinInvited = async () => {
    if (!picked.length || busy) return;
    setBusy(true);
    setLeagueError('');
    try {
      for (const id of picked) {
        try { await api.joinCircuit(id, user.id); } catch (e) { if (e.status !== 409) throw e; }
      }
      setJoined(picked);
      try {
        const res = await api.joinLeague(leagueCode, user.id);
        setJoinedLeague(res.league);
      } catch (e) {
        if (!e.data?.league) throw e;
        setJoinedLeague(e.data.league); // already in it
      }
      setStep(3);
    } catch (e) {
      setLeagueError(e.message || 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinCircuit = async (circuitId) => {
    setJoinError('');
    try {
      await api.joinCircuit(circuitId, user.id);
      setJoined(prev => prev.includes(circuitId) ? prev : [...prev, circuitId]);
    } catch (e) {
      setJoinError(e.message || 'Failed to join circuit');
    }
  };

  const handleJoinLeague = async (e) => {
    e?.preventDefault();
    if (leagueCode.length < 4) return;
    setLeagueError('');
    try {
      const res = await api.joinLeague(leagueCode, user.id);
      setJoinedLeague(res.league);
      setStep(3);
    } catch (err) {
      if (err.data?.league) { setJoinedLeague(err.data.league); setStep(3); return; }
      setLeagueError(err.message);
    }
  };

  // Straight to the picks (Draws has "N picks to make"), or to the league table.
  const finish = (to = joinedLeague ? `/leagues/${joinedLeague.id}` : null) => {
    onComplete();
    if (to) navigate(to, { replace: true });
    else if (location.pathname === '/leagues/join') navigate('/', { replace: true });
  };

  if (loading) return (
    <div style={{ minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ width: 48, height: 48, borderRadius: 12, background: 'var(--card)' }} className="pulse" />
    </div>
  );

  const steps = [
    { num: 1, label: 'Circuits' },
    { num: 2, label: 'League' },
    { num: 3, label: 'Ready' },
  ];

  return (
    <div style={{ maxWidth: 440, margin: '0 auto', padding: 'calc(16px + var(--safe-top)) 24px calc(32px + var(--safe-bottom))', minHeight: '100dvh', position: 'relative' }}>
      {/* Ambient glow */}
      <div style={{ position: 'fixed', top: '10%', left: '50%', transform: 'translateX(-50%)', width: 500, height: 500, background: 'radial-gradient(circle, var(--accent-glow2), transparent 60%)', pointerEvents: 'none', zIndex: 0 }} />

      {/* User chip + sign out, on its own row so it never covers the steps */}
      <div style={{ position: 'relative', zIndex: 1, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <span style={{ fontSize: 13, color: 'var(--text-dim)', fontWeight: 500 }}>{user.avatar} {user.display_name}</span>
        <button onClick={logout} style={{
          background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10,
          color: 'var(--text-dim)', fontSize: 13, fontWeight: 500, cursor: 'pointer',
          padding: '0 12px', minHeight: 44, transition: 'all 0.2s',
        }}>
          Sign out
        </button>
      </div>

      <div style={{ position: 'relative', zIndex: 1 }}>
        {/* Progress bar (not on the invited one-tap step) */}
        {step > 0 && <div aria-label={`Step ${step} of 3`} role="img" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 32 }}>
          {steps.map((s, i) => (
            <div key={s.num} style={{ display: 'flex', alignItems: 'center', gap: 8, flex: i < steps.length - 1 ? 1 : 0 }}>
              <div style={{
                width: 28, height: 28, borderRadius: 8, fontSize: 12, fontWeight: 700,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: step >= s.num ? 'var(--accent)' : 'var(--card)',
                color: step >= s.num ? 'var(--bg)' : 'var(--text-dim)',
                border: `1px solid ${step >= s.num ? 'var(--accent)' : 'var(--border)'}`,
                transition: 'all 0.3s',
              }}>
                {step > s.num ? '✓' : s.num}
              </div>
              {i < steps.length - 1 && (
                <div style={{ flex: 1, height: 2, borderRadius: 1, background: step > s.num ? 'var(--accent)' : 'var(--border)', transition: 'all 0.3s' }} />
              )}
            </div>
          ))}
        </div>}

        {/* Step 0: invited, one tap to join */}
        {step === 0 && !invite && (
          <div aria-busy="true" style={{ paddingTop: 80, display: 'flex', justifyContent: 'center' }}>
            <div style={{ width: 48, height: 48, borderRadius: 12, background: 'var(--card)' }} className="pulse" />
          </div>
        )}
        {step === 0 && invite && (() => {
          const suggested = circuits.filter(c => (invite.circuits || []).includes(c.id));
          const shown = suggested.length ? suggested : circuits;
          const toggle = (id) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));
          return (
            <div className="fade-in" style={{ paddingTop: 24 }}>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 4 }}>You&apos;re invited to</div>
              <h2 style={{ fontSize: 26, fontWeight: 700, marginBottom: 8, overflowWrap: 'anywhere' }}>{invite.name}</h2>
              <p style={{ fontSize: 14, color: 'var(--text-muted)', lineHeight: 1.6, marginBottom: 24 }}>
                {plural(invite.members, 'player')} so far. Pick who wins each match before it starts: the right winner scores, underdogs score more, and the table updates as the results come in.
              </p>
              <h3 style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, margin: '0 0 8px' }}>
                {suggested.length ? 'They’re predicting' : 'What do you want to predict?'}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 24 }}>
                {shown.map(c => {
                  const on = picked.includes(c.id);
                  return (
                    <button key={c.id} type="button" onClick={() => toggle(c.id)} aria-pressed={on} style={{
                      display: 'flex', alignItems: 'center', gap: 14, padding: '12px 16px', minHeight: 56,
                      background: on ? 'var(--accent-glow)' : 'var(--card)',
                      border: `1px solid ${on ? 'rgba(0,232,123,0.3)' : 'var(--border)'}`,
                      borderRadius: 16, cursor: 'pointer', width: '100%', textAlign: 'left', color: 'var(--text)',
                    }}>
                      <span style={{ fontSize: 26, flexShrink: 0 }} aria-hidden="true">{c.logo_emoji}</span>
                      <span style={{ flex: 1, fontSize: 14, fontWeight: 600 }}>{c.name}</span>
                      <span aria-hidden="true" style={{ width: 26, height: 26, borderRadius: 8, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700, background: on ? 'var(--accent)' : 'transparent', border: on ? 'none' : '1px solid var(--border)', color: 'var(--bg)' }}>{on ? '✓' : ''}</span>
                    </button>
                  );
                })}
              </div>
              {leagueError && <div role="alert" style={{ fontSize: 13, color: 'var(--red)', marginBottom: 12, textAlign: 'center' }}>{leagueError}</div>}
              <button type="button" onClick={joinInvited} disabled={!picked.length || busy} style={{
                width: '100%', padding: 18, borderRadius: 16, border: 'none', cursor: picked.length ? 'pointer' : 'default',
                background: picked.length ? 'linear-gradient(135deg, var(--accent), var(--accent-dim))' : 'var(--border)',
                color: picked.length ? 'var(--bg)' : 'var(--text-dim)', fontSize: 16, fontWeight: 700,
                boxShadow: picked.length ? '0 4px 24px var(--accent-glow)' : 'none', overflowWrap: 'anywhere',
              }}>
                {busy ? 'Joining…' : picked.length ? `Join ${invite.name}` : 'Pick at least one'}
              </button>
              <button type="button" onClick={() => setStep(1)} style={{
                width: '100%', minHeight: 44, marginTop: 8, border: 'none', background: 'none', color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer',
              }}>
                Set things up myself instead
              </button>
            </div>
          );
        })()}

        {/* Step 1: Join circuits */}
        {step === 1 && (
          <div className="fade-in">
            <div style={{ marginBottom: 28 }}>
              <h2 style={{ fontSize: 24, fontWeight: 700, marginBottom: 6 }}>Pick your circuits</h2>
              <p style={{ fontSize: 14, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                Which tennis communities do you want to predict?
              </p>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 28 }}>
              {fetchError && (
                <div style={{ padding: '14px 16px', borderRadius: 12, background: 'var(--red-glow)', border: '1px solid rgba(255,71,87,0.2)', textAlign: 'center' }}>
                  <div role="alert" style={{ fontSize: 13, color: 'var(--red)', fontWeight: 500 }}>Couldn't load the circuits. Check your connection.</div>
                  <button onClick={loadCircuits} style={{ marginTop: 10, minHeight: 44, padding: '0 16px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--text)', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>Try again</button>
                </div>
              )}
              {joinError && (
                <div style={{ padding: '14px 16px', borderRadius: 12, background: 'var(--red-glow)', border: '1px solid rgba(255,71,87,0.2)', textAlign: 'center' }}>
                  <div style={{ fontSize: 13, color: 'var(--red)', fontWeight: 500 }}>{joinError}</div>
                </div>
              )}
              {!fetchError && circuits.length === 0 && !loading && (
                <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-dim)', fontSize: 13 }}>No circuits available yet</div>
              )}
              {circuits.map((c, i) => {
                const isJoined = joined.includes(c.id);
                return (
                  <button key={c.id} onClick={() => handleJoinCircuit(c.id)} aria-pressed={isJoined} className="fade-in" style={{
                    display: 'flex', alignItems: 'center', gap: 14, padding: '14px 16px',
                    background: isJoined ? 'var(--accent-glow)' : 'var(--card)',
                    border: `1px solid ${isJoined ? 'rgba(0,232,123,0.3)' : 'var(--border)'}`,
                    borderRadius: 16, cursor: 'pointer', width: '100%', textAlign: 'left',
                    color: 'var(--text)', transition: 'all 0.2s',
                    animationDelay: `${i * 0.06}s`,
                  }}>
                    <span style={{ fontSize: 30, flexShrink: 0 }}>{c.logo_emoji}</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{c.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
                        {plural(c.member_count, 'member')} · {plural(c.tournament_count, 'tournament')}
                      </div>
                    </div>
                    {isJoined && (
                      <div style={{ width: 28, height: 28, borderRadius: 8, background: 'var(--accent)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--bg)', fontSize: 14, fontWeight: 700, flexShrink: 0 }}>✓</div>
                    )}
                  </button>
                );
              })}
            </div>

            <button onClick={() => setStep(2)} disabled={joined.length === 0} style={{
              width: '100%', padding: 16, borderRadius: 14, border: 'none', cursor: 'pointer',
              background: joined.length > 0 ? 'linear-gradient(135deg, var(--accent), var(--accent-dim))' : 'var(--border)',
              color: joined.length > 0 ? 'var(--bg)' : 'var(--text-dim)',
              fontSize: 15, fontWeight: 700, transition: 'all 0.2s',
              boxShadow: joined.length > 0 ? '0 4px 20px var(--accent-glow)' : 'none',
            }}>
              Continue →
            </button>
          </div>
        )}

        {/* Step 2: Join a league */}
        {step === 2 && (
          <div className="fade-in">
            <div style={{ marginBottom: 28 }}>
              <h2 style={{ fontSize: 24, fontWeight: 700, marginBottom: 6 }}>Join a league</h2>
              <p style={{ fontSize: 14, color: 'var(--text-muted)', lineHeight: 1.5 }}>
                {leagueCode ? "Your mate's invite code is filled in. Join their league?" : 'Got an invite code from a mate? Or skip and create your own later.'}
              </p>
            </div>

            <form onSubmit={handleJoinLeague}>
            <div style={{ marginBottom: 24 }}>
              <input
                aria-label="Invite code"
                autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="go"
                value={leagueCode}
                onChange={e => setLeagueCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                placeholder="INVITE CODE"
                maxLength={8}
                style={{
                  width: '100%', padding: 20, borderRadius: 16,
                  border: '1px solid var(--border)', background: 'var(--card)',
                  color: 'var(--accent)', fontSize: 28, fontWeight: 700,
                  fontFamily: 'var(--mono)', textAlign: 'center', letterSpacing: 6,
                  transition: 'border-color 0.2s, box-shadow 0.2s',
                }}
              />
            </div>

            {leagueError && (
              <div style={{ padding: '10px 14px', borderRadius: 10, background: 'var(--red-glow)', color: 'var(--red)', fontSize: 13, marginBottom: 14, fontWeight: 500 }}>
                {leagueError}
              </div>
            )}

            <button type="submit" disabled={leagueCode.length < 4} style={{
              width: '100%', padding: 16, borderRadius: 14, border: 'none', cursor: 'pointer',
              background: leagueCode.length >= 4 ? 'linear-gradient(135deg, var(--accent), var(--accent-dim))' : 'var(--border)',
              color: leagueCode.length >= 4 ? 'var(--bg)' : 'var(--text-dim)',
              fontSize: 15, fontWeight: 700, marginBottom: 10, transition: 'all 0.2s',
              boxShadow: leagueCode.length >= 4 ? '0 4px 20px var(--accent-glow)' : 'none',
            }}>
              Join League
            </button>
            </form>

            <button onClick={() => setStep(3)} style={{
              width: '100%', padding: 14, minHeight: 48, borderRadius: 14,
              border: '1px solid var(--border)', background: 'transparent',
              color: 'var(--text-muted)', fontSize: 14, cursor: 'pointer', transition: 'all 0.2s',
            }}>
              Skip for now
            </button>
          </div>
        )}

        {/* Step 3: Ready */}
        {step === 3 && (
          <div className="fade-in" style={{ textAlign: 'center', paddingTop: 40 }}>
            <div style={{
              width: 80, height: 80, borderRadius: 24, margin: '0 auto 24px',
              background: 'linear-gradient(135deg, var(--accent), var(--accent-dim))',
              display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 40,
              boxShadow: '0 8px 32px var(--accent-glow)',
              animation: 'glow 2s ease-in-out infinite',
            }}>
              🎾
            </div>
            <h2 style={{ fontSize: 26, fontWeight: 700, marginBottom: 8 }}>You're in!</h2>
            <p style={{ fontSize: 15, color: 'var(--text-muted)', lineHeight: 1.6, marginBottom: 36, maxWidth: 300, margin: '0 auto 36px' }}>
              {joinedLeague
                ? <>You're in <strong style={{ color: 'var(--text)' }}>{joinedLeague.name}</strong>. Pick your winners and see if you can out-predict your mates.</>
                : 'Head to the draws, pick your winners, and see if you can out-predict your mates.'}
            </p>

            <button onClick={() => finish(joinedLeague ? '/' : undefined)} style={{
              width: '100%', padding: 18, borderRadius: 16, border: 'none', cursor: 'pointer',
              background: 'linear-gradient(135deg, var(--accent), var(--accent-dim))',
              color: 'var(--bg)', fontSize: 16, fontWeight: 700,
              boxShadow: '0 4px 24px var(--accent-glow)',
              transition: 'all 0.2s',
            }}>
              {joinedLeague ? 'Make my first picks 🎾' : "Let's Go 🎾"}
            </button>
            {joinedLeague && (
              <button onClick={() => finish()} style={{
                width: '100%', minHeight: 44, marginTop: 8, border: 'none', background: 'none', color: 'var(--text-muted)', fontSize: 14, cursor: 'pointer',
              }}>
                See the league table 🏆
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
