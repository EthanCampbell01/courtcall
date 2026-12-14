import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, peek } from '../utils/api';
import Skeleton from '../components/Skeleton';
import { plural } from '../utils/plural';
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
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginBottom: 14 }}>
        {[
          [p.totals.points, 'Points', 'var(--accent)'],
          [p.totals.picks ? `${pct}%` : '–', 'Right', 'var(--blue)'],
          [p.best_streak || '–', 'Best run', 'var(--orange)'],
          [p.upsets_called ?? 0, 'Upsets', 'var(--gold)'],
        ].map(([v, l, color]) => (
          <div key={l} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 4px', textAlign: 'center' }}>
            <div style={{ fontSize: 19, fontWeight: 700, fontFamily: 'var(--mono)', color }}>{v}</div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{l}</div>
          </div>
        ))}
      </div>

      {p.rivalry?.shared > 0 && (
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 14px', marginBottom: 14 }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>You v {p.display_name} · {plural(p.rivalry.shared, 'match', 'matches')} you both picked</div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 4 }}>
            <span style={{ fontSize: 24, fontWeight: 700, fontFamily: 'var(--mono)' }}>
              <span style={{ color: p.rivalry.you_won >= p.rivalry.they_won ? 'var(--accent)' : 'var(--text)' }}>{p.rivalry.you_won}</span>
              <span style={{ color: 'var(--text-dim)' }}>–</span>
              <span style={{ color: p.rivalry.they_won > p.rivalry.you_won ? 'var(--red)' : 'var(--text)' }}>{p.rivalry.they_won}</span>
            </span>
            <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              {p.rivalry.you_won > p.rivalry.they_won ? 'you have the edge' : p.rivalry.they_won > p.rivalry.you_won ? `${p.display_name} has the edge` : 'dead level'}
              {p.rivalry.level > 0 ? ` · ${p.rivalry.level} level` : ''}
            </span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 6 }}>
            {p.rivalry.you_points} pts to {p.rivalry.their_points} · same pick {p.rivalry.agree}% of the time
          </div>
        </div>
      )}

      {p.form?.length > 0 && (
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 14px', marginBottom: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Form</span>
            {/* Oldest to newest, so the latest is on the right like a form guide */}
            <span role="img" aria-label={`Last ${p.form.length} picks, latest last: ${[...p.form].reverse().map(r => (r ? 'right' : 'wrong')).join(', ')}`} style={{ display: 'flex', gap: 4 }}>
              {[...p.form].reverse().map((r, i) => (
                <span key={i} aria-hidden="true" style={{
                  width: 18, height: 18, borderRadius: 5, fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: r ? 'var(--accent-glow)' : 'var(--red-glow)', color: r ? 'var(--accent)' : 'var(--red)',
                }}>{r ? '✓' : '✗'}</span>
              ))}
            </span>
          </div>
          {p.underdog_share != null && (
            <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 8 }}>
              {p.underdog_share >= 40 ? '🐶 Underdog hunter: ' : p.underdog_share <= 15 ? '🛡️ Backs the favourites: ' : '⚖️ Picks on merit: '}
              backs the outsider in {p.underdog_share}% of picks
            </div>
          )}
        </div>
      )}

      {!!(p.badges?.length > 0 || p.is_me) && <>
          <h3 style={sectionTitle}>Badges</h3>
          <ul style={{ listStyle: 'none', margin: '0 0 22px', padding: 0, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {(p.is_me ? p.badges_all : p.badges).map(b => {
              const has = p.badges.some(x => x.id === b.id);
              return (
                <li key={b.id} title={has ? b.label : `Not yet: ${b.label}`} style={{
                  display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderRadius: 999,
                  background: has ? 'var(--card)' : 'transparent', border: `1px ${has ? 'solid' : 'dashed'} var(--border)`,
                  fontSize: 12, color: has ? 'var(--text)' : 'var(--text-muted)',
                }}>
                  <span aria-hidden="true" style={{ filter: has ? 'none' : 'grayscale(1)', opacity: has ? 1 : 0.5 }}>{b.icon}</span>
                  {b.label}
                  {!has && <span className="sr-only"> (not earned yet)</span>}
                </li>
              );
            })}
          </ul>
        </>}
      {/* With only a few results, best calls would just repeat them */}
      {p.best.length > 0 && p.recent.length > 3 && (<>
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
