import { useEffect, useState } from 'react';
import { api } from '../utils/api';

// Both players' record and last five results, plus head-to-head, from every
// tournament CourtCall has imported. Tap a player to see the matches behind it.
export default function FormGuide({ matchId, player1, player2 }) {
  const [form, setForm] = useState(null);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    let live = true;
    api.getMatchForm(matchId).then(f => { if (live) setForm(f); }).catch(() => {});
    return () => { live = false; };
  }, [matchId]);

  if (!form) return null;
  const nothing = form.player1.played === 0 && form.player2.played === 0 && form.h2h.length === 0;
  if (nothing) return (
    <div style={box}>
      <div style={heading}>Form guide</div>
      <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>No previous results for these players yet.</div>
    </div>
  );

  const h2hLine = () => {
    if (!form.h2h.length) return 'First meeting';
    // Players go by surname; BUCS teams ("Dundee Men's 1") by their full name.
    const short = (n) => (/\b(Men|Women)'s\b/.test(n || '') ? n : surname(n));
    const n1 = form.player1.name || player1, n2 = form.player2.name || player2;
    const w1 = form.h2h.filter(h => h.winner === n1).length;
    const w2 = form.h2h.filter(h => h.winner === n2).length;
    const draws = form.h2h.length - w1 - w2; // team ties can be drawn
    const lead = w1 === w2 ? `level ${w1}-${w2}` : w1 > w2 ? `${short(n1)} leads ${w1}-${w2}` : `${short(n2)} leads ${w2}-${w1}`;
    return `Met ${form.h2h.length} ${form.h2h.length === 1 ? 'time' : 'times'}: ${lead}${draws ? `, ${draws} drawn` : ''}`;
  };

  return (
    <div style={box}>
      <div style={heading}>Form guide</div>
      {[form.player1, form.player2].map((p, i) => (
        <div key={i}>
          <button type="button" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}
            style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', background: 'none', border: 'none', padding: '4px 0', minHeight: 44, cursor: p.played ? 'pointer' : 'default', color: 'var(--text)' }}>
            <span style={{ flex: 1, textAlign: 'left', fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
            <span style={{ fontSize: 12, color: 'var(--text-muted)', fontFamily: 'var(--mono)' }}>{p.played ? `${p.won}-${p.lost}${p.drawn ? `-${p.drawn}` : ''}` : 'no results'}</span>
            <span style={{ display: 'flex', gap: 3 }} aria-label={`Last results: ${p.recent.map(r => ({ W: 'won', D: 'drew', L: 'lost' })[r.result]).join(', ') || 'none'}`}>
              {p.recent.map((r, j) => (
                <span key={j} style={{
                  width: 18, height: 18, borderRadius: 5, fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: r.result === 'W' ? 'var(--accent-glow)' : r.result === 'D' ? 'var(--orange-glow)' : 'rgba(255,71,87,0.12)',
                  color: r.result === 'W' ? 'var(--accent)' : r.result === 'D' ? 'var(--orange)' : 'var(--red)',
                }}>{r.result}</span>
              ))}
            </span>
            {p.recent.length > 0 && (
              <span aria-hidden="true" style={{ fontSize: 11, color: 'var(--text-dim)', width: 10, transition: 'transform 0.2s', transform: open === i ? 'rotate(180deg)' : 'none' }}>▾</span>
            )}
          </button>
          {open === i && p.recent.length > 0 && (
            <ul style={{ listStyle: 'none', margin: '2px 0 8px', padding: 0 }}>
              {p.recent.map((r, j) => (
                <li key={j} style={{ fontSize: 12, color: 'var(--text-muted)', padding: '3px 0', display: 'flex', gap: 6 }}>
                  <span style={{ color: r.result === 'W' ? 'var(--accent)' : r.result === 'D' ? 'var(--orange)' : 'var(--red)', fontWeight: 700, width: 12 }}>{r.result}</span>
                  <span style={{ flex: 1 }}>v {r.opponent} · {r.tournament}, {r.round}</span>
                  <span style={{ fontFamily: 'var(--mono)' }}>{r.walkover ? 'W/O' : r.score}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 6, paddingTop: 8, borderTop: '1px solid var(--border)' }}>{h2hLine()}</div>
    </div>
  );
}

const surname = (n) => String(n).replace(/\s*\[\d+\]/g, '').split(' / ')[0].trim().split(' ').pop();
const box = { background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: '12px 14px', marginBottom: 24 };
const heading = { fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 6 };
