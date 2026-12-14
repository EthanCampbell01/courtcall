import PropTypes from 'prop-types';

/** How everyone picked a match once it's locked: a thin split bar and one line of text. */
export default function CrowdBar({ crowd, match }) {
  const { p1, p2, draw = 0, total, called } = crowd;
  const pct = (n) => Math.round((n / total) * 100);
  const lead = p1 >= p2 ? { name: match.player1_name, n: p1 } : { name: match.player2_name, n: p2 };
  const text = called != null
    ? `${called} of ${total} called it${called === 0 ? ' 😱' : ''}`
    : `${pct(lead.n)}% backed ${lead.name}`;
  return (
    <div style={{ marginTop: 8 }} aria-label={`Everyone's picks: ${p1} for ${match.player1_name}, ${p2} for ${match.player2_name}${draw ? `, ${draw} for a draw` : ''}. ${text}.`}>
      <div aria-hidden="true" style={{ display: 'flex', height: 4, borderRadius: 2, overflow: 'hidden', background: 'var(--border)', maxWidth: 220 }}>
        <span style={{ width: `${pct(p1)}%`, background: 'var(--accent)' }} />
        {draw > 0 && <span style={{ width: `${pct(draw)}%`, background: 'var(--text-dim)' }} />}
        <span style={{ width: `${pct(p2)}%`, background: 'var(--blue)' }} />
      </div>
      <div aria-hidden="true" style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{text}</div>
    </div>
  );
}

CrowdBar.propTypes = {
  crowd: PropTypes.shape({ p1: PropTypes.number, p2: PropTypes.number, draw: PropTypes.number, total: PropTypes.number, called: PropTypes.number }).isRequired,
  match: PropTypes.shape({ player1_name: PropTypes.string, player2_name: PropTypes.string }).isRequired,
};
