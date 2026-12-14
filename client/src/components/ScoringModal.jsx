const SCORING = [
  { label: 'Right winner', pts: '5–30', icon: '🎯', color: 'var(--accent)', desc: 'The less likely they were to win, the more you get. Locked in when you save.' },
  { label: 'Right number of sets', pts: 5, icon: '📊', color: 'var(--blue)', desc: 'Straight sets or three' },
  { label: 'Exact score', pts: 15, icon: '🔢', color: 'var(--purple)', desc: 'With the right winner' },
  { label: 'All three', pts: 10, icon: '⭐', color: 'var(--gold)', desc: 'Winner, sets and score: a bonus on top' },
];

// What backing each player is worth, by their chance of winning.
const EXAMPLES = [['Big favourite', '75%', 7], ['Even match', '50%', 10], ['Outsider', '25%', 20], ['Long shot', '15%', 30]];

import PropTypes from 'prop-types';

ScoringModal.propTypes = {
  onClose: PropTypes.func.isRequired,
};

export default function ScoringModal({ onClose }) {
  return (
    <div onClick={onClose} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(12px)',
      WebkitBackdropFilter: 'blur(12px)',
      zIndex: 50, display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
    }}>
      <div onClick={(e) => e.stopPropagation()} className="slide-up" style={{
        width: '100%', maxWidth: 480, background: 'var(--card)', borderRadius: '24px 24px 0 0',
        padding: '20px 24px calc(24px + var(--safe-bottom))', maxHeight: 'calc(100dvh - var(--safe-top) - 24px)', overflowY: 'auto',
        boxShadow: '0 -8px 40px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.04)',
      }}>
        <div style={{ width: 36, height: 4, borderRadius: 2, background: 'var(--border-light)', margin: '0 auto 20px' }} />

        <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 4, textAlign: 'center' }}>
          How scoring works
        </h2>
        <p style={{ fontSize: 12, color: 'var(--text-dim)', textAlign: 'center', marginBottom: 20 }}>
          Pick before the match starts. Points land when the result comes in.
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {SCORING.map((s, i) => (
            <div key={s.label} className="fade-in" style={{
              display: 'flex', alignItems: 'center', gap: 14,
              padding: '14px 16px', borderRadius: 14,
              background: 'var(--bg)', border: '1px solid var(--border)',
              animationDelay: `${i * 0.05}s`,
            }}>
              <div style={{
                width: 44, height: 44, borderRadius: 12,
                background: 'var(--card)', border: '1px solid var(--border)',
                display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22,
                flexShrink: 0,
              }}>
                {s.icon}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{s.label}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2, lineHeight: 1.4 }}>{s.desc}</div>
              </div>
              <div style={{
                fontFamily: 'var(--mono)', fontSize: 16, fontWeight: 700, color: s.color,
                background: 'var(--card)', padding: '6px 10px', borderRadius: 8,
                border: '1px solid var(--border)', flexShrink: 0,
              }}>
                +{s.pts}
              </div>
            </div>
          ))}
        </div>

        <h3 style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600, margin: '18px 0 8px' }}>
          Backing the underdog
        </h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
          {EXAMPLES.map(([label, chance, pts]) => (
            <div key={label} style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 12, padding: '10px 4px', textAlign: 'center' }}>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 17, fontWeight: 700, color: pts >= 20 ? 'var(--orange)' : 'var(--accent)' }}>+{pts}</div>
              <div style={{ fontSize: 11, color: 'var(--text)', marginTop: 2 }}>{label}</div>
              <div style={{ fontSize: 10, color: 'var(--text-dim)' }}>{chance} chance</div>
            </div>
          ))}
        </div>
        <p style={{ fontSize: 11, color: 'var(--text-dim)', lineHeight: 1.5, margin: '8px 0 0' }}>
          Chances come from CourtCall ratings: every past result, weighted by who was beaten and by how much, plus seeding.
        </p>

        <div style={{
          marginTop: 16, padding: '16px 20px', borderRadius: 14, textAlign: 'center',
          background: 'var(--accent-glow)', border: '1px solid rgba(0,232,123,0.15)',
        }}>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: 4 }}>
            Maximum per match
          </div>
          <span style={{ fontSize: 36, fontWeight: 700, fontFamily: 'var(--mono)', color: 'var(--accent)' }}>60</span>
          <span style={{ fontSize: 14, color: 'var(--text-dim)', marginLeft: 4 }}>pts</span>
        </div>

        <p style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.55, marginTop: 14 }}>
          <strong style={{ color: 'var(--text)' }}>BUCS league ties</strong> are six rubbers between two university teams.
          Pick a team or a draw, then the rubber score (like 4–2). A draw pays +25; there are no set points.
        </p>
        <p style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.55, marginTop: 8 }}>
          <strong style={{ color: 'var(--text)' }}>BUCS cup ties</strong> can&apos;t be drawn and stop once a team has won, so you just pick who goes through.
        </p>

        <button onClick={onClose} style={{
          width: '100%', padding: 14, minHeight: 48, borderRadius: 14, border: '1px solid var(--border)',
          background: 'var(--bg)', color: 'var(--text)', fontSize: 14, fontWeight: 600,
          cursor: 'pointer', marginTop: 16, transition: 'all 0.2s',
        }}>
          Got it
        </button>
      </div>
    </div>
  );
}
