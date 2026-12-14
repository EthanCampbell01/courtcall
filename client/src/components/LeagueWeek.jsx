import PropTypes from 'prop-types';
import { useEffect, useState } from 'react';
import { api, peek } from '../utils/api';

const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || 'th'}`;

function Row({ icon, label, children, points }) {
  return (
    <li style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderTop: '1px solid var(--border)' }}>
      <span aria-hidden="true" style={{ fontSize: 22, width: 28, textAlign: 'center', flexShrink: 0 }}>{icon}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 600 }}>{label}</div>
        <div style={{ fontSize: 14, marginTop: 1, lineHeight: 1.4, overflowWrap: 'anywhere' }}>{children}</div>
      </div>
      {points != null && <span style={{ fontFamily: 'var(--mono)', fontWeight: 700, color: 'var(--gold)', fontSize: 16, flexShrink: 0 }}>+{points}</span>}
    </li>
  );
}
Row.propTypes = { icon: PropTypes.string.isRequired, label: PropTypes.string.isRequired, children: PropTypes.node, points: PropTypes.number };

/** The league's last seven days: player of the week, call of the week, biggest climber. Hidden in a quiet week. */
export default function LeagueWeek({ week }) {
  if (!week || !week.results) return null;
  const name = (p) => <strong>{p.avatar ? `${p.avatar} ` : ''}{p.display_name}</strong>;

  return (
    <section aria-labelledby="week-h" className="rise-in" style={{
      background: 'linear-gradient(160deg, rgba(255,215,0,0.07), var(--card) 55%)', border: '1px solid var(--border)',
      borderRadius: 16, padding: '14px 16px 4px', marginBottom: 16,
    }}>
      <h3 id="week-h" style={{ fontSize: 15, fontWeight: 700, margin: 0 }}>This week</h3>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', margin: '2px 0 8px' }}>
        {week.results === 1 ? '1 result' : `${week.results} results`} in the last seven days
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {!!week.player && (
          <Row icon="🏅" label={week.player.level_with ? 'Top scorers this week' : 'Player of the week'} points={week.player.points}>
            {name(week.player)}{week.player.level_with ? ` and ${week.player.level_with === 1 ? '1 other' : `${week.player.level_with} others`}` : ''}
          </Row>
        )}
        {!!week.call && (
          <Row icon="🎯" label={week.call.underdog ? 'Call of the week · underdog' : 'Call of the week'} points={week.call.points}>
            {name(week.call)} backed {week.call.backed} over {week.call.against}
          </Row>
        )}
        {!!week.climber && (
          <Row icon="📈" label="Biggest climber">
            {name(week.climber)} up from {ordinal(week.climber.from)} to {ordinal(week.climber.to)}
          </Row>
        )}
      </ul>
    </section>
  );
}
LeagueWeek.propTypes = { week: PropTypes.object };

/** The league's week, loaded once for the card and the table's arrows. */
export function useLeagueWeek(leagueId) {
  const [week, setWeek] = useState(() => peek(`/leagues/${leagueId}/week`) || null);
  useEffect(() => { api.leagueWeek(leagueId).then(setWeek).catch(() => {}); }, [leagueId]);
  return week;
}
