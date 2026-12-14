import { useState } from 'react';
import PropTypes from 'prop-types';
import { api } from '../utils/api';
import { useGoBack } from '../utils/nav';
import BackButton from './BackButton';
import FormGuide from './FormGuide';
import { tap } from './ScorePicker';

TeamTiePick.propTypes = {
  match: PropTypes.object.isRequired,
  tournamentId: PropTypes.string.isRequired,
  odds: PropTypes.object,
  initialPick: PropTypes.string,
  initialScore: PropTypes.string,
  isEdit: PropTypes.bool,
  showToast: PropTypes.func.isRequired,
  run: PropTypes.object,
};

const DRAW = 'Draw';
const SCORE_POINTS = 15;
const BOTH_BONUS = 10;
// Rubbers won by the side you pick, best first. Stored home team first.
const WINS = [[6, 0], [5, 1], [4, 2]];

/**
 * A BUCS team tie: six rubbers between two university teams. Pick the home
 * team, the away team or a draw, then the rubber score.
 * A cup tie (format 'team_ko') is knockout: just pick the team that goes through.
 */
export default function TeamTiePick({ match, tournamentId, odds, initialPick, initialScore, isEdit, showToast, run }) {
  const goBack = useGoBack();
  const home = match.player1_name, away = match.player2_name;
  const cup = match.format === 'team_ko';
  const [pick, setPick] = useState(initialPick || null); // home name, away name or 'Draw'
  const [score, setScore] = useState(initialScore || null); // "4-2", home first
  const [saving, setSaving] = useState(false);

  const choose = (p) => {
    tap();
    setPick(p);
    if (p === DRAW) setScore('3-3');
    else if (score) {
      // Keep a score that still fits; otherwise ask again.
      const [h, a] = score.split('-').map(Number);
      if ((p === home) !== (h > a) || h === a) setScore(null);
    }
  };

  const outcomes = [
    { id: home, label: home, side: cup ? 'Home · goes through' : 'Home', points: odds?.player1?.points, chance: odds?.player1?.chance },
    ...(cup ? [] : [{ id: DRAW, label: 'Draw', side: '3–3', points: odds?.draw?.points ?? 25 }]),
    { id: away, label: away, side: cup ? 'Away · goes through' : 'Away', points: odds?.player2?.points, chance: odds?.player2?.chance },
  ];
  const picked = outcomes.find(o => o.id === pick);
  const resultPoints = picked?.points ?? 10;
  const canSave = !!pick && (cup || !!score) && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      await api.submitPrediction({ match_id: match.id, predicted_winner: pick, predicted_sets: null, predicted_score: cup ? null : score });
      if (isEdit || !run) { goBack(`/tournament/${tournamentId}`); showToast(isEdit ? 'Pick updated 🎾' : 'Pick locked in 🎾'); return; }
      const left = await run.advance();
      showToast(left > 0 ? `Locked in 🎾 ${left} to go` : run.total > 1 ? 'All picked 🎉 Results land as they come in' : 'Pick locked in 🎾');
    } catch (e) {
      showToast(e.message || "Couldn't save your pick");
      setSaving(false);
    }
  };

  const scoreWords = (s) => {
    const [h, a] = s.split('-').map(Number);
    return h === a ? '3–3' : h > a ? `${h}–${a}` : `${a}–${h}`;
  };
  const showRun = !isEdit && run && run.total > 1;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <BackButton to={`/tournament/${tournamentId}`} label="Back to draw" />
        {showRun && <span style={{ fontSize: 12, color: 'var(--text-muted)', fontFamily: 'var(--mono)', marginTop: -6 }}>{run.total} to pick</span>}
      </div>
      <div style={{ fontSize: 12, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>
        {cup ? 'Cup tie · knockout' : 'Team tie · 6 rubbers'}
      </div>
      <h2 style={{ fontSize: 20, fontWeight: 700, margin: '4px 0 18px', lineHeight: 1.25 }}>
        {home} <span style={{ color: 'var(--text-dim)', fontWeight: 500 }}>v</span> {away}
      </h2>

      <div id="tie-result-label" style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, marginBottom: 8 }}>
        {cup ? 'Who goes through?' : 'Result'}
      </div>
      <div role="radiogroup" aria-labelledby="tie-result-label" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 22 }}>
        {outcomes.map(o => {
          const on = pick === o.id;
          const underdog = o.points != null && o.points > 10;
          return (
            <button key={o.id} type="button" role="radio" aria-checked={on} onClick={() => choose(o.id)} className={on ? 'chip-pop' : undefined} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, textAlign: 'left',
              padding: '12px 16px', minHeight: 58, borderRadius: 14, cursor: 'pointer',
              background: on ? 'var(--accent-glow)' : 'var(--card)',
              border: `2px solid ${on ? 'var(--accent)' : 'var(--border)'}`, color: 'var(--text)',
            }}>
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>{o.label}</span>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--text-dim)', marginTop: 2 }}>
                  {o.side}{o.chance != null ? ` · ${Math.round(o.chance * 100)}% chance` : o.id === DRAW ? ' · about 1 tie in 7' : ''}
                </span>
              </span>
              {o.points != null && (
                <span style={{ fontFamily: 'var(--mono)', fontSize: 16, fontWeight: 700, color: underdog ? 'var(--orange)' : 'var(--accent)', flexShrink: 0 }}>
                  +{o.points}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {!cup && pick && pick !== DRAW && (
        <>
          <div id="tie-score-label" style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, marginBottom: 8 }}>
            Rubbers to {pick}
          </div>
          <div role="radiogroup" aria-labelledby="tie-score-label" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 22 }}>
            {WINS.map(([w, l]) => {
              const value = pick === home ? `${w}-${l}` : `${l}-${w}`;
              const on = score === value;
              return (
                <button key={value} type="button" role="radio" aria-checked={on} aria-label={`${pick} ${w}–${l}`} onClick={() => { tap(); setScore(value); }}
                  className={on ? 'chip-pop' : undefined} style={{
                  minHeight: 52, borderRadius: 12, cursor: 'pointer', fontFamily: 'var(--mono)', fontSize: 20, fontWeight: 700,
                  background: on ? 'var(--accent-glow)' : 'var(--card)', color: on ? 'var(--accent)' : 'var(--text)',
                  border: `2px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
                }}>
                  {w}–{l}
                </button>
              );
            })}
          </div>
        </>
      )}

      <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 14px', fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.6, marginBottom: 20 }}>
        {cup ? (
          <>Back the team that goes through: <strong style={{ color: 'var(--text)' }}>+{resultPoints}</strong>. Underdogs pay more.</>
        ) : (
          <>
            Right result <strong style={{ color: 'var(--text)' }}>+{resultPoints}</strong>
            {' · '}exact score <strong style={{ color: 'var(--text)' }}>+{SCORE_POINTS}</strong>
            {' · '}both <strong style={{ color: 'var(--text)' }}>+{BOTH_BONUS}</strong> bonus
          </>
        )}
        {odds && odds.basis === 'none' && <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>No results between these teams yet, so they start even.</div>}
      </div>

      <FormGuide matchId={match.id} />

      <div style={{
        position: 'sticky', bottom: 0, zIndex: 5, margin: '0 -20px', padding: '10px 20px calc(10px + var(--safe-bottom))',
        background: 'linear-gradient(to top, var(--bg) 75%, rgba(8,11,16,0))',
      }}>
        {pick && (
          <div aria-live="polite" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10, marginBottom: 8, fontSize: 13 }}>
            <span style={{ color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {pick === DRAW ? 'A draw' : cup ? `${pick} through` : `${pick} to win`}{!cup && score ? ` · ${scoreWords(score)}` : ''}
            </span>
            <span style={{ fontFamily: 'var(--mono)', fontWeight: 700, color: 'var(--accent)', flexShrink: 0 }}>{cup ? '' : 'up to '}+{resultPoints + (!cup && score ? SCORE_POINTS + BOTH_BONUS : 0)}</span>
          </div>
        )}
        <div style={{ display: 'flex', gap: 8 }}>
          {showRun && (
            <button type="button" onClick={() => { tap(); run.advance({ skip: true }); }} style={{
              minHeight: 52, padding: '0 16px', borderRadius: 14, border: '1px solid var(--border)', background: 'var(--card)',
              color: 'var(--text-muted)', fontSize: 14, fontWeight: 600, cursor: 'pointer',
            }}>Skip</button>
          )}
          <button type="button" onClick={save} disabled={!canSave} style={{
            flex: 1, minHeight: 52, borderRadius: 14, border: 'none', cursor: canSave ? 'pointer' : 'default',
            background: canSave ? 'linear-gradient(135deg, var(--accent), var(--accent-dim))' : 'var(--border)',
            color: canSave ? 'var(--bg)' : 'var(--text-dim)', fontSize: 16, fontWeight: 700, opacity: saving ? 0.7 : 1,
          }}>
            {saving ? 'Saving…' : !pick ? (cup ? 'Pick a team' : 'Pick a result') : !cup && !score ? 'Pick the rubber score' : isEdit ? 'Update pick' : run && run.remaining > 0 ? 'Lock it in · next →' : 'Lock it in 🎾'}
          </button>
        </div>
      </div>
    </div>
  );
}
