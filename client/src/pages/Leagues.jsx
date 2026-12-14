import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { api, peek } from '../utils/api';
import Skeleton from '../components/Skeleton';

const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || 'th'}`;

export default function Leagues() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [leagues, setLeagues] = useState(() => peek(`/leagues/user/${user.id}`) || []);
  const [loading, setLoading] = useState(() => !peek(`/leagues/user/${user.id}`));

  useEffect(() => {
    api.getUserLeagues(user.id).then(setLeagues).catch(console.error).finally(() => setLoading(false));
  }, [user.id]);

  if (loading) return <Skeleton rows={3} label="Loading leagues" />;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <h2 style={{ fontSize: 17, fontWeight: 600 }}>Your Leagues</h2>
        <div style={{ display: 'flex', gap: 6 }}>
          <button onClick={() => navigate('/leagues/join')} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10, padding: '0 14px', minHeight: 44, color: 'var(--text-muted)', fontSize: 13, fontWeight: 500, cursor: 'pointer' }}>
            Join
          </button>
          <button onClick={() => navigate('/leagues/create')} style={{ background: 'var(--accent-glow)', border: '1px solid rgba(0,232,123,0.2)', borderRadius: 10, padding: '0 14px', minHeight: 44, color: 'var(--accent)', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
            + Create
          </button>
        </div>
      </div>

      {leagues.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px 8px', color: 'var(--text-muted)' }}>
          <div aria-hidden="true" style={{ fontSize: 50, marginBottom: 16 }}>🏆</div>
          <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text)' }}>Play against your mates</div>
          <div style={{ fontSize: 14, color: 'var(--text-muted)', marginTop: 6, lineHeight: 1.5 }}>
            Start a league and send the link to your club WhatsApp, or join one with a code someone sent you.
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 24 }}>
            <button onClick={() => navigate('/leagues/create')} style={{
              minHeight: 50, borderRadius: 14, border: 'none', cursor: 'pointer', fontSize: 15, fontWeight: 700,
              background: 'linear-gradient(135deg, var(--accent), var(--accent-dim))', color: 'var(--bg)',
            }}>Start a league 🏆</button>
            <button onClick={() => navigate('/leagues/join')} style={{
              minHeight: 48, borderRadius: 14, border: '1px solid var(--border)', background: 'transparent', cursor: 'pointer',
              color: 'var(--text-muted)', fontSize: 14, fontWeight: 500,
            }}>I have an invite code</button>
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {leagues.map((lg, i) => (
            <button key={lg.id} onClick={() => navigate(`/leagues/${lg.id}`)} style={{
              width: '100%', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 16, padding: 16,
              cursor: 'pointer', textAlign: 'left', color: 'var(--text)', animation: `fadeIn 0.3s ease ${i * 0.04}s both`,
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                {/* Your place, big: the reason to open a league */}
                {lg.my_rank != null && lg.member_count > 1 && (
                  <div style={{ textAlign: 'center', minWidth: 44, flexShrink: 0 }}>
                    <div style={{ fontFamily: 'var(--mono)', fontSize: 22, fontWeight: 800, color: lg.my_rank === 1 && lg.my_points > 0 ? 'var(--gold)' : 'var(--text)', lineHeight: 1 }}>
                      {ordinal(lg.my_rank)}
                    </div>
                    {lg.my_move ? (
                      <div style={{ fontSize: 11, fontWeight: 700, marginTop: 3, color: lg.my_move > 0 ? 'var(--accent)' : 'var(--red)' }}
                        aria-label={`${lg.my_move > 0 ? 'up' : 'down'} ${Math.abs(lg.my_move)} this week`}>
                        {lg.my_move > 0 ? '▲' : '▼'}{Math.abs(lg.my_move)}
                      </div>
                    ) : null}
                  </div>
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 4, overflowWrap: 'anywhere' }}>{lg.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {lg.member_count} {lg.member_count === 1 ? 'player' : 'players'}{lg.buy_in > 0 ? ` · £${lg.buy_in} buy-in` : ''}
                    {!!lg.tournament_name && ` · ${lg.tournament_name}`}
                  </div>
                  {lg.member_count > 1 && (
                    <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 3 }}>
                      {lg.my_points} pts
                      {lg.leader ? (lg.my_rank === 1 ? (lg.my_level_with ? ' · joint lead' : ' · you lead') : ` · ${lg.leader.display_name} leads on ${lg.leader.points}`) : ' · no results yet'}
                    </div>
                  )}
                </div>
                <span aria-hidden="true" style={{ color: 'var(--text-dim)' }}>→</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
