import { useState, useEffect, useRef } from 'react';
import { useParams } from 'react-router-dom';
import PropTypes from 'prop-types';
import { useAuth } from '../hooks/useAuth';
import { api, peek } from '../utils/api';
import Skeleton from '../components/Skeleton';
import BackButton from '../components/BackButton';
import FormGuide from '../components/FormGuide';
import TeamTiePick from '../components/TeamTiePick';
import ScorePicker, { tap } from '../components/ScorePicker';
import { validatePredictedScore } from '../utils/score';
import { usePickRun } from '../utils/pickRun';
import { useGoBack } from '../utils/nav';

const SCORING = { correctWinner: 10, correctSets: 5, correctScore: 15, perfectMatch: 10 };

// The match, with its event's format, names and (for one-set events) how
// many games usually win it, from the results already in.
const findMatch = (t, matchId) => {
  for (const ev of t?.events || []) {
    for (const rd of ev.rounds || []) {
      const m = (rd.matches || []).find(x => x.id === matchId);
      if (!m) continue;
      const highs = ev.rounds.flatMap(r => r.matches || [])
        .map(x => (x.status === 'completed' && /^\d+-\d+$/.test(x.score || '') ? Math.max(...x.score.split('-').map(Number)) : null))
        .filter(Boolean);
      const counts = highs.reduce((acc, h) => ({ ...acc, [h]: (acc[h] || 0) + 1 }), {});
      const target = Number(Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0]) || 10;
      return { ...m, format: ev.format || 'best_of_3', eventName: ev.name, roundName: rd.name, target };
    }
  }
  return null;
};

const Message = ({ tournamentId, icon, title, body }) => (
  <div>
    <BackButton to={`/tournament/${tournamentId}`} label="Back to draw" />
    <div style={{ textAlign: 'center', padding: 50, color: 'var(--text-muted)' }}>
      {!!icon && <div aria-hidden="true" style={{ fontSize: 50, marginBottom: 16 }}>{icon}</div>}
      <div style={{ fontSize: 16, fontWeight: 600 }}>{title}</div>
      <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 4 }}>{body}</div>
    </div>
  </div>
);
Message.propTypes = { tournamentId: PropTypes.string, icon: PropTypes.string, title: PropTypes.string, body: PropTypes.string };

PredictionForm.propTypes = { showToast: PropTypes.func.isRequired };

// A fresh form for each match, so moving to the next match in a run starts clean.
export default function PredictionFormRoute(props) {
  const { matchId } = useParams();
  return <PredictionForm key={matchId} {...props} />;
}

function PredictionForm({ showToast }) {
  const { tournamentId, matchId } = useParams();
  const { user } = useAuth();
  const run = usePickRun(tournamentId, matchId);
  const goBack = useGoBack();
  const cached = findMatch(peek(`/tournaments/${tournamentId}`), matchId);
  const [match, setMatch] = useState(cached);
  const [loading, setLoading] = useState(!cached);
  const [winner, setWinner] = useState(null);
  const [sets, setSets] = useState(2);
  const [score, setScore] = useState(null);
  const [existing, setExisting] = useState(undefined); // undefined: still loading
  const [odds, setOdds] = useState(null);
  const [saving, setSaving] = useState(false);
  const howRef = useRef(null);

  useEffect(() => { api.getMatchOdds(matchId).then(setOdds).catch(() => {}); }, [matchId]);
  useEffect(() => {
    api.getTournament(tournamentId).then(t => setMatch(findMatch(t, matchId)))
      .catch(console.error).finally(() => setLoading(false));
    api.getTournamentPredictions(user.id, tournamentId).then(preds => {
      const p = preds.find(x => x.match_id === matchId) || null;
      setExisting(p);
      if (p) { setWinner(p.predicted_winner); setSets(p.predicted_sets || 2); setScore(p.predicted_score || null); }
    }).catch(() => setExisting(null));
  }, [tournamentId, matchId, user.id]);

  const isEdit = !!existing;
  if (loading || existing === undefined) return <Skeleton rows={4} label="Loading match" />;
  if (!match) return <Message tournamentId={tournamentId} title="Match not found" body="The draw may have changed since this link was shared." />;
  if (match.is_predictable === false || match.player1_name === 'TBD' || match.player2_name === 'TBD') {
    return <Message tournamentId={tournamentId} icon="⏳" title="Match not ready yet" body="Both players need to be confirmed before you can pick." />;
  }
  if (match.is_locked) return <Message tournamentId={tournamentId} icon="🔒" title="Picks are locked" body="This match has started or its deadline has passed." />;
  if (match.status !== 'upcoming') return <Message tournamentId={tournamentId} icon="🔒" title={`Match already ${match.status}`} body="Picks are no longer taken for this match." />;

  // BUCS team ties: a team or a draw, then the rubber score (cup ties: just the team).
  if (match.format === 'team_tie' || match.format === 'team_ko') {
    return (
      <TeamTiePick match={match} tournamentId={tournamentId} odds={odds} showToast={showToast} isEdit={isEdit} run={run}
        initialPick={existing?.predicted_winner || null} initialScore={existing?.predicted_score || null} />
    );
  }

  const oneSet = match.format === 'one_set';
  const winnerIsP1 = winner === match.player1_name;
  const scoreError = score && winner ? validatePredictedScore(score, { winnerIsPlayer1: winnerIsP1, sets, format: match.format }) : null;
  const winnerPoints = odds && winner ? (winnerIsP1 ? odds.player1.points : odds.player2.points) : SCORING.correctWinner;
  const total = winnerPoints + (oneSet ? 0 : SCORING.correctSets) + (score ? SCORING.correctScore + SCORING.perfectMatch : 0);
  const canSave = !!winner && !scoreError && !saving;

  const pickWinner = (name) => {
    tap();
    setWinner(name);
    // Bring the score choices into view the first time.
    if (!winner) setTimeout(() => howRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      await api.submitPrediction({ match_id: matchId, predicted_winner: winner, predicted_sets: oneSet ? null : sets, predicted_score: score || null });
      // Editing goes back to where you came from; a new pick moves on to the next open match.
      if (isEdit) { goBack(`/tournament/${tournamentId}`); showToast('Pick updated 🎾'); return; }
      const left = await run.advance();
      showToast(left > 0 ? `Locked in 🎾 ${left} to go` : run.total > 1 ? 'All picked 🎉 Results land as they come in' : 'Locked in 🎾');
    } catch (err) {
      showToast(err.message || "Couldn't save your pick");
      setSaving(false);
    }
  };

  const when = match.scheduled_time ? new Date(match.scheduled_time) : null;
  const whenText = when && !isNaN(when)
    ? when.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : null;
  const winnerShort = winner ? winner.split(' / ')[0].split(' ').pop() : '';
  const summary = !winner ? null
    : `${winner} ${oneSet ? 'to win' : sets === 2 ? 'in straight sets' : 'in three sets'}${score ? ` · ${score.split(' ').map(s => (winnerIsP1 ? s : s.split('-').reverse().join('-'))).join(' ')}` : ''}`;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <BackButton to={`/tournament/${tournamentId}`} label="Back to draw" />
        {!isEdit && run.total > 1 && (
          <span style={{ fontSize: 12, color: 'var(--text-muted)', fontFamily: 'var(--mono)', marginTop: -6 }}>
            {run.total} to pick
          </span>
        )}
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>
        {[match.eventName, match.roundName].filter(Boolean).join(' · ')}
      </div>
      <h2 style={{ fontSize: 20, fontWeight: 700, margin: '4px 0 2px' }}>Who wins?</h2>
      <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 16 }}>
        {whenText ? `🕐 ${whenText} · ` : ''}<span style={{ color: 'var(--accent)' }}>underdogs pay more</span>
      </div>

      <div role="radiogroup" aria-label="Winner" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 8 }}>
        {[{ name: match.player1_name, seed: match.player1_seed, o: odds?.player1 }, { name: match.player2_name, seed: match.player2_seed, o: odds?.player2 }].map(p => {
          const on = winner === p.name;
          return (
            <button key={p.name} type="button" role="radio" aria-checked={on} onClick={() => pickWinner(p.name)}
              className={on ? 'chip-pop' : undefined}
              style={{
                width: '100%', padding: '14px 16px', minHeight: 64, borderRadius: 14, cursor: 'pointer', textAlign: 'left',
                background: on ? 'var(--accent-glow)' : 'var(--card)', border: `2px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                transition: 'background 0.15s, border-color 0.15s',
              }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span aria-hidden="true" style={{ width: 22, height: 22, flexShrink: 0, borderRadius: 11, border: `2px solid ${on ? 'var(--accent)' : 'var(--border-light)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {!!on && <span style={{ width: 10, height: 10, borderRadius: 5, background: 'var(--accent)' }} />}
                </span>
                <span style={{ fontSize: 16, fontWeight: on ? 700 : 600 }}>{p.name}</span>
                {!!p.seed && <span style={{ fontSize: 11, color: 'var(--orange)', fontFamily: 'var(--mono)', fontWeight: 700 }}>[{p.seed}]</span>}
              </span>
              {!!p.o && (
                <span style={{ textAlign: 'right', flexShrink: 0 }}>
                  <span style={{ display: 'block', fontFamily: 'var(--mono)', fontWeight: 700, fontSize: 16, color: p.o.points > 10 ? 'var(--orange)' : 'var(--accent)' }}>+{p.o.points}</span>
                  <span style={{ display: 'block', fontSize: 11, color: 'var(--text-dim)' }}>{Math.round(p.o.chance * 100)}% chance</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      {!!odds && (
        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 20 }}>
          {odds.basis === 'none' ? 'No results or seeds yet, so this one starts even.' : `Chances from ${odds.basis}. Points are fixed when you save.`}
        </div>
      )}

      <div ref={howRef} style={{ scrollMarginTop: 'calc(var(--safe-top) + 12px)' }}>
        {!!winner && (
          <section className="fade-in" aria-label="Score" style={{ marginBottom: 8 }}>
            <h3 style={{ fontSize: 15, fontWeight: 700, margin: '4px 0 2px' }}>
              {oneSet ? 'Final score' : `How does ${winnerShort} do it?`}
            </h3>
            <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 12 }}>
              {oneSet ? 'Optional:' : `Sets +${SCORING.correctSets}.`} exact score +{SCORING.correctScore}, and +{SCORING.perfectMatch} if everything's right.
            </div>
            <ScorePicker format={match.format} winner={winner} winnerIsPlayer1={winnerIsP1} sets={sets} onSets={setSets}
              score={score} onScore={setScore} target={match.target} />
            {!!scoreError && <div role="alert" style={{ fontSize: 12, color: 'var(--red)', marginTop: 6 }}>{scoreError}</div>}
          </section>
        )}
      </div>

      <div style={{ marginTop: 18 }}>
        <FormGuide matchId={match.id} player1={match.player1_name} player2={match.player2_name} />
      </div>

      {/* In reach at the bottom of the screen, above the iPhone home bar */}
      <div style={{
        position: 'sticky', bottom: 0, zIndex: 5, margin: '0 -20px', padding: '10px 20px calc(10px + var(--safe-bottom))',
        background: 'linear-gradient(to top, var(--bg) 75%, rgba(8,11,16,0))',
      }}>
        {!!summary && (
          <div aria-live="polite" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, marginBottom: 8, fontSize: 13 }}>
            <span style={{ color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{summary}</span>
            <span style={{ fontFamily: 'var(--mono)', fontWeight: 700, color: 'var(--accent)', flexShrink: 0 }}>up to +{total}</span>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          {!isEdit && run.total > 1 && (
            <button type="button" onClick={() => { tap(); run.advance({ skip: true }); }} style={{
              minHeight: 52, padding: '0 16px', borderRadius: 14, border: '1px solid var(--border)', background: 'var(--card)',
              color: 'var(--text-muted)', fontSize: 14, fontWeight: 600, cursor: 'pointer',
            }}>Skip</button>
          )}
          <button type="button" onClick={save} disabled={!canSave} style={{
            flex: 1, minHeight: 52, borderRadius: 14, border: 'none', cursor: canSave ? 'pointer' : 'default',
            background: canSave ? 'linear-gradient(135deg, var(--accent), var(--accent-dim))' : 'var(--border)',
            color: canSave ? 'var(--bg)' : 'var(--text-dim)', fontSize: 16, fontWeight: 700,
            boxShadow: canSave ? '0 4px 20px var(--accent-glow)' : 'none', opacity: saving ? 0.7 : 1,
          }}>
            {saving ? 'Saving…' : !winner ? 'Pick a winner' : isEdit ? 'Update pick' : run.remaining > 0 ? 'Lock it in · next →' : 'Lock it in 🎾'}
          </button>
        </div>
      </div>
    </div>
  );
}
