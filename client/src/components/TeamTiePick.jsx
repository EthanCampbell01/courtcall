import { useState, useCallback } from 'react';
import PropTypes from 'prop-types';
import { api } from '../utils/api';
import { useGoBack } from '../utils/nav';
import { useSheet } from '../hooks/useSheet';
import BackButton from './BackButton';
import FormGuide from './FormGuide';

TeamTiePick.propTypes = {
  match: PropTypes.object.isRequired,
  tournamentId: PropTypes.string.isRequired,
  odds: PropTypes.object,
  initialPick: PropTypes.string,
  initialScore: PropTypes.string,
  isEdit: PropTypes.bool,
  showToast: PropTypes.func.isRequired,
};

const DRAW = 'Draw';
const SCORE_POINTS = 15;
const BOTH_BONUS = 10;
// Rubbers won by the side you pick, best first. Stored home team first.
const WINS = [[6, 0], [5, 1], [4, 2]];

/**
 * A BUCS team tie: six rubbers between two university teams. Pick the home
 * team, the away team or a draw, then the rubber score.
 */
export default function TeamTiePick({ match, tournamentId, odds, initialPick, initialScore, isEdit, showToast }) {
  const goBack = useGoBack();
  const home = match.player1_name, away = match.player2_name;
  const [pick, setPick] = useState(initialPick || null); // home name, away name or 'Draw'
  const [score, setScore] = useState(initialScore || null); // "4-2", home first
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const closeConfirm = useCallback(() => setConfirm(false), []);
  useSheet(confirm, closeConfirm);

  const choose = (p) => {
    setPick(p);
    if (p === DRAW) setScore('3-3');
    else if (score) {
      // Keep a score that still fits; otherwise ask again.
      const [h, a] = score.split('-').map(Number);
      if ((p === home) !== (h > a) || h === a) setScore(null);
    }
  };

  const outcomes = [
    { id: home, label: home, side: 'Home', points: odds?.player1?.points, chance: odds?.player1?.chance },
    { id: DRAW, label: 'Draw', side: '3–3', points: odds?.draw?.points ?? 25 },
    { id: away, label: away, side: 'Away', points: odds?.player2?.points, chance: odds?.player2?.chance },
  ];
  const picked = outcomes.find(o => o.id === pick);
  const resultPoints = picked?.points ?? 10;
  const canSave = !!pick && !!score && !saving;

  const save = async () => {
    setSaving(true);
    try {
      await api.submitPrediction({ match_id: match.id, predicted_winner: pick, predicted_sets: null, predicted_score: score });
      showToast(isEdit ? 'Pick updated 🎾' : 'Pick locked in 🎾');
      setConfirm(false);
      goBack(`/tournament/${tournamentId}`);
    } catch (e) {
      setConfirm(false);
      showToast(e.message || "Couldn't save your pick");
    }
    setSaving(false);
  };

  const pickWord = pick === DRAW ? 'a draw' : pick;
  const scoreWords = (s) => {
    const [h, a] = s.split('-').map(Number);
    return h === a ? '3–3' : h > a ? `${home} ${h}–${a}` : `${away} ${a}–${h}`;
  };

  return (
    <div>
      <BackButton to={`/tournament/${tournamentId}`} label="Back to draw" />
      <div style={{ fontSize: 12, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>
        Team tie · 6 rubbers
      </div>
      <h2 style={{ fontSize: 20, fontWeight: 700, margin: '4px 0 18px', lineHeight: 1.25 }}>
        {home} <span style={{ color: 'var(--text-dim)', fontWeight: 500 }}>v</span> {away}
      </h2>

      <div id="tie-result-label" style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, marginBottom: 8 }}>
        Result
      </div>
      <div role="radiogroup" aria-labelledby="tie-result-label" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 22 }}>
        {outcomes.map(o => {
          const on = pick === o.id;
          const underdog = o.points != null && o.points > 10;
          return (
            <button key={o.id} type="button" role="radio" aria-checked={on} onClick={() => choose(o.id)} style={{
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

      {pick && pick !== DRAW && (
        <>
          <div id="tie-score-label" style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, marginBottom: 8 }}>
            Rubbers to {pick}
          </div>
          <div role="radiogroup" aria-labelledby="tie-score-label" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 22 }}>
            {WINS.map(([w, l]) => {
              const value = pick === home ? `${w}-${l}` : `${l}-${w}`;
              const on = score === value;
              return (
                <button key={value} type="button" role="radio" aria-checked={on} aria-label={`${pick} ${w}–${l}`} onClick={() => setScore(value)} style={{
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
        Right result <strong style={{ color: 'var(--text)' }}>+{resultPoints}</strong>
        {' · '}exact score <strong style={{ color: 'var(--text)' }}>+{SCORE_POINTS}</strong>
        {' · '}both <strong style={{ color: 'var(--text)' }}>+{BOTH_BONUS}</strong> bonus
        {odds && odds.basis === 'none' && <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 4 }}>No results between these teams yet, so they start even.</div>}
      </div>

      <FormGuide matchId={match.id} />

      <div style={{
        position: 'sticky', bottom: 0, zIndex: 5, margin: '0 -20px', padding: '12px 20px calc(12px + var(--safe-bottom))',
        background: 'linear-gradient(to top, var(--bg) 70%, rgba(8,11,16,0))',
      }}>
        <button type="button" onClick={() => setConfirm(true)} disabled={!canSave} style={{
          width: '100%', padding: 16, borderRadius: 14, border: 'none', cursor: canSave ? 'pointer' : 'default',
          background: canSave ? 'linear-gradient(135deg, var(--accent), var(--accent-dim))' : 'var(--border)',
          color: canSave ? 'var(--bg)' : 'var(--text-dim)', fontSize: 15, fontWeight: 700,
        }}>
          {!pick ? 'Pick a result' : !score ? 'Pick the rubber score' : isEdit ? 'Update pick 🎾' : 'Lock It In 🎾'}
        </button>
      </div>

      {confirm && (
        <div onClick={closeConfirm} role="dialog" aria-modal="true" aria-label="Confirm your pick" style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)',
          display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 1000,
        }}>
          <div onClick={e => e.stopPropagation()} className="fade-in" style={{
            background: 'var(--bg-raised)', borderRadius: '20px 20px 0 0', width: '100%', maxWidth: 480,
            padding: '22px 24px calc(22px + var(--safe-bottom))', border: '1px solid var(--border)',
          }}>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Your call</div>
            <div style={{ fontSize: 20, fontWeight: 700, margin: '4px 0 2px' }}>{pick === DRAW ? 'A draw' : `${pick} to win`}</div>
            <div style={{ fontSize: 15, fontFamily: 'var(--mono)', color: 'var(--accent)' }}>{score && scoreWords(score)}</div>
            <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
              <button type="button" onClick={closeConfirm} style={{ flex: 1, minHeight: 48, borderRadius: 12, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', fontSize: 14, cursor: 'pointer' }}>
                Change
              </button>
              <button type="button" onClick={save} disabled={saving} style={{ flex: 2, minHeight: 48, borderRadius: 12, border: 'none', background: 'linear-gradient(135deg, var(--accent), var(--accent-dim))', color: 'var(--bg)', fontSize: 15, fontWeight: 700, cursor: 'pointer' }}>
                {saving ? 'Saving…' : `Confirm ${pickWord === 'a draw' ? 'draw' : 'pick'}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
