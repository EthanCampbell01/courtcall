import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, peek } from '../utils/api';
import Skeleton from '../components/Skeleton';
import BackButton from '../components/BackButton';

const clean = (n) => String(n || '').replace(/\s*\[\d+\]/g, '');

// A player's totals, best calls and recent results. Only picks on finished matches are shown.
export default function Profile() {
  const { username } = useParams();
  const [p, setP] = useState(() => peek(`/users/${username}`) || null);
  const [error, setError] = useState(null);

  useEffect(() => { api.getProfile(username).then(setP).catch(e => setError(e.message)); }, [username]);

  if (error) return <div><BackButton label="Back" /><div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>{error}</div></div>;
  if (!p) return <Skeleton rows={4} label="Loading profile" />;

  const pct = p.totals.picks ? Math.round((p.totals.winners / p.totals.picks) * 100) : 0;
  const Pick = ({ x }) => (
    <Link to={`/tournament/${x.tournament_id}`} style={{ display: 'block', textDecoration: 'none', color: 'var(--text)', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontSize: 13 }}>
          <span style={{ color: x.predicted_winner === x.winner_name ? 'var(--accent)' : 'var(--red)', fontWeight: 600 }}>{clean(x.predicted_winner)}</span>
          {!!x.predicted_score && <span style={{ color: 'var(--text-dim)' }}> {x.predicted_score}</span>}
        </div>
        <span style={{ fontFamily: 'var(--mono)', fontSize: 12, color: x.points_earned ? 'var(--accent)' : 'var(--text-dim)' }}>+{x.points_earned}</span>
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
        {clean(x.player1_name)} v {clean(x.player2_name)} · {x.tournament_name}, {x.round_name} · {x.score}
      </div>
    </Link>
  );

  return (
    <div>
      <BackButton label="Back" />
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 18 }}>
        <span aria-hidden="true" style={{ fontSize: 40 }}>{p.avatar}</span>
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700 }}>{p.display_name}{!!p.is_me && <span style={{ fontSize: 12, color: 'var(--accent)', marginLeft: 6 }}>(you)</span>}</h2>
          <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>@{p.username}</div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 22 }}>
        {[[p.totals.points, 'Points'], [p.totals.picks ? `${pct}%` : '–', 'Winners right'], [p.totals.tournaments, 'Tournaments']].map(([v, l]) => (
          <div key={l} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 8px', textAlign: 'center' }}>
            <div style={{ fontSize: 20, fontWeight: 700, fontFamily: 'var(--mono)', color: 'var(--accent)' }}>{v}</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{l}</div>
          </div>
        ))}
      </div>
      {p.best.length > 0 && (<>
        <h3 style={sectionTitle}>Best calls</h3>
        <div style={list}>{p.best.map(x => <Pick key={x.id} x={x} />)}</div>
      </>)}
      <h3 style={sectionTitle}>Recent results</h3>
      {p.recent.length === 0
        ? <div style={{ fontSize: 13, color: 'var(--text-dim)' }}>No finished matches yet.</div>
        : <div style={list}>{p.recent.map(x => <Pick key={x.id} x={x} />)}</div>}
    </div>
  );
}

const sectionTitle = { fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', fontWeight: 500, margin: '0 0 8px' };
const list = { display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 22 };
