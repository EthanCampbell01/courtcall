import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PropTypes from 'prop-types';
import { api, peek } from '../utils/api';
import { clearSkipped } from '../utils/pickRun';
import { plural } from '../utils/plural';
import { winnerFirst } from '../utils/shareCard';
import { useAuth } from '../hooks/useAuth';

const SEEN_KEY = 'courtcall_recap_seen';
const getSeen = () => { try { return localStorage.getItem(SEEN_KEY); } catch { return null; } };
const setSeen = (iso) => { try { localStorage.setItem(SEEN_KEY, iso); } catch { /* private mode */ } };

const relative = (iso) => {
  const ms = new Date(iso) - Date.now();
  if (!(ms > 0)) return 'soon';
  const h = Math.round(ms / 3_600_000);
  if (h < 1) return `in ${Math.max(1, Math.round(ms / 60_000))} min`;
  if (h < 48) return `in ${h}h`;
  return `in ${Math.round(h / 24)} days`;
};
const ordinal = (n) => {
  if (n % 100 >= 11 && n % 100 <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
};

/**
 * "Results are in": what's been scored since you last looked: points, how
 * many you called right, your streak and where you sit in your leagues.
 */
export function ResultsRecap() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [recap, setRecap] = useState(null);
  const [since] = useState(() => getSeen() || new Date(Date.now() - 7 * 864e5).toISOString());

  useEffect(() => {
    if (!getSeen()) setSeen(new Date().toISOString()); // first visit: start counting from now
    api.recap(since).then(setRecap).catch(() => {});
  }, [since]);

  if (!recap || recap.results.length === 0) return null;
  const markSeen = () => setSeen(recap.results[0].scored_at || new Date().toISOString());
  const dismiss = () => { markSeen(); setRecap(null); };
  const n = recap.results.length;
  const top = recap.leagues.filter(l => l.members > 1).sort((a, b) => a.rank - b.rank)[0];
  const allRight = recap.correct === n;

  return (
    <section aria-label="Results since your last visit" className="rise-in" style={{
      position: 'relative', marginBottom: 14, borderRadius: 18, padding: '16px 16px 12px',
      background: 'linear-gradient(135deg, rgba(0,232,123,0.14), rgba(0,232,123,0.03))', border: '1px solid rgba(0,232,123,0.3)',
    }}>
      <button type="button" onClick={dismiss} aria-label="Dismiss results" style={{
        position: 'absolute', top: 4, right: 4, width: 44, height: 44, background: 'none', border: 'none', color: 'var(--text-dim)', fontSize: 20, cursor: 'pointer',
      }}>×</button>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
        {allRight && n > 1 ? 'Clean sweep 🧹' : 'Results are in'}
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 4 }}>
        <span style={{ fontSize: 34, fontWeight: 700, fontFamily: 'var(--mono)', color: 'var(--text)' }}>+{recap.points}</span>
        <span style={{ fontSize: 14, color: 'var(--text-muted)' }}>pts · {recap.correct} of {n} right</span>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '8px 0 10px' }}>
        {recap.streak >= 2 && <Chip>🔥 {recap.streak} in a row</Chip>}
        {!!top && <Chip>🏆 {ordinal(top.rank)} in {top.name}</Chip>}
      </div>
      {recap.new_badges?.length > 0 && (
        <button type="button" onClick={() => { markSeen(); navigate(user ? `/u/${user.username}` : '/predictions'); }} style={{
          display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 44, margin: '0 0 10px', padding: '8px 12px',
          borderRadius: 12, border: '1px solid var(--gold)', background: 'rgba(255,200,60,0.08)', color: 'var(--text)', cursor: 'pointer', textAlign: 'left',
        }}>
          <span aria-hidden="true" style={{ fontSize: 22 }}>{recap.new_badges[0].icon}</span>
          <span style={{ flex: 1, fontSize: 13 }}>
            <span style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--gold)', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
              {recap.new_badges.length > 1 ? `${recap.new_badges.length} new badges` : 'New badge'}
            </span>
            {recap.new_badges.map(b => b.label).join(' · ')}
          </span>
        </button>
      )}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {recap.results.slice(0, 3).map(r => (
          <li key={r.match_id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, padding: '5px 0', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
            <span aria-label={r.correct ? 'Right' : 'Wrong'} style={{ width: 18, color: r.correct ? 'var(--accent)' : 'var(--red)', fontWeight: 700 }}>{r.correct ? '✓' : '✗'}</span>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>
              {r.draw ? `${r.player1_name} drew with ${r.player2_name}` : `${r.winner_name} won`}
              {r.actual_score ? ` · ${r.draw ? r.actual_score : winnerFirst(r.actual_score, r.winner_name === r.player1_name)}` : ''}
            </span>
            <span style={{ fontFamily: 'var(--mono)', fontWeight: 700, color: r.points_earned > 0 ? 'var(--accent)' : 'var(--text-dim)' }}>+{r.points_earned}</span>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => { markSeen(); navigate('/predictions'); }} style={{
        marginTop: 8, minHeight: 44, background: 'none', border: 'none', padding: 0, color: 'var(--accent)', fontSize: 13, fontWeight: 600, cursor: 'pointer',
      }}>
        {n > 3 ? `See all ${n} results →` : 'See your picks →'}
      </button>
    </section>
  );
}

Chip.propTypes = { children: PropTypes.node };
function Chip({ children }) {
  return <span style={{ fontSize: 12, fontWeight: 600, padding: '4px 10px', borderRadius: 100, background: 'rgba(8,11,16,0.45)', color: 'var(--text)' }}>{children}</span>;
}

/** "7 picks to make": one tap starts picking through them. */
export function PicksToMake() {
  const navigate = useNavigate();
  const [data, setData] = useState(() => peek('/me/to-pick') || null);
  useEffect(() => { api.toPick().then(setData).catch(() => {}); }, []);
  if (!data || data.total === 0) return null;
  const [first, ...rest] = data.tournaments;
  const start = (t) => { clearSkipped(t.id); navigate(`/predict/${t.id}/${t.first_match_id}`); };

  return (
    <section aria-label="Picks to make" style={{ marginBottom: 14, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 18, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span aria-hidden="true" style={{ fontSize: 28 }}>🎯</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 16, fontWeight: 700 }}>{plural(data.total, 'pick')} to make</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {first.name}{first.next_lock ? ` · first locks ${relative(first.next_lock)}` : ''}
          </div>
        </div>
      </div>
      <button type="button" onClick={() => start(first)} style={{
        width: '100%', marginTop: 12, minHeight: 48, borderRadius: 12, border: 'none', cursor: 'pointer',
        background: 'linear-gradient(135deg, var(--accent), var(--accent-dim))', color: 'var(--bg)', fontSize: 15, fontWeight: 700,
      }}>
        Start picking · {first.open} →
      </button>
      {rest.slice(0, 3).map(t => (
        <button key={t.id} type="button" onClick={() => start(t)} style={{
          width: '100%', marginTop: 8, minHeight: 44, borderRadius: 12, border: '1px solid var(--border)', background: 'transparent',
          color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 14px',
        }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</span>
          <span style={{ fontFamily: 'var(--mono)', color: 'var(--text)', flexShrink: 0, marginLeft: 8 }}>{t.open} →</span>
        </button>
      ))}
    </section>
  );
}
