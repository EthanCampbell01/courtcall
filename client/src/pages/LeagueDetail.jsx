import { useState, useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { api } from '../utils/api';
import BackButton from '../components/BackButton';
import Skeleton from '../components/Skeleton';
import { plural } from '../utils/plural';
import ReactionBar from '../components/ReactionBar';
import { leagueCard, shareImage } from '../utils/shareCard';
import ClubhouseKit from '../components/ClubhouseKit';
import LeagueWeek, { useLeagueWeek } from '../components/LeagueWeek';

export default function LeagueDetail() {
  const { id } = useParams();
  const week = useLeagueWeek(id);
  const { user } = useAuth();
  const [league, setLeague] = useState(null);
  const [activity, setActivity] = useState([]);
  const [reactions, setReactions] = useState({});
  const [h2h, setH2h] = useState(null);
  const [h2hTarget, setH2hTarget] = useState(null);
  const [tab, setTab] = useState('leaderboard');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [copied, setCopied] = useState(null); // which button just copied, for a moment
  const flash = (which) => { setCopied(which); setTimeout(() => setCopied(c => (c === which ? null : c)), 1800); };
  const copy = async (text, which) => {
    try { await navigator.clipboard.writeText(text); flash(which); } catch { /* clipboard blocked: the code is on screen */ }
  };

  useEffect(() => {
    Promise.all([
      api.getLeague(id),
      fetch(`/api/leagues/${id}/activity`).then(r => r.json()),
    ]).then(([lg, act]) => {
      setLeague(lg);
      setActivity(act);
      // Load reactions for all activity predictions
      if (act.length > 0) {
        const predIds = act.map(a => a.id).filter(Boolean).join(',');
        if (predIds) {
          fetch(`/api/reactions/${predIds}`).then(r => r.json()).then(setReactions).catch(() => {});
        }
      }
    }).catch(err => setLoadError(err.message)).finally(() => setLoading(false));
  }, [id]);

  const handleReact = async (predictionId, emoji) => {
    // Optimistic update
    const prev = reactions;
    setReactions(cur => {
      const updated = { ...cur };
      const existing = (updated[predictionId] || []).filter(r => r.user_id !== user.id);
      updated[predictionId] = [...existing, { user_id: user.id, emoji, display_name: user.display_name }];
      return updated;
    });
    try {
      await fetch('/api/reactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prediction_id: predictionId, user_id: user.id, emoji }),
      });
    } catch (e) {
      console.error(e);
      setReactions(prev); // revert on failure
    }
  };

  const handleRemoveReaction = async (predictionId) => {
    // Optimistic update
    const prev = reactions;
    setReactions(cur => {
      const updated = { ...cur };
      updated[predictionId] = (updated[predictionId] || []).filter(r => r.user_id !== user.id);
      return updated;
    });
    try {
      await fetch('/api/reactions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prediction_id: predictionId, user_id: user.id }),
      });
    } catch (e) {
      console.error(e);
      setReactions(prev); // revert on failure
    }
  };

  // Load h2h when target selected
  useEffect(() => {
    if (!h2hTarget) { setH2h(null); return; }
    const tournamentParam = league?.tournament_id ? `?tournament=${league.tournament_id}` : '';
    fetch(`/api/h2h/${user.id}/${h2hTarget}${tournamentParam}`)
      .then(r => r.json())
      .then(setH2h)
      .catch(console.error);
  }, [h2hTarget, user.id, league?.tournament_id]);

  if (loadError && !league) return (
    <div>
      <BackButton to="/leagues" label="Leagues" />
      <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
        <div style={{ fontSize: 40, marginBottom: 12 }}>🔒</div>
        <div style={{ fontSize: 15, fontWeight: 600 }}>{loadError}</div>
      </div>
    </div>
  );
  if (loading || !league) return <Skeleton rows={4} label="Loading league" />;

  const pot = league.buy_in * (league.members?.length || 0);
  const joinUrl = `${window.location.origin}/leagues/join?code=${league.invite_code}`;
  const medals = ['🥇', '🥈', '🥉'];

  const tabStyle = (active) => ({
    padding: '0 12px', minHeight: 44, borderRadius: 10, border: 'none', cursor: 'pointer',
    background: active ? 'var(--accent-glow)' : 'transparent',
    color: active ? 'var(--accent)' : 'var(--text-dim)',
    fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap',
  });

  // A new league leads with the invite; once it has a few players, the table comes first
  // and the invite and club tools sit underneath it.
  const small = (league.members?.length || 0) < 3;
  const growBlock = (
    <>
      {/* Invite code + share */}
      <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: 14, marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Invite Code</div>
            <div style={{ fontSize: 20, fontWeight: 700, fontFamily: 'var(--mono)', letterSpacing: '3px', color: 'var(--accent)', marginTop: 4 }}>
              {league.invite_code}
            </div>
          </div>
          <button
            onClick={() => copy(league.invite_code, 'code')}
            aria-label={copied === 'code' ? 'Invite code copied' : 'Copy invite code'}
            style={{
              background: 'var(--accent-glow)', border: 'none', borderRadius: 10, padding: '0 14px', minHeight: 44,
              cursor: 'pointer', color: 'var(--accent)', fontSize: 13, fontWeight: 600,
            }}
          >
            {copied === 'code' ? '✓ Copied' : '📋 Copy'}
          </button>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={() => {
              const msg = `🎾 Join my CourtCall league "${league.name}"!\n\n${joinUrl}\n\nOr enter code ${league.invite_code} in the app.`;
              window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
            }}
            style={{
              flex: 1, padding: '0 4px', minHeight: 44, borderRadius: 10, border: 'none', cursor: 'pointer',
              background: '#25D366', color: '#05230F', fontSize: 13, fontWeight: 600,
            }}
          >
            📱 WhatsApp
          </button>
          <button
            onClick={() => {
              const msg = `🎾 Join my CourtCall league "${league.name}"! ${joinUrl}`;
              if (navigator.share) {
                navigator.share({ title: 'Join CourtCall', text: msg }).catch(() => {});
              } else {
                copy(msg, 'link');
              }
            }}
            style={{
              flex: 1, padding: '0 4px', minHeight: 44, borderRadius: 10, border: '1px solid var(--border)',
              background: 'transparent', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 13, fontWeight: 600,
            }}
          >
            {copied === 'link' ? '✓ Link copied' : '🔗 Share link'}
          </button>
        </div>
      </div>

      {(league.members?.length || 0) < 2 && (
        <div style={{ fontSize: 13, color: 'var(--text-muted)', margin: '-6px 2px 16px', lineHeight: 1.5 }}>
          It's just you so far. Send the link to your mates: they'll land straight in this league.
        </div>
      )}

      <ClubhouseKit league={league} onTokenChange={(tv_token) => setLeague(l => ({ ...l, tv_token }))} />
    </>
  );

  return (
    <div>
      <BackButton to="/leagues" label="Leagues" />

      <div style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 4px' }}>{league.name}</h2>
        <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
          {league.tournament_name || 'All tournaments'} · {league.members?.length || 0} {league.members?.length === 1 ? 'player' : 'players'}
          {league.buy_in > 0 && <> · £{league.buy_in} buy-in · Pot: £{pot}</>}
        </div>
      </div>

      {!!small && growBlock}

      {/* Prize pot */}
      {pot > 0 && (
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: 14, marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Prize Pot</div>
              <div style={{ fontSize: 24, fontWeight: 700, fontFamily: 'var(--mono)', color: 'var(--orange)', marginTop: 2 }}>
                £{pot}
              </div>
            </div>
            <div style={{ textAlign: 'right', fontSize: 11, color: 'var(--text-dim)', lineHeight: 1.6 }}>
              🥇 £{Math.round(pot * 0.6)} (60%)<br />
              🥈 £{Math.round(pot * 0.3)} (30%)<br />
              🥉 £{Math.round(pot * 0.1)} (10%)
            </div>
          </div>
        </div>
      )}

      <LeagueWeek week={week} />

      {/* Tabs */}
      <div role="tablist" aria-label="League views" style={{ display: 'flex', gap: 4, marginBottom: 16, overflowX: 'auto' }}>
        {[
          { id: 'leaderboard', label: '🏆 Board' },
          { id: 'activity', label: '📢 Activity' },
          { id: 'h2h', label: '⚔️ Head-to-Head' },
        ].map(t => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} style={tabStyle(tab === t.id)}>{t.label}</button>
        ))}
      </div>

      {/* Leaderboard */}
      {tab === 'leaderboard' && (league.members || []).length > 0 && (
        <button onClick={async () => {
          const blob = await leagueCard({ name: league.name, rows: league.members, inviteCode: league.invite_code });
          await shareImage(blob, 'courtcall-league.png', `${league.name} on CourtCall`);
        }} style={{
          width: '100%', marginBottom: 10, padding: '0', minHeight: 44, borderRadius: 10, border: '1px solid var(--border)',
          background: 'transparent', color: 'var(--text-muted)', fontSize: 13, fontWeight: 600, cursor: 'pointer',
        }}>
          📸 Share the table
        </button>
      )}
      {tab === 'leaderboard' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {(league.members || []).map((m, i) => {
            const isYou = m.id === user.id;
            return (
              <div key={m.id} className="fade-in" style={{
                background: isYou ? 'var(--accent-glow)' : 'var(--card)',
                borderRadius: 14, padding: '12px 16px',
                border: `1px solid ${i === 0 && m.total_points > 0 ? 'rgba(0,232,123,0.25)' : isYou ? 'rgba(0,232,123,0.15)' : 'var(--border)'}`,
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                animationDelay: `${i * 0.05}s`,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ fontSize: 20, width: 30, textAlign: 'center' }}>
                    {(m.rank ?? i + 1) <= 3 && m.total_points > 0 ? medals[(m.rank ?? i + 1) - 1] : <span style={{ fontSize: 14, color: 'var(--text-dim)', fontFamily: 'var(--mono)' }}>{m.rank ?? i + 1}</span>}
                  </span>
                  <span style={{ fontSize: 22 }}>{m.avatar}</span>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600 }}>
                      {m.username ? <Link to={`/u/${m.username}`} style={{ color: 'inherit', textDecoration: 'none' }}>{m.display_name}</Link> : m.display_name} {!!isYou && <span style={{ fontSize: 10, color: 'var(--accent)' }}>(you)</span>}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                      {m.predictions_made ? `${plural(m.predictions_made, 'pick')} scored` : 'No results yet'}
                      {week?.moves?.[m.id] ? (
                        <span style={{ marginLeft: 6, fontWeight: 700, color: week.moves[m.id] > 0 ? 'var(--accent)' : 'var(--red)' }}
                          aria-label={`${week.moves[m.id] > 0 ? 'up' : 'down'} ${plural(Math.abs(week.moves[m.id]), 'place')} this week`}>
                          {week.moves[m.id] > 0 ? '▲' : '▼'}{Math.abs(week.moves[m.id])}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
                <div style={{
                  fontFamily: 'var(--mono)', fontWeight: 700, fontSize: 18,
                  color: m.total_points > 0 ? 'var(--accent)' : 'var(--text-dim)',
                }}>
                  {m.total_points}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Activity Feed */}
      {tab === 'activity' && (
        <div>
          {activity.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}>📢</div>
              <div style={{ fontSize: 14 }}>No activity yet</div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {activity.map((a, i) => {
                const isYou = a.user_id === user.id;
                const won = !!a.is_scored && a.points_earned > 0;
                return (
                  <div key={a.id} className="fade-in" style={{
                    background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12,
                    padding: 12, animationDelay: `${i * 0.03}s`,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                      <span style={{ fontSize: 16 }}>{a.avatar}</span>
                      <span style={{ fontSize: 13, fontWeight: 600, color: isYou ? 'var(--accent)' : 'var(--text)' }}>
                        {isYou ? 'You' : a.display_name}
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>predicted</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 24 }}>
                      {a.is_hidden ? (
                        <>
                          {a.player1_name} v {a.player2_name}
                          <span style={{ color: 'var(--text-dim)' }}> · pick revealed when play starts 🔒</span>
                        </>
                      ) : (
                        <>
                          <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{a.predicted_winner}</span>
                          {' '}to beat{' '}
                          {a.predicted_winner === a.player1_name ? a.player2_name : a.player1_name}
                        </>
                      )}
                      <span style={{ color: 'var(--text-dim)' }}> · {a.event_code} {a.round_name}</span>
                    </div>
                    {!!a.is_scored && (
                      <div style={{
                        fontSize: 11, marginTop: 4, marginLeft: 24, fontFamily: 'var(--mono)',
                        color: won ? 'var(--accent)' : 'var(--red)',
                      }}>
                        {won ? `✅ +${a.points_earned} pts` : '❌ Wrong'}
                      </div>
                    )}
                    {!a.is_hidden && <div style={{ marginLeft: 24 }}>
                      <ReactionBar
                        predictionId={a.id}
                        reactions={reactions[a.id] || []}
                        currentUserId={user.id}
                        onReact={handleReact}
                        onRemove={handleRemoveReaction}
                      />
                    </div>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Head-to-Head */}
      {tab === 'h2h' && (
        <div>
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>Compare your predictions with:</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {(league.members || []).filter(m => m.id !== user.id).map(m => (
                <button key={m.id} onClick={() => setH2hTarget(m.id)} style={{
                  padding: '0 14px', minHeight: 44, borderRadius: 10, cursor: 'pointer', border: 'none',
                  background: h2hTarget === m.id ? 'var(--accent-glow)' : 'var(--card)',
                  color: h2hTarget === m.id ? 'var(--accent)' : 'var(--text-muted)',
                  fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6,
                }}>
                  <span>{m.avatar}</span> {m.display_name}
                </button>
              ))}
            </div>
          </div>

          {!!h2h && (
            <div>
              {/* Score summary */}
              <div style={{
                background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 16,
                padding: 20, marginBottom: 16, textAlign: 'center',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 20 }}>
                  <div>
                    <div style={{ fontSize: 16 }}>{h2h.user1.avatar}</div>
                    <div style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>You</div>
                    <div style={{ fontSize: 28, fontWeight: 700, fontFamily: 'var(--mono)', color: 'var(--accent)', marginTop: 4 }}>
                      {h2h.user1.totalPoints}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{h2h.user1.matchesWon} wins</div>
                  </div>

                  <div style={{ fontSize: 20, color: 'var(--text-dim)', fontWeight: 700 }}>VS</div>

                  <div>
                    <div style={{ fontSize: 16 }}>{h2h.user2.avatar}</div>
                    <div style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>{h2h.user2.display_name}</div>
                    <div style={{ fontSize: 28, fontWeight: 700, fontFamily: 'var(--mono)', color: 'var(--blue)', marginTop: 4 }}>
                      {h2h.user2.totalPoints}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{h2h.user2.matchesWon} wins</div>
                  </div>
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 10 }}>
                  {h2h.totalMatches} matches compared · {h2h.draws} draws
                </div>
              </div>

              {/* Match-by-match */}
              {h2h.matches.filter(m => m.match_status === 'completed').length > 0 && (
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>Match by Match</div>
                  {h2h.matches.filter(m => m.match_status === 'completed').map((m, i) => {
                    const u1Won = (m.user1_points || 0) > (m.user2_points || 0);
                    const u2Won = (m.user2_points || 0) > (m.user1_points || 0);
                    return (
                      <div key={m.match_id} className="fade-in" style={{
                        background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10,
                        padding: 10, marginBottom: 4, fontSize: 12, animationDelay: `${i * 0.03}s`,
                      }}>
                        <div style={{ color: 'var(--text-dim)', fontSize: 10, marginBottom: 4 }}>
                          {m.event_code} {m.round_name} · {m.player1_name} vs {m.player2_name}
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span style={{ color: u1Won ? 'var(--accent)' : 'var(--text-muted)', fontWeight: u1Won ? 700 : 400 }}>
                            You: {m.user1_pick?.split(' ').pop()} ({m.user1_points || 0}pts)
                          </span>
                          <span style={{ color: u2Won ? 'var(--blue)' : 'var(--text-muted)', fontWeight: u2Won ? 700 : 400 }}>
                            {h2h.user2.display_name}: {m.user2_pick?.split(' ').pop()} ({m.user2_points || 0}pts)
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {h2h.totalMatches === 0 && (
                <div style={{ textAlign: 'center', padding: 30, color: 'var(--text-dim)', fontSize: 13 }}>
                  No shared predictions yet — you both need to predict the same matches.
                </div>
              )}
            </div>
          )}

          {!h2hTarget && (
            <div style={{ textAlign: 'center', padding: 30, color: 'var(--text-dim)', fontSize: 13 }}>
              Select a league member above to compare predictions.
            </div>
          )}
        </div>
      )}

      {!small && (
        <section aria-labelledby="grow-h" style={{ marginTop: 28 }}>
          <h3 id="grow-h" style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, margin: '0 0 10px' }}>
            Invite more players
          </h3>
          {growBlock}
        </section>
      )}
    </div>
  );
}
