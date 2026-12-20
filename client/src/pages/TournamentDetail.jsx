import { useState, useEffect, useCallback, useRef } from 'react';
import PropTypes from 'prop-types';
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useSheet } from '../hooks/useSheet';
import { clearSkipped } from '../utils/pickRun';
import { useAuth } from '../hooks/useAuth';
import { api, peek } from '../utils/api';
import Skeleton from '../components/Skeleton';
import BackButton from '../components/BackButton';
import Tag from '../components/Tag';
import Countdown from '../components/Countdown';
import CrowdBar from '../components/CrowdBar';
import BracketView from '../components/BracketView';
import { slateCard, shareImage, winnerFirst } from '../utils/shareCard';

export default function TournamentDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const toPredMap = (preds) => Object.fromEntries((preds || []).map(p => [p.match_id, p]));
  const [tournament, setTournament] = useState(() => peek(`/tournaments/${id}`) || null);
  const [predictions, setPredictions] = useState(() => toPredMap(peek(`/predictions/${user.id}/${id}`)));
  // The chosen draw, round and view live in the address, so coming back from
  // a pick (or refreshing) lands on the same place.
  const [params, setParams] = useSearchParams();
  const setParam = (changes) => setParams(prev => {
    const next = new URLSearchParams(prev);
    for (const [k, v] of Object.entries(changes)) { if (v == null) next.delete(k); else next.set(k, String(v)); }
    return next;
  }, { replace: true });
  const [drawPickerOpen, setDrawPickerOpen] = useState(false);
  const [sharingSlate, setSharingSlate] = useState(false);
  // Open matches you haven't picked: "Pick all 7" walks through them.
  const [toPick, setToPick] = useState(() => peek('/me/to-pick')?.tournaments?.find(t => t.id === id) || null);
  // How everyone picked the matches that are locked (and how many called the finished ones)
  const [crowd, setCrowd] = useState(() => peek(`/tournaments/${id}/crowd`) || {});
  useEffect(() => { api.crowd(id).then(setCrowd).catch(() => {}); }, [id]);
  useEffect(() => { api.toPick().then(d => setToPick(d.tournaments.find(t => t.id === id) || null)).catch(() => {}); }, [id]);
  // Keep the chosen round's tab in view (it can open on a later round).
  const roundTabs = useRef(null);
  useEffect(() => {
    const tab = roundTabs.current?.querySelector('[aria-selected="true"]');
    if (!tab) return;
    const strip = roundTabs.current;
    const left = tab.offsetLeft - strip.clientWidth / 2 + tab.clientWidth / 2;
    strip.scrollTo({ left: Math.max(0, left), behavior: 'auto' });
  }, [params, tournament, predictions]);
  const closePicker = useCallback(() => setDrawPickerOpen(false), []);
  useSheet(drawPickerOpen, closePicker);
  const [loading, setLoading] = useState(() => !peek(`/tournaments/${id}`));

  // Re-fetch whenever we navigate to this page (location.key changes on every navigation)
  useEffect(() => {
    let cancelled = false;
    if (!peek(`/tournaments/${id}`)) setLoading(true); // otherwise keep showing what we have while refreshing
    Promise.all([
      api.getTournament(id),
      api.getTournamentPredictions(user.id, id),
    ]).then(([t, preds]) => {
      if (cancelled) return;
      setTournament(t);
      setPredictions(toPredMap(preds));
    }).catch(err => { if (!cancelled) console.error(err); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id, user.id, location.key]);

  if (loading || !tournament) return <Skeleton rows={5} label="Loading draw" />;
  if (!tournament) return <div>Tournament not found</div>;

  const events = tournament.events || [];
  const activeEvent = Math.max(0, events.findIndex(e => String(e.id) === params.get('event')));
  const currentEvent = events[activeEvent];
  const rounds = currentEvent?.rounds || [];
  const isOpen = (m) => m.status === 'upcoming' && m.is_predictable !== false && !m.is_locked
    && m.player1_name !== 'TBD' && m.player2_name !== 'TBD';
  // Without a choice in the address: the first round with picks still to make.
  const defaultRound = (() => {
    const toPick = rounds.findIndex(r => (r.matches || []).some(m => isOpen(m) && !predictions[m.id]));
    if (toPick >= 0) return toPick;
    const open = rounds.findIndex(r => (r.matches || []).some(isOpen));
    return open >= 0 ? open : 0;
  })();
  const chosenRound = rounds.findIndex(r => String(r.id) === params.get('round'));
  const activeRound = chosenRound >= 0 ? chosenRound : defaultRound;
  const viewMode = params.get('view') === 'bracket' ? 'bracket' : 'list';
  const selectEvent = (i) => setParam({ event: events[i]?.id, round: null });
  const selectRound = (i) => setParam({ round: rounds[i]?.id });
  const setViewMode = (v) => setParam({ view: v === 'bracket' ? 'bracket' : null });
  const currentRound = rounds[activeRound];
  const matches = currentRound?.matches || [];

  // No deadline = open forever; deadline set and in past = locked
  const deadlinePassed = !!(currentRound?.prediction_deadline && new Date() > new Date(currentRound.prediction_deadline));

  // Calculate prediction progress across all rounds
  const allMatches = rounds.flatMap(r => r.matches);
  const predictableMatches = allMatches.filter(m => m.is_predictable !== false && m.player1_name !== 'TBD' && m.player2_name !== 'TBD');
  const predictedCount = predictableMatches.filter(m => predictions[m.id]).length;
  const progressPct = predictableMatches.length > 0 ? Math.round((predictedCount / predictableMatches.length) * 100) : 0;
  // Your calls in this draw that haven't been played yet: shareable as one "My picks" image.
  const slate = allMatches.filter(m => predictions[m.id] && m.status !== 'completed').map(m => {
    const p = predictions[m.id];
    if (p.predicted_winner === 'Draw') return { winner: m.player1_name, loser: m.player2_name, verb: 'to draw with', score: p.predicted_score };
    const pickedP1 = p.predicted_winner === m.player1_name;
    return { winner: p.predicted_winner, loser: pickedP1 ? m.player2_name : m.player1_name, score: winnerFirst(p.predicted_score, pickedP1) };
  });
  const shareSlate = async () => {
    setSharingSlate(true);
    try {
      const blob = await slateCard({ tournament: tournament.name, draw: currentEvent?.name || 'Draw', picks: slate });
      await shareImage(blob, 'courtcall-my-picks.png', `My picks for ${tournament.name}`);
    } finally { setSharingSlate(false); }
  };

  return (
    <div>
      <BackButton to="/" label="Tournaments" />

      <div style={{ marginBottom: 16 }}>
        <h2 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 4px' }}>{tournament.name}</h2>
        <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>{tournament.club} · {tournament.dates}</div>
        <div style={{ display: 'flex', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
          <Tag text={tournament.surface} color="var(--blue)" />
          <Tag text={tournament.province} color="var(--purple)" />
        </div>
      </div>

      {/* Finished: how you did. Still running: how many picks are left. */}
      {tournament.status === 'completed' && (() => {
        const made = Object.values(predictions);
        const scored = made.filter(p => p.points_earned != null);
        const right = scored.filter(p => p.points_earned > 0).length;
        const pts = scored.reduce((sum, p) => sum + (p.points_earned || 0), 0);
        return (
          <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '12px 14px', marginBottom: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              Final results{made.length ? ` · you called ${right} of ${made.length}` : ' · you made no picks here'}
            </span>
            {made.length > 0 && <span style={{ fontSize: 13, fontFamily: 'var(--mono)', fontWeight: 700, color: 'var(--accent)' }}>{pts} pts</span>}
          </div>
        );
      })()}
      {tournament.status !== 'completed' && predictableMatches.length > 0 && (
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '12px 14px', marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {/* This draw's count; the button below counts open matches across the tournament */}
              {predictedCount === predictableMatches.length
                ? `All picked in ${currentEvent?.name || 'this draw'}`
                : `${currentEvent?.name || 'This draw'}: ${predictedCount} of ${predictableMatches.length} picked`}
            </span>
            <span style={{ fontSize: 12, fontFamily: 'var(--mono)', fontWeight: 700, color: progressPct === 100 ? 'var(--accent)' : 'var(--orange)' }}>
              {progressPct}%
            </span>
          </div>
          <div style={{ height: 6, background: 'var(--bg)', borderRadius: 3, overflow: 'hidden' }}>
            <div style={{
              height: '100%', borderRadius: 3, transition: 'width 0.5s ease',
              width: `${progressPct}%`,
              background: progressPct === 100 ? 'var(--accent)' : 'var(--orange)',
            }} />
          </div>
          {toPick?.open > 0 && (
            <button type="button" onClick={() => { clearSkipped(id); navigate(`/predict/${id}/${toPick.first_match_id}`); }} style={{
              width: '100%', marginTop: 12, minHeight: 46, borderRadius: 'var(--radius-lg)', border: 'none', cursor: 'pointer',
              background: 'var(--accent)', color: 'var(--bg)', fontSize: 14, fontWeight: 700,
            }}>
              {toPick.open === 1 ? 'Pick the last open match' : `Pick all ${toPick.open} open matches`}
            </button>
          )}
          {predictedCount === predictableMatches.length && slate.length >= 2 && (
            <button type="button" onClick={shareSlate} disabled={sharingSlate} style={{
              width: '100%', marginTop: 12, minHeight: 46, borderRadius: 'var(--radius-lg)', border: '1px solid var(--accent)', cursor: 'pointer',
              background: 'var(--accent-glow)', color: 'var(--accent)', fontSize: 14, fontWeight: 700,
            }}>
              {sharingSlate ? 'Making image…' : `Share my ${slate.length} picks`}
            </button>
          )}
        </div>
      )}

      {/* Draw picker — tap to open sheet showing all draws */}
      {events.length > 1 && (
        <>
          <button
            onClick={() => setDrawPickerOpen(true)}
            aria-haspopup="dialog"
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              width: '100%', padding: '0 14px', minHeight: 46, borderRadius: 'var(--radius-lg)', marginBottom: 12,
              border: '1px solid var(--accent)', background: 'var(--accent-glow)',
              color: 'var(--accent)', fontSize: 13, fontWeight: 600, cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <span>{currentEvent?.name || currentEvent?.code || 'Choose a draw'}
              {currentEvent?.format === 'one_set' && (
                <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>one set</span>
              )}
              {currentEvent?.format === 'team_tie' && (
                <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>team ties</span>
              )}
              {currentEvent?.format === 'team_ko' && (
                <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>cup</span>
              )}
            </span>
            <span style={{ fontSize: 12, color: 'var(--text)' }}>{activeEvent + 1} of {events.length} ▾</span>
          </button>

          {/* Full-screen draw picker sheet */}
          {!!drawPickerOpen && (
            <div
              onClick={() => setDrawPickerOpen(false)}
              role="dialog" aria-modal="true" aria-label="Select draw"
              style={{
                position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)',
                zIndex: 1000, display: 'flex', alignItems: 'flex-end',
              }}
            >
              <div
                onClick={e => e.stopPropagation()}
                style={{
                  background: 'var(--card)', borderRadius: '20px 20px 0 0',
                  padding: '8px 0 calc(16px + var(--safe-bottom))', width: '100%', maxWidth: 480, margin: '0 auto',
                  maxHeight: 'calc(85dvh - var(--safe-top))', overflowY: 'auto', overscrollBehavior: 'contain',
                  border: '1px solid var(--border)',
                }}
              >
                {/* Handle bar */}
                <div style={{ width: 36, height: 4, borderRadius: 2, background: 'var(--border)', margin: '8px auto 16px' }} />
                <div style={{ padding: '0 16px 12px', fontSize: 12, fontWeight: 700, color: 'var(--text-muted)' }}>
                  Select Draw
                </div>
                {events.map((e, i) => (
                  <button
                    key={e.id}
                    onClick={() => { selectEvent(i); setDrawPickerOpen(false); }}
                    aria-current={i === activeEvent ? 'true' : undefined}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                      width: '100%', padding: '14px 16px',
                      background: i === activeEvent ? 'var(--accent-glow)' : 'transparent',
                      border: 'none', borderBottom: '1px solid var(--border)',
                      color: i === activeEvent ? 'var(--accent)' : 'var(--text)',
                      fontSize: 14, fontWeight: i === activeEvent ? 600 : 400,
                      cursor: 'pointer', textAlign: 'left',
                    }}
                  >
                    <span>{e.name || e.code}{e.format === 'one_set' && <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--text-dim)', fontWeight: 400 }}>· one set</span>}{e.format === 'team_tie' && <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--text-dim)', fontWeight: 400 }}>· team ties</span>}{e.format === 'team_ko' && <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--text-dim)', fontWeight: 400 }}>· cup</span>}</span>
                    {i === activeEvent && <span style={{ fontSize: 16 }}>✓</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Round tabs */}
      {rounds.length > 0 && (
        <>
          <div role="tablist" aria-label="Rounds" ref={roundTabs} style={{ display: 'flex', gap: 6, overflowX: 'auto', margin: '0 -20px 12px', padding: '0 20px', scrollPaddingInline: 20 }}>
            {rounds.map((r, i) => (
              <button key={r.id} role="tab" aria-selected={activeRound === i} onClick={() => selectRound(i)} style={{
                padding: '0 14px', minHeight: 44, borderRadius: 'var(--radius-md)', flexShrink: 0,
                border: `1px solid ${activeRound === i ? 'var(--accent)' : 'var(--border)'}`,
                background: activeRound === i ? 'var(--accent-glow)' : 'transparent',
                color: activeRound === i ? 'var(--accent)' : 'var(--text-muted)',
                fontSize: 13, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
              }}>
                {r.name}
              </button>
            ))}
          </div>

          {/* When the next pick in this round locks: a match locks at its start or the round deadline, whichever is first */}
          {!!currentRound && !deadlinePassed && (() => {
            const locks = (currentRound.matches || []).filter(isOpen)
              .map(m => [m.scheduled_time, currentRound.prediction_deadline].filter(Boolean).sort()[0])
              .filter(Boolean).sort();
            if (!locks.length) return null;
            const byStart = locks[0] !== currentRound.prediction_deadline;
            return <Countdown deadline={locks[0]} label={byStart ? 'Next pick locks in' : 'Picks lock in'} />;
          })()}
          {!!currentRound && !!deadlinePassed && (
            <div style={{ fontSize: 11, color: 'var(--red)', marginBottom: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
              Picks are locked for this round
            </div>
          )}

          {/* View toggle */}
          {rounds.length > 1 && (
            <div style={{ display: 'flex', gap: 4, marginBottom: 14, background: 'var(--card)', borderRadius: 'var(--radius-md)', padding: 3, width: 'fit-content' }}>
              {[{ id: 'list', label: 'List' }, { id: 'bracket', label: 'Bracket' }].map(v => (
                <button key={v.id} onClick={() => setViewMode(v.id)} aria-pressed={viewMode === v.id} style={{
                  padding: '0 14px', minHeight: 44, borderRadius: 'var(--radius-sm)', border: 'none', cursor: 'pointer',
                  background: viewMode === v.id ? 'var(--accent-glow)' : 'transparent',
                  color: viewMode === v.id ? 'var(--accent)' : 'var(--text-dim)',
                  fontSize: 12, fontWeight: 600,
                }}>
                  {v.label}
                </button>
              ))}
            </div>
          )}

          {/* Bracket View */}
          {viewMode === 'bracket' && rounds.length > 1 ? (
            <BracketView
              rounds={rounds}
              predictions={predictions}
              onSelectMatch={(match) => {
                const isPlayable = match.status === 'upcoming' && match.is_predictable !== false && !match.is_locked && !deadlinePassed;
                if (isPlayable) navigate(`/predict/${id}/${match.id}`);
              }}
            />
          ) : (
          <>
          {/* List View — Matches */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {matches.map((match, i) => {
              const pred = predictions[match.id];
              const isLocked = match.status !== 'upcoming' || deadlinePassed || !!match.is_locked || match.is_predictable === false;
              const isCompleted = match.status === 'completed';
              const p1Won = isCompleted && match.winner_name === match.player1_name;
              const p2Won = isCompleted && match.winner_name === match.player2_name;
              const predCorrect = isCompleted && pred && pred.points_earned > 0;
              const predWrong = isCompleted && pred && pred.points_earned === 0;

              // Border: result outcome > prediction state > open/locked
              const borderColor = isCompleted
                ? predCorrect ? 'color-mix(in srgb, var(--accent) 45%, transparent)'
                  : predWrong ? 'color-mix(in srgb, var(--red) 35%, transparent)'
                  : 'var(--border)'
                : pred ? 'color-mix(in srgb, var(--accent) 20%, transparent)'
                : !isLocked ? 'color-mix(in srgb, var(--orange) 20%, transparent)'
                : 'var(--border)';

              // Top accent stripe color
              const stripeColor = isCompleted
                ? predCorrect ? 'var(--accent)' : predWrong ? 'var(--red)' : null
                : pred ? 'var(--accent)' : null;

              // Scheduled time formatting
              let scheduleLabel = null;
              if (!isCompleted && match.scheduled_time) {
                const d = new Date(match.scheduled_time);
                const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
                const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
                scheduleLabel = `${days[d.getDay()]} ${d.getDate()} ${months[d.getMonth()]} · ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
              }

              return (
                <button
                  key={match.id}
                  onClick={() => !isLocked && navigate(`/predict/${id}/${match.id}`)}
                  disabled={!!isLocked && !isCompleted}
                  style={{
                    background: isLocked && !isCompleted && !pred ? 'var(--bg-raised)' : 'var(--card)', border: `1px solid ${borderColor}`,
                    borderRadius: 'var(--radius-lg)', padding: 14, cursor: isLocked ? 'default' : 'pointer',
                    width: '100%', textAlign: 'left', color: 'var(--text)',
                    transition: 'border-color 0.2s', animation: `fadeIn 0.3s ease ${i * 0.04}s both`,
                    position: 'relative', overflow: 'hidden',
                  }}
                >
                  {!!stripeColor && <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, background: stripeColor }} />}

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ flex: 1 }}>
                      <PlayerLine name={match.player1_name} seed={match.player1_seed} isWinner={p1Won} isLoser={!!isCompleted && !p1Won} isPick={pred?.predicted_winner === match.player1_name} pays={match.odds?.player1} />
                      <div style={{ fontSize: 10, color: 'var(--text-dim)', margin: '3px 0', letterSpacing: 1 }}>
                        VS
                        {/* BUCS team ties can be drawn: show a drawn result, a draw pick and what a draw pays */}
                        {!!isCompleted && match.winner_name === 'Draw' && <span style={{ marginLeft: 8, color: 'var(--text-muted)', fontWeight: 700 }}>DRAW</span>}
                        {pred?.predicted_winner === 'Draw' && <span className="cc-pick" style={{ marginLeft: 8 }}>Your pick: draw</span>}
                        {!pred && match.odds?.draw != null && <span style={{ marginLeft: 8, fontFamily: 'var(--mono)', letterSpacing: 0 }}>draw +{match.odds.draw}</span>}
                      </div>
                      <PlayerLine name={match.player2_name} seed={match.player2_seed} isWinner={p2Won} isLoser={!!isCompleted && !p2Won} isPick={pred?.predicted_winner === match.player2_name} pays={match.odds?.player2} />
                      {!!crowd[match.id] && <CrowdBar crowd={crowd[match.id]} match={match} />}
                      {match.status === 'in_progress' ? (
                        <div style={{ fontSize: 10, color: 'var(--accent)', fontWeight: 700, marginTop: 6, letterSpacing: 0.3 }}>● On court now</div>
                      ) : !!scheduleLabel && (
                        <div style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 6, display: 'flex', alignItems: 'center', gap: 4 }}>
                          {scheduleLabel}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, minWidth: 70, paddingLeft: 8 }}>
                      {isCompleted ? (
                        <>
                          {!!match.score && <div style={{ fontSize: 12, fontFamily: 'var(--mono)', color: 'var(--text-muted)', textAlign: 'right' }}>{match.score}</div>}
                          {pred ? (
                            <div style={{
                              padding: '3px 8px', borderRadius: 'var(--radius-sm)', fontSize: 11, fontWeight: 700, fontFamily: 'var(--mono)',
                              background: predCorrect ? 'var(--accent-glow)' : 'var(--red-glow)',
                              color: predCorrect ? 'var(--accent)' : 'var(--red)',
                            }}>
                              {predCorrect ? `+${pred.points_earned}` : '0'} pts
                            </div>
                          ) : (
                            <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>No pick</span>
                          )}
                        </>
                      ) : pred ? (
                        <div style={{ background: 'var(--accent-glow)', borderRadius: 'var(--radius-md)', padding: '4px 10px', display: 'flex', alignItems: 'center', gap: 4 }}>
                          <span style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 600 }}>Picked</span>
                        </div>
                      ) : !isLocked ? (
                        <div style={{ background: 'var(--orange-glow)', borderRadius: 'var(--radius-md)', padding: '4px 10px' }}>
                          <span style={{ fontSize: 11, color: 'var(--orange)', fontWeight: 600 }}>Pick</span>
                        </div>
                      ) : match.is_predictable === false ? (
                        <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                          {/bye/i.test(`${match.player1_name} ${match.player2_name}`) ? 'Bye' : 'Awaiting players'}
                        </span>
                      ) : (
                        <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>Locked</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {matches.length === 0 && (
            <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
              <div style={{ fontSize: 14 }}>No matches in this round yet</div>
              <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>Admin will add matches when the draw is published</div>
            </div>
          )}
          </>
          )}
        </>
      )}

      {events.length === 0 && (
        <div style={{ textAlign: 'center', padding: 50, color: 'var(--text-muted)' }}>
          <div style={{ fontSize: 14 }}>The draw isn't out yet</div>
          <div style={{ fontSize: 12, marginTop: 4, color: 'var(--text-dim)' }}>Check back closer to the tournament</div>
        </div>
      )}
    </div>
  );
}

PlayerLine.propTypes = {
  name: PropTypes.string.isRequired,
  seed: PropTypes.number,
  isWinner: PropTypes.bool,
  isLoser: PropTypes.bool,
  isPick: PropTypes.bool,
};

function PlayerLine({ name, seed, isWinner, isLoser, isPick, pays }) {
  const color = isWinner ? 'var(--right)' : isLoser ? 'var(--text-dim)' : isPick ? 'var(--pick)' : 'var(--text)';
  const pencilled = isPick && !isWinner && !isLoser;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: isLoser ? 'var(--text-dim)' : undefined }}>
      {!!isWinner && <span style={{ fontSize: 12, color: 'var(--accent)' }}>✓</span>}
      <span className={pencilled ? 'cc-pick' : undefined} style={{ fontSize: pencilled ? 'calc(15px * var(--hand-scale))' : 15, fontWeight: isWinner || pencilled ? 700 : 500, color }}>
        {name}
      </span>
      {!!pencilled && <span className="sr-only"> (your pick)</span>}
      {!!seed && <span style={{ fontSize: 10, fontWeight: 700, color: isLoser ? 'var(--text-dim)' : 'var(--orange)', fontFamily: 'var(--mono)' }}>[{seed}]</span>}
      {pays != null && <span style={{ fontSize: 11, fontFamily: 'var(--mono)', color: pays > 10 ? 'var(--orange)' : 'var(--text-dim)' }}>+{pays}</span>}
    </div>
  );
}
