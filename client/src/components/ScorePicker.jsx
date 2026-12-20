import { useState, useEffect, useRef } from 'react';
import PropTypes from 'prop-types';

ScorePicker.propTypes = {
  format: PropTypes.string,
  winner: PropTypes.string.isRequired,
  winnerIsPlayer1: PropTypes.bool.isRequired,
  sets: PropTypes.number.isRequired,
  onSets: PropTypes.func.isRequired,
  score: PropTypes.string, // player 1 first, as saved: "6-3 4-6 10-8"
  onScore: PropTypes.func.isRequired,
  target: PropTypes.number, // one-set events: games to win (usually 10)
};

// Set scores from the winner's side of the net.
const WON = [[6, 0], [6, 1], [6, 2], [6, 3], [6, 4], [7, 5], [7, 6]];
const LOST = WON.map(([w, l]) => [l, w]);
const TIEBREAK = [[10, 0], [10, 1], [10, 2], [10, 3], [10, 4], [10, 5], [10, 6], [10, 7], [10, 8], [11, 9], [12, 10]];

export const tap = () => { try { navigator.vibrate?.(8); } catch { /* not supported (iPhone) */ } };

// "6-3 4-6" (player 1 first) -> [[6,3],[4,6]] from the winner's side
function fromSaved(score, winnerIsPlayer1) {
  if (!score) return [];
  return score.trim().split(/\s+/).map(s => {
    const m = s.replace(/\(\d+\)/g, '').match(/^(\d+)-(\d+)$/);
    if (!m) return null;
    const a = Number(m[1]), b = Number(m[2]);
    return winnerIsPlayer1 ? [a, b] : [b, a];
  }).filter(Boolean);
}

const toSaved = (rows, winnerIsPlayer1) => rows.map(([w, l]) => (winnerIsPlayer1 ? `${w}-${l}` : `${l}-${w}`)).join(' ');
const same = (a, b) => !!(a && b && a[0] === b[0] && a[1] === b[1]);

/**
 * Tap-to-pick scores. Best of three: straight sets or three sets, then a chip
 * per set (which set was dropped, and a full third set or a match tiebreak).
 * One-set events: one row of chips for the event's usual target.
 * The score is optional: it's only reported once every set is chosen.
 */
export default function ScorePicker({ format, winner, winnerIsPlayer1, sets, onSets, score, onScore, target = 10 }) {
  const oneSet = format === 'one_set';
  const initial = fromSaved(score, winnerIsPlayer1);
  const [rows, setRows] = useState(() => [initial[0] || null, initial[1] || null, initial[2] || null]);
  const [dropped, setDropped] = useState(() => (initial[0] && initial[0][0] < initial[0][1] ? 0 : 1));
  const [decider, setDecider] = useState(() => (initial[2] && Math.max(...initial[2]) >= 10 ? 'tiebreak' : 'set'));
  const lastWinner = useRef(winner);

  // Switching winner flips every chosen set to the other side.
  useEffect(() => {
    if (lastWinner.current === winner) return;
    lastWinner.current = winner;
    const flipped = rows.map(r => (r ? [r[1], r[0]] : r));
    setRows(flipped);
    report(flipped, sets, dropped);
  }, [winner]); // eslint-disable-line react-hooks/exhaustive-deps

  function report(next, setCount, drop) {
    const needed = oneSet ? 1 : setCount;
    const chosen = next.slice(0, needed);
    if (chosen.some(r => !r)) { onScore(null); return; }
    // Three sets: the dropped set must be the loss, the others wins.
    if (!oneSet && setCount === 3) {
      const okay = chosen.every((r, i) => (i === drop ? r[0] < r[1] : r[0] > r[1]));
      if (!okay) { onScore(null); return; }
    }
    onScore(toSaved(chosen, winnerIsPlayer1));
  }

  const choose = (i, value) => {
    tap();
    const next = rows.slice();
    next[i] = same(next[i], value) ? null : value; // tap again to clear
    setRows(next);
    report(next, sets, dropped);
  };

  const pickShape = (n) => {
    tap();
    onSets(n);
    // Straight sets: any lost set becomes empty again.
    const next = n === 2 ? rows.map((r, i) => (r && r[0] > r[1] && i < 2 ? r : null)) : rows.slice();
    if (n === 3) next[dropped] = next[dropped] && next[dropped][0] < next[dropped][1] ? next[dropped] : null;
    setRows(next);
    report(next, n, dropped);
  };

  const pickDropped = (d) => {
    tap();
    setDropped(d);
    const next = rows.slice();
    next[d] = null; next[1 - d] = next[1 - d] && next[1 - d][0] > next[1 - d][1] ? next[1 - d] : null;
    setRows(next);
    report(next, sets, d);
  };

  const pickDecider = (kind) => {
    tap();
    setDecider(kind);
    const next = rows.slice(); next[2] = null;
    setRows(next);
    report(next, sets, dropped);
  };

  const clear = () => { tap(); const next = [null, null, null]; setRows(next); onScore(null); };

  const winnerShort = winner.split(' / ')[0].split(' ').pop();
  const anyChosen = rows.some(Boolean);

  if (oneSet) {
    const options = target === 6 ? WON : Array.from({ length: target }, (_, k) => [target, k]);
    return (
      <div>
        <Row label={`${winnerShort} wins it`} options={options} value={rows[0]} onPick={v => choose(0, v)} columns={5} />
        {!!anyChosen && <ClearLink onClick={clear} />}
      </div>
    );
  }

  return (
    <div>
      <Segmented
        label="How many sets?"
        options={[{ id: 2, label: 'Straight sets' }, { id: 3, label: 'Three sets' }]}
        value={sets} onChange={pickShape}
      />
      {sets === 3 && (
        <Segmented
          label={`Which set does ${winnerShort} drop?`}
          options={[{ id: 0, label: 'Set 1' }, { id: 1, label: 'Set 2' }]}
          value={dropped} onChange={pickDropped}
        />
      )}
      {[0, 1].map(i => (
        <Row key={i} label={`Set ${i + 1}`} lost={sets === 3 && dropped === i}
          options={sets === 3 && dropped === i ? LOST : WON} value={rows[i]} onPick={v => choose(i, v)} />
      ))}
      {sets === 3 && (
        <>
          <Segmented
            label="Deciding set"
            options={[{ id: 'set', label: 'Full set' }, { id: 'tiebreak', label: 'Match tiebreak' }]}
            value={decider} onChange={pickDecider} small
          />
          <Row label="Set 3" options={decider === 'tiebreak' ? TIEBREAK : WON} value={rows[2]} onPick={v => choose(2, v)} columns={decider === 'tiebreak' ? 4 : 4} />
        </>
      )}
      {!!anyChosen && <ClearLink onClick={clear} />}
    </div>
  );
}

Row.propTypes = {
  label: PropTypes.string.isRequired, options: PropTypes.array.isRequired, value: PropTypes.array,
  onPick: PropTypes.func.isRequired, lost: PropTypes.bool, columns: PropTypes.number,
};

function Row({ label, options, value, onPick, lost, columns = 4 }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600, marginBottom: 6, display: 'flex', gap: 6, alignItems: 'baseline' }}>
        {label}{!!lost && <span style={{ color: 'var(--orange)', fontWeight: 500 }}>· dropped</span>}
      </div>
      <div role="radiogroup" aria-label={label} style={{ display: 'grid', gridTemplateColumns: `repeat(${columns}, 1fr)`, gap: 6 }}>
        {options.map(o => {
          const on = same(value, o);
          return (
            <button key={o.join('-')} type="button" role="radio" aria-checked={on} onClick={() => onPick(o)}
              className={on ? 'chip-pop' : undefined}
              style={{
                minHeight: 44, borderRadius: 'var(--radius-md)', cursor: 'pointer', fontFamily: 'var(--mono)', fontSize: 16, fontWeight: 700,
                background: on ? (lost ? 'var(--orange-glow)' : 'var(--accent-glow)') : 'var(--card)',
                color: on ? (lost ? 'var(--orange)' : 'var(--accent)') : 'var(--text)',
                border: `2px solid ${on ? (lost ? 'var(--orange)' : 'var(--accent)') : 'var(--border)'}`,
                transition: 'background 0.15s, border-color 0.15s, color 0.15s',
              }}>
              {o[0]}–{o[1]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

Segmented.propTypes = {
  label: PropTypes.string.isRequired, options: PropTypes.array.isRequired, value: PropTypes.any,
  onChange: PropTypes.func.isRequired, small: PropTypes.bool,
};

function Segmented({ label, options, value, onChange, small }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600, marginBottom: 6 }}>{label}</div>
      <div role="radiogroup" aria-label={label} style={{ display: 'flex', gap: 6, background: 'var(--bg-raised)', padding: 4, borderRadius: 'var(--radius-lg)', border: '1px solid var(--border)' }}>
        {options.map(o => {
          const on = value === o.id;
          return (
            <button key={o.id} type="button" role="radio" aria-checked={on} onClick={() => onChange(o.id)} style={{
              flex: 1, minHeight: small ? 38 : 42, borderRadius: 'var(--radius-md)', border: 'none', cursor: 'pointer',
              background: on ? 'var(--card)' : 'transparent', color: on ? 'var(--text)' : 'var(--text-muted)',
              boxShadow: on ? '0 1px 6px rgba(0,0,0,0.35)' : 'none', fontSize: 14, fontWeight: on ? 700 : 500,
              transition: 'background 0.15s, color 0.15s',
            }}>{o.label}</button>
          );
        })}
      </div>
    </div>
  );
}

ClearLink.propTypes = { onClick: PropTypes.func.isRequired };
function ClearLink({ onClick }) {
  return (
    <button type="button" onClick={onClick} style={{ background: 'none', border: 'none', color: 'var(--text-dim)', fontSize: 13, cursor: 'pointer', minHeight: 44, padding: 0 }}>
      Clear score
    </button>
  );
}
