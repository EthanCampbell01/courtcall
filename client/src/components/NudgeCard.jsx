import { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { useNavigate } from 'react-router-dom';
import { api, peek } from '../utils/api';
import { plural } from '../utils/plural';

const when = (iso) => {
  const ms = new Date(iso) - Date.now();
  const h = Math.round(ms / 3_600_000);
  if (h < 1) return `in ${Math.max(1, Math.round(ms / 60_000))} min`;
  if (h < 24) return `in ${h}h`;
  return new Date(iso).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
};

NudgeCard.propTypes = { leagueId: PropTypes.string.isRequired };

/** "Picks lock in 5h · 3 still to pick" with a Nudge button for each of them. */
export default function NudgeCard({ leagueId }) {
  const navigate = useNavigate();
  const [data, setData] = useState(() => peek(`/leagues/${leagueId}/waiting`) || null);
  const [done, setDone] = useState({});   // user_id -> 'sent' | 'off' | 'busy'
  const [note, setNote] = useState('');
  useEffect(() => { api.leagueWaiting(leagueId).then(setData).catch(() => {}); }, [leagueId]);
  if (!data || !data.members.length) return null;

  const others = data.members.filter(m => !m.is_me);
  const me = data.members.find(m => m.is_me);
  const send = async (m) => {
    setDone(d => ({ ...d, [m.user_id]: 'busy' }));
    try {
      const r = await api.nudge(leagueId, m.user_id);
      setDone(d => ({ ...d, [m.user_id]: r.sent ? 'sent' : 'off' }));
      setNote(r.sent ? `Nudged ${m.display_name} 👋` : `${m.display_name} has notifications off. Give them a shout in the group chat.`);
    } catch (e) {
      setDone(d => ({ ...d, [m.user_id]: e.status === 429 ? 'sent' : undefined }));
      setNote(e.message);
    }
  };

  return (
    <section aria-label="Picks still to make" style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 16, padding: '14px 16px', marginBottom: 16 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--orange)', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
        ⏰ Picks lock {when(data.lock)}
      </div>
      <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 2 }}>{data.tournament_name}</div>

      {!!me && (
        <button type="button" onClick={() => navigate(`/tournament/${data.tournament_id}`)} style={{
          width: '100%', marginTop: 10, minHeight: 44, borderRadius: 12, border: 'none', cursor: 'pointer',
          background: 'linear-gradient(135deg, var(--accent), var(--accent-dim))', color: 'var(--bg)', fontSize: 14, fontWeight: 700,
        }}>You have {plural(me.missing, 'pick')} to make →</button>
      )}

      {others.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0 }}>
          {others.map(m => {
            const state = done[m.user_id] || (m.can_nudge ? null : 'sent');
            return (
              <li key={m.user_id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', borderTop: '1px solid var(--border)' }}>
                <span aria-hidden="true" style={{ fontSize: 18 }}>{m.avatar || '🎾'}</span>
                <span style={{ flex: 1, minWidth: 0, fontSize: 14 }}>
                  {m.display_name}
                  <span style={{ color: 'var(--text-dim)', fontSize: 12 }}> · {m.missing} to pick</span>
                </span>
                <button type="button" onClick={() => send(m)} disabled={!!state} aria-label={`Nudge ${m.display_name}`} style={{
                  minHeight: 44, minWidth: 92, padding: '0 12px', borderRadius: 999, cursor: state ? 'default' : 'pointer',
                  border: `1px solid ${state ? 'var(--border)' : 'var(--orange)'}`, background: 'transparent',
                  color: state ? 'var(--text-muted)' : 'var(--orange)', fontSize: 13, fontWeight: 600,
                }}>
                  {state === 'busy' ? '…' : state === 'sent' ? 'Nudged ✓' : state === 'off' ? 'Notifs off' : '👋 Nudge'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {!!note && <div role="status" style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 8 }}>{note}</div>}
    </section>
  );
}
