import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, peek } from '../utils/api';
import BackButton from '../components/BackButton';
import Skeleton from '../components/Skeleton';

const thisYear = new Date().getFullYear();

// Season leaderboard for a circuit: every scored pick on every tournament that year.
export default function Standings() {
  const { slug } = useParams();
  const [season, setSeason] = useState(String(thisYear));
  const path = `/circuits/${slug}/standings?season=${season}`;
  const [data, setData] = useState(() => peek(path) || null);
  const [error, setError] = useState(null);

  useEffect(() => {
    setError(null);
    if (!peek(path)) setData(null);
    api.getStandings(slug, season).then(setData).catch(e => setError(e.message));
  }, [slug, season]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <BackButton to="/circuits" label="Circuits" />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <h2 style={{ fontSize: 20, fontWeight: 700 }}>{data?.circuit?.name || 'Standings'}</h2>
        <label htmlFor="season" style={{ position: 'absolute', left: -9999 }}>Season</label>
        <select id="season" value={season} onChange={e => setSeason(e.target.value)} style={{
          padding: '0 10px', minHeight: 40, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--text)', fontSize: 13,
        }}>
          {[thisYear + 1, thisYear, thisYear - 1].map(y => <option key={y} value={y}>{y} season</option>)}
        </select>
      </div>

      {error && <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>{error}</div>}
      {!error && !data && <Skeleton rows={6} label="Loading standings" />}

      {data && data.standings.length === 0 && (
        <div style={{ textAlign: 'center', padding: 50, color: 'var(--text-muted)' }}>
          <div style={{ fontSize: 44, marginBottom: 12 }}>🏆</div>
          <div style={{ fontSize: 15, fontWeight: 600 }}>No results yet this season</div>
          <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 4 }}>The table fills in as matches are played.</div>
        </div>
      )}

      {data && data.standings.length > 0 && (
        <>
          {data.me && (
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 12 }}>
              You're <strong style={{ color: 'var(--accent)' }}>#{data.me.rank}</strong> with {data.me.points} pts
            </div>
          )}
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: '0 6px', fontSize: 13 }}>
            <caption style={{ position: 'absolute', left: -9999 }}>{data.season} season standings</caption>
            <thead>
              <tr style={{ color: 'var(--text-dim)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                <th scope="col" style={{ textAlign: 'left', padding: '0 8px', width: 36, fontWeight: 500 }}>#</th>
                <th scope="col" style={{ textAlign: 'left', fontWeight: 500 }}>Player</th>
                <th scope="col" style={{ textAlign: 'right', fontWeight: 500 }}>Winners</th>
                <th scope="col" style={{ textAlign: 'right', padding: '0 12px', fontWeight: 500 }}>Pts</th>
              </tr>
            </thead>
            <tbody>
              {data.standings.map(r => (
                <tr key={r.username} style={{ background: r.is_me ? 'var(--accent-glow)' : 'var(--card)' }}>
                  <td style={{ padding: '12px 8px', borderRadius: '12px 0 0 12px', fontFamily: 'var(--mono)', color: 'var(--text-muted)' }}>{r.rank}</td>
                  <td style={{ padding: '12px 0' }}>
                    <Link to={`/u/${r.username}`} style={{ color: 'var(--text)', textDecoration: 'none', fontWeight: 600 }}>
                      <span aria-hidden="true">{r.avatar}</span> {r.display_name}
                    </Link>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{r.tournaments} {r.tournaments === 1 ? 'tournament' : 'tournaments'}</div>
                  </td>
                  <td style={{ textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text-muted)' }}>{r.winners}/{r.picks}</td>
                  <td style={{ textAlign: 'right', padding: '0 12px', borderRadius: '0 12px 12px 0', fontFamily: 'var(--mono)', fontWeight: 700, color: 'var(--accent)' }}>{r.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
