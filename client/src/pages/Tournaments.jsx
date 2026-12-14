import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { api, peek } from '../utils/api';
import Skeleton from '../components/Skeleton';
import Tag from '../components/Tag';
import Countdown from '../components/Countdown';
import { plural } from '../utils/plural';
import RefreshButton from '../components/RefreshButton';
import NotificationsCard from '../components/NotificationsCard';

export default function Tournaments() {
  const { user } = useAuth();
  // Paint from the last response straight away (if we have one), then refresh.
  const cachedCircuits = peek(`/circuits/user/${user.id}`);
  const cachedTournaments = peek('/tournaments');
  const visibleTo = (circs, all) => {
    const ids = new Set(circs.map(c => c.id));
    return all.filter(t => !t.circuit_id || ids.has(t.circuit_id));
  };
  const [tournaments, setTournaments] = useState(() =>
    cachedCircuits && cachedTournaments ? visibleTo(cachedCircuits, cachedTournaments) : []);
  const [myCircuits, setMyCircuits] = useState(cachedCircuits || []);
  const [showAllPast, setShowAllPast] = useState(false);
  const [loading, setLoading] = useState(!(cachedCircuits && cachedTournaments));
  const navigate = useNavigate();

  const loadData = async () => {
    try {
      const [circs, allTournaments] = await Promise.all([
        api.getUserCircuits(user.id),
        api.getTournaments(),
      ]);
      setMyCircuits(circs);
      setTournaments(visibleTo(circs, allTournaments));
    } catch (e) { console.error(e); }
  };

  useEffect(() => {
    loadData().finally(() => setLoading(false));
  }, [user.id]);

  if (loading) return <Skeleton rows={4} label="Loading tournaments" />;

  const urgentTournament = tournaments.find(t => {
    if (!t.next_deadline) return false;
    const diff = new Date(t.next_deadline) - new Date();
    return diff > 0 && diff < 24 * 60 * 60 * 1000;
  });

  const parseStartDate = (t) => {
    if (t.start_date) { const sd = new Date(t.start_date); if (!isNaN(sd)) return sd.getTime(); }
    const raw = (t.dates || '').split(/[–—-]/)[0].trim();
    const d = new Date(raw);
    return isNaN(d) ? Infinity : d.getTime();
  };

  const upcoming = tournaments
    .filter(t => t.status === 'upcoming' || t.status === 'active')
    .sort((a, b) => parseStartDate(a) - parseStartDate(b));
  const completed = tournaments
    .filter(t => t.status === 'completed')
    .sort((a, b) => parseStartDate(b) - parseStartDate(a));

  return (
    <div>
      {urgentTournament && (
        <button type="button" onClick={() => navigate(`/tournament/${urgentTournament.id}`)} style={{ cursor: 'pointer', marginBottom: 14, display: 'block', width: '100%', padding: 0, background: 'none', border: 'none', textAlign: 'left', color: 'inherit' }}>
          <Countdown deadline={urgentTournament.next_deadline} label={`⚠️ ${urgentTournament.name} — lock your picks!`} />
        </button>
      )}

      <NotificationsCard />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <h2 style={{ fontSize: 17, fontWeight: 600 }}>Tournaments</h2>
        <RefreshButton onRefresh={loadData} />
      </div>

      {myCircuits.length === 0 && (
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: 16, marginBottom: 16, textAlign: 'center' }}>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 8 }}>Join a circuit to see tournaments</div>
          <button onClick={() => navigate('/circuits')} style={{
            padding: '0 18px', minHeight: 44, borderRadius: 10, border: 'none', cursor: 'pointer',
            background: 'var(--accent)', color: 'var(--bg)', fontSize: 14, fontWeight: 600,
          }}>Browse Circuits 🌍</button>
        </div>
      )}

      {upcoming.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 24 }}>
          {upcoming.map((t, i) => (
            <button key={t.id} onClick={() => navigate(`/tournament/${t.id}`)} style={{
              background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 16, padding: 16,
              cursor: 'pointer', textAlign: 'left', width: '100%', color: 'var(--text)',
              animation: `fadeIn 0.3s ease ${i * 0.04}s both`,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>{t.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>
                    📍 {t.club}{t.circuit_name ? ` · ${t.circuit_name}` : ''}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <Tag text={t.dates} color="var(--accent)" />
                    <Tag text={t.surface} color="var(--blue)" />
                    {t.status === 'active' && <Tag text="LIVE" color="var(--red)" />}
                    {t.event_count > 0 && <Tag text={plural(t.event_count, 'event')} color="var(--purple)" />}
                    {t.match_count > 0 && <Tag text={plural(t.match_count, 'match', 'matches')} color="var(--orange)" />}
                  </div>
                </div>
                <span style={{ color: 'var(--text-dim)', fontSize: 18 }}>→</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {upcoming.length === 0 && completed.length > 0 && (
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 16, padding: '22px 18px', marginBottom: 24, textAlign: 'center' }}>
          <div aria-hidden="true" style={{ fontSize: 32, marginBottom: 8 }}>🗓️</div>
          <div style={{ fontSize: 15, fontWeight: 600 }}>No draws open right now</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4, lineHeight: 1.5 }}>
            New tournaments show up here as soon as their draws are published. Look back at past results below in the meantime.
          </div>
        </div>
      )}

      {completed.length > 0 && (
        <>
          <h3 style={{ fontSize: 13, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 10, fontWeight: 500 }}>Past tournaments</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {(showAllPast ? completed : completed.slice(0, 3)).map((t, i) => (
              <button key={t.id} onClick={() => navigate(`/tournament/${t.id}`)} style={{
                background: 'var(--bg-raised)', border: '1px solid var(--border)', borderRadius: 16, padding: 14,
                cursor: 'pointer', textAlign: 'left', width: '100%', color: 'var(--text-muted)',
              }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{t.name}</div>
                <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{t.club} · {t.dates}</div>
              </button>
            ))}
            {completed.length > 3 && (
              <button onClick={() => setShowAllPast(v => !v)} style={{
                background: 'none', border: '1px dashed var(--border)', borderRadius: 12, padding: 10, minHeight: 44,
                color: 'var(--text-muted)', fontSize: 12, cursor: 'pointer',
              }}>
                {showAllPast ? 'Show fewer' : `Show all ${completed.length} past tournaments`}
              </button>
            )}
          </div>
        </>
      )}

      {tournaments.length === 0 && myCircuits.length > 0 && (
        <div style={{ textAlign: 'center', padding: 50, color: 'var(--text-muted)' }}>
          <div style={{ fontSize: 50, marginBottom: 16 }}>📅</div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>No tournaments yet</div>
          <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 4 }}>Tournaments will appear when draws are published for your circuits</div>
        </div>
      )}
    </div>
  );
}
