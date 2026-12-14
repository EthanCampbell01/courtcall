import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { api, peek } from '../utils/api';
import Skeleton from '../components/Skeleton';
import BackButton from '../components/BackButton';
import { useGoBack } from '../utils/nav';
import { useSheet } from '../hooks/useSheet';
import Tag from '../components/Tag';
import { validatePredictedScore } from '../utils/score';
import FormGuide from '../components/FormGuide';
import TeamTiePick from '../components/TeamTiePick';

const findMatch = (t, matchId) => {
  for (const ev of t?.events || []) {
    for (const rd of ev.rounds || []) {
      const m = (rd.matches || []).find(x => x.id === matchId);
      if (m) return { ...m, format: ev.format || 'best_of_3' };
    }
  }
  return null;
};

const SCORING = { correctWinner: 10, correctSets: 5, correctScore: 15, upsetBonus: 8, perfectMatch: 10 };

export default function PredictionForm({ showToast }) {
  const { tournamentId, matchId } = useParams();
  const { user } = useAuth();
  const goBack = useGoBack();
  // Coming from the draw, the tournament is already cached: open instantly.
  const [match, setMatch] = useState(() => findMatch(peek(`/tournaments/${tournamentId}`), matchId));
  const [winner, setWinner] = useState(null);
  const [sets, setSets] = useState(2);
  const [scores, setScores] = useState([['', ''], ['', ''], ['', '']]);
  const [loading, setLoading] = useState(() => !findMatch(peek(`/tournaments/${tournamentId}`), matchId));
  const [saving, setSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const closeConfirm = useCallback(() => setShowConfirm(false), []);
  useSheet(showConfirm, closeConfirm);
  const scoreInputs = useRef({});
  const [isEdit, setIsEdit] = useState(false);
  const [odds, setOdds] = useState(null);
  useEffect(() => { api.getMatchOdds(matchId).then(setOdds).catch(() => {}); }, [matchId]);

  useEffect(() => {
    api.getTournament(tournamentId).then(t => setMatch(findMatch(t, matchId)))
      .catch(console.error).finally(() => setLoading(false));

    // Load existing prediction
    api.getTournamentPredictions(user.id, tournamentId).then(preds => {
      const existing = preds.find(p => p.match_id === matchId);
      if (existing) {
        setIsEdit(true);
        setWinner(existing.predicted_winner);
        setSets(existing.predicted_sets || 2);
        if (existing.predicted_score) {
          const parts = existing.predicted_score.trim().split(/\s+/);
          const newScores = [['', ''], ['', ''], ['', '']];
          parts.forEach((setScore, i) => {
            if (i < 3) {
              // Strip tiebreak parens before splitting: "7-6(5)" -> "7-6"
              const clean = setScore.replace(/\(\d+\)/g, '');
              const halves = clean.split('-');
              if (halves.length === 2) {
                newScores[i] = [halves[0], halves[1]];
              }
            }
          });
          setScores(newScores);
        }
      }
    }).catch(console.error);
  }, [tournamentId, matchId, user.id]);

  // One-set events (e.g. a single set to 10): no set count, one score column.
  const oneSet = match?.format === 'one_set';
  const setCount = oneSet ? 1 : sets;

  const scoreString = useMemo(() => {
    const parts = [];
    for (let i = 0; i < setCount; i++) {
      if (scores[i][0] !== '' && scores[i][1] !== '') {
        parts.push(`${scores[i][0]}-${scores[i][1]}`);
      }
    }
    return parts.join(' ');
  }, [scores, setCount]);

  const scoreError = useMemo(() => {
    if (!scoreString || !match || !winner) return null;
    return validatePredictedScore(scoreString, { winnerIsPlayer1: winner === match.player1_name, sets, format: match.format });
  }, [scoreString, match, winner, sets]);

  const canSave = !!winner && !scoreError;

  const winnerPoints = odds && winner ? (winner === match?.player1_name ? odds.player1.points : odds.player2.points) : SCORING.correctWinner;
  // Backing the outsider (pays more than an even match)
  const isUpset = !!odds && !!winner && winnerPoints > 10;

  const maxPoints = winnerPoints + (oneSet ? 0 : SCORING.correctSets) + (scoreString ? SCORING.correctScore + SCORING.perfectMatch : 0);

  const handleSave = async () => {
    if (!winner) return;

    if (scoreError) { showToast(scoreError); setShowConfirm(false); return; }

    setSaving(true);
    try {
      await api.submitPrediction({
        match_id: matchId,
        predicted_winner: winner,
        predicted_sets: oneSet ? null : sets,
        predicted_score: scoreString || null,
      });
      showToast(isEdit ? 'Prediction updated! 🎾' : 'Prediction locked in! 🎾');
      setShowConfirm(false);
      goBack(`/tournament/${tournamentId}`); // back to the same draw, round and scroll position
    } catch (err) {
      setShowConfirm(false);
      showToast('Error: ' + err.message);
    }
    setSaving(false);
  };

  const updateScore = (setIdx, playerIdx, val) => {
    const newScores = scores.map(s => [...s]);
    newScores[setIdx][playerIdx] = val;
    setScores(newScores);
    // Normal sets never go past 7, so one digit is a whole entry: move on
    // set by set (yours, theirs, next set). One-set and match-tiebreak
    // scores can reach 10+, so those wait for you.
    if (!oneSet && setIdx < 2 && /^\d$/.test(val)) {
      const next = playerIdx === 0 ? `${setIdx}-1` : `${setIdx + 1}-0`;
      const el = setIdx + (playerIdx === 0 ? 0 : 1) < setCount ? scoreInputs.current[next] : null;
      if (el) el.focus(); else document.activeElement?.blur?.();
    }
  };

  if (loading) return <Skeleton rows={4} label="Loading match" />;
  if (!match) return (
    <div>
      <BackButton to={`/tournament/${tournamentId}`} label="Back to draw" />
      <div style={{ textAlign: 'center', padding: 50, color: 'var(--text-muted)' }}>
        <div style={{ fontSize: 16, fontWeight: 600 }}>Match not found</div>
        <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 4 }}>The draw may have changed since this link was shared.</div>
      </div>
    </div>
  );

  if (match.is_predictable === false || match.player1_name === 'TBD' || match.player2_name === 'TBD') {
    return (
      <div>
        <BackButton to={`/tournament/${tournamentId}`} label="Back to draw" />
        <div style={{ textAlign: 'center', padding: 50, color: 'var(--text-muted)' }}>
          <div style={{ fontSize: 50, marginBottom: 16 }}>⏳</div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Match not ready yet</div>
          <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 4 }}>
            Both players need to be confirmed before you can predict.
          </div>
        </div>
      </div>
    );
  }

  if (match.is_locked) {
    return (
      <div>
        <BackButton to={`/tournament/${tournamentId}`} label="Back to draw" />
        <div style={{ textAlign: 'center', padding: 50, color: 'var(--text-muted)' }}>
          <div style={{ fontSize: 50, marginBottom: 16 }}>🔒</div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Picks are locked</div>
          <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 4 }}>
            This match has started or its deadline has passed.
          </div>
        </div>
      </div>
    );
  }
  // BUCS team ties: pick a team or a draw, then the rubber score.
  if (match.format === 'team_tie') {
    return (
      <TeamTiePick
        key={isEdit ? 'edit' : 'new'}
        match={match} tournamentId={tournamentId} odds={odds} showToast={showToast} isEdit={isEdit}
        initialPick={winner} initialScore={scores[0][0] !== '' ? `${scores[0][0]}-${scores[0][1]}` : null}
      />
    );
  }


  if (match.status !== 'upcoming') {
    return (
      <div>
        <BackButton to={`/tournament/${tournamentId}`} label="Back to draw" />
        <div style={{ textAlign: 'center', padding: 50, color: 'var(--text-muted)' }}>
          <div style={{ fontSize: 50, marginBottom: 16 }}>🔒</div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Match already {match.status}</div>
          <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 4 }}>
            Predictions are no longer accepted for this match.
          </div>
        </div>
      </div>
    );
  }

  const inputStyle = {
    width: 48, height: 48, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)',
    color: 'var(--text)', fontSize: 18, fontWeight: 700, textAlign: 'center', fontFamily: 'var(--mono)', outline: 'none',
  };

  return (
    <div>
      <BackButton to={`/tournament/${tournamentId}`} label="Back to draw" />
      <h2 style={{ fontSize: 17, fontWeight: 700, margin: '0 0 8px' }}>Make Your Call</h2>

      {match.scheduled_time && (() => {
        const d = new Date(match.scheduled_time);
        const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        return (
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 6 }}>
            🕐 {days[d.getDay()]} {d.getDate()} {months[d.getMonth()]} · {String(d.getHours()).padStart(2, '0')}:{String(d.getMinutes()).padStart(2, '0')}
          </div>
        );
      })()}

      {/* Winner */}
      <div style={{ marginBottom: 24 }}>
        <label style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 10, display: 'block' }}>
          Who wins? <span style={{ color: 'var(--accent)' }}>underdogs pay more</span>
        </label>
        {[{ name: match.player1_name, seed: match.player1_seed, o: odds?.player1 }, { name: match.player2_name, seed: match.player2_seed, o: odds?.player2 }].map(p => {
          const selected = winner === p.name;
          return (
            <button key={p.name} onClick={() => setWinner(p.name)} style={{
              width: '100%', padding: 16, marginBottom: 8, borderRadius: 14, cursor: 'pointer',
              background: selected ? 'var(--accent-glow)' : 'var(--card)',
              border: `2px solid ${selected ? 'var(--accent)' : 'var(--border)'}`,
              color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', transition: 'all 0.2s',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ width: 24, height: 24, borderRadius: 12, border: `2px solid ${selected ? 'var(--accent)' : 'var(--border)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {selected && <div style={{ width: 12, height: 12, borderRadius: 6, background: 'var(--accent)' }} />}
                </div>
                <span style={{ fontSize: 15, fontWeight: selected ? 700 : 500 }}>{p.name}</span>
                {p.seed && <span style={{ fontSize: 11, color: 'var(--orange)', fontFamily: 'var(--mono)', fontWeight: 700 }}>[{p.seed}]</span>}
              </div>
              {p.o && (
                <span style={{ textAlign: 'right' }}>
                  <span style={{ display: 'block', fontFamily: 'var(--mono)', fontWeight: 700, fontSize: 15, color: p.o.points > 10 ? 'var(--orange)' : 'var(--accent)' }}>+{p.o.points}</span>
                  <span style={{ display: 'block', fontSize: 11, color: 'var(--text-dim)' }}>{Math.round(p.o.chance * 100)}% chance</span>
                </span>
              )}
            </button>
          );
        })}
        {odds && (
          <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>
            {odds.basis === 'none'
              ? 'No results or seeds yet, so this one is even.'
              : `Chances from ${odds.basis}. Your points are fixed when you save the pick.`}
          </div>
        )}
      </div>

      <FormGuide matchId={match.id} player1={match.player1_name} player2={match.player2_name} />

      {/* Sets (not asked for one-set events) */}
      {!oneSet && (
      <div style={{ marginBottom: 24 }}>
        <label style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 10, display: 'block' }}>
          Sets <span style={{ color: 'var(--accent)' }}>+{SCORING.correctSets} pts</span>
        </label>
        <div style={{ display: 'flex', gap: 8 }}>
          {[2, 3].map(n => (
            <button key={n} onClick={() => setSets(n)} style={{
              flex: 1, padding: '12px 0', borderRadius: 12, cursor: 'pointer',
              background: sets === n ? 'var(--accent-glow)' : 'var(--card)',
              border: `2px solid ${sets === n ? 'var(--accent)' : 'var(--border)'}`,
              color: sets === n ? 'var(--accent)' : 'var(--text-muted)', fontSize: 14, fontWeight: 700, fontFamily: 'var(--mono)',
            }}>
              {n === 2 ? 'Straight Sets' : '3 Sets'}
            </button>
          ))}
        </div>
      </div>
      )}

      {/* Score */}
      <div style={{ marginBottom: 28 }}>
        <label style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 10, display: 'block' }}>
          Score (optional) <span style={{ color: 'var(--accent)' }}>+{SCORING.correctScore} pts</span>
        </label>
        <div style={{ background: 'var(--card)', borderRadius: 14, padding: 16, border: '1px solid var(--border)' }}>
          {[match.player1_name, match.player2_name].map((pName, pIdx) => (
            <div key={pName} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: pIdx === 0 ? 8 : 0 }}>
              <span style={{ fontSize: 12, fontWeight: 600, width: 85, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {pName.split(' ').pop()}
              </span>
              {Array.from({ length: setCount }).map((_, sIdx) => (
                <span key={sIdx} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  {sIdx > 0 && <span style={{ color: 'var(--text-dim)', width: 8 }}>–</span>}
                  <input
                    type="number" min="0" max={oneSet || sIdx === 2 ? 30 : 7} inputMode="numeric"
                    aria-label={`${pName}, set ${sIdx + 1} games`}
                    ref={el => { scoreInputs.current[`${sIdx}-${pIdx}`] = el; }}
                    enterKeyHint={sIdx + 1 < setCount || pIdx === 0 ? 'next' : 'done'}
                    value={scores[sIdx][pIdx]}
                    onChange={e => updateScore(sIdx, pIdx, e.target.value)}
                    style={inputStyle} placeholder="-"
                  />
                </span>
              ))}
            </div>
          ))}
          {oneSet && (
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 10 }}>
              This event is played as one set (often first to 9 or 10 games).
            </div>
          )}
          {!oneSet && sets === 3 && (
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 10 }}>
              Third set a match tiebreak? Enter it as 10-8.
            </div>
          )}
          {scoreError && (
            <div role="alert" style={{ fontSize: 12, color: 'var(--red)', marginTop: 10 }}>{scoreError}</div>
          )}
        </div>
      </div>

      {/* Preview */}
      {winner && (
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: 14, marginBottom: 20 }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 }}>Your prediction</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--accent)' }}>{winner} wins</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 2 }}>{oneSet ? (scoreString || 'score not picked') : <>in {sets} sets {scoreString && `· ${scoreString}`}</>}</div>
          <div style={{ fontSize: 12, color: 'var(--blue)', marginTop: 6, fontFamily: 'var(--mono)' }}>Max pts: {maxPoints}</div>
        </div>
      )}

      {/* Kept in reach at the bottom of the screen, above the iPhone home bar */}
      <div style={{
        position: 'sticky', bottom: 0, zIndex: 5, margin: '0 -20px', padding: '12px 20px calc(12px + var(--safe-bottom))',
        background: 'linear-gradient(to top, var(--bg) 70%, rgba(8,11,16,0))',
      }}>
      <button onClick={() => setShowConfirm(true)} disabled={!canSave || saving} style={{
        width: '100%', padding: 16, borderRadius: 14, border: 'none', cursor: canSave ? 'pointer' : 'default',
        background: canSave ? 'linear-gradient(135deg, var(--accent), var(--accent-dim))' : 'var(--border)',
        color: canSave ? 'var(--bg)' : 'var(--text-dim)', fontSize: 15, fontWeight: 700,
        boxShadow: canSave ? '0 4px 20px var(--accent-glow)' : 'none', opacity: saving ? 0.6 : 1,
      }}>
        {saving ? 'Saving...' : !winner ? 'Pick a winner' : isEdit ? 'Update Prediction 🎾' : 'Lock It In 🎾'}
      </button>
      </div>

      {/* Confirmation overlay */}
      {showConfirm && (
        <div onClick={() => setShowConfirm(false)} role="dialog" aria-modal="true" aria-label={isEdit ? 'Update your call' : 'Confirm your call'} style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)',
          zIndex: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
        }}>
          <div onClick={e => e.stopPropagation()} style={{
            background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 20,
            padding: 24, width: '100%', maxWidth: 340, animation: 'fadeIn 0.2s ease',
          }}>
            <div style={{ textAlign: 'center', marginBottom: 20 }}>
              <div style={{ fontSize: 40, marginBottom: 8 }}>🎾</div>
              <div style={{ fontSize: 16, fontWeight: 700 }}>{isEdit ? 'Update Your Call' : 'Confirm Your Call'}</div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 6, lineHeight: 1.5 }}>
                <span style={{ color: 'var(--accent)', fontWeight: 700 }}>{winner}</span> to win
                {scoreString ? ` ${scoreString}` : oneSet ? '' : ` in ${sets} sets`}
              </div>
              {isUpset && <div style={{ fontSize: 12, color: 'var(--orange)', marginTop: 4 }}>🔥 Backing the underdog: +{winnerPoints} if right</div>}
            </div>

            <button onClick={handleSave} disabled={saving} style={{
              width: '100%', padding: 14, borderRadius: 12, border: 'none', cursor: 'pointer',
              background: 'linear-gradient(135deg, var(--accent), var(--accent-dim))',
              color: 'var(--bg)', fontSize: 15, fontWeight: 700, marginBottom: 8,
              opacity: saving ? 0.6 : 1,
            }}>
              {saving ? 'Locking in...' : isEdit ? '✅ Update Prediction' : '✅ Confirm & Lock In'}
            </button>

            <button onClick={() => setShowConfirm(false)} style={{
              width: '100%', padding: 12, borderRadius: 12, border: '1px solid var(--border)',
              background: 'transparent', color: 'var(--text-muted)', fontSize: 14, cursor: 'pointer',
            }}>
              Go Back
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
