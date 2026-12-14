import { useState, useEffect } from 'react';
import { useAuth } from '../hooks/useAuth';
import { api, peek } from '../utils/api';
import Skeleton from '../components/Skeleton';
import { pickCard, resultCard, shareImage, winnerFirst } from '../utils/shareCard';
import Tag from '../components/Tag';

export default function Predictions() {
  const { user } = useAuth();
  const [predictions, setPredictions] = useState(() => peek(`/predictions/${user.id}`) || []);
  const [loading, setLoading] = useState(() => !peek(`/predictions/${user.id}`));
  const [sharing, setSharing] = useState(null);

  useEffect(() => {
    api.getUserPredictions(user.id).then(setPredictions).catch(console.error).finally(() => setLoading(false));
  }, [user.id]);

  if (loading) return <Skeleton rows={4} label="Loading your picks" />;

  const totalPoints = predictions.filter(p => p.is_scored).reduce((a, p) => a + (p.points_earned || 0), 0);
  const scored = predictions.filter(p => p.is_scored);
  const pending = predictions.filter(p => !p.is_scored);

  const sharePick = async (p) => {
    setSharing(p.id);
    try {
      const pickedP1 = p.predicted_winner === p.player1_name;
      const base = { tournament: p.tournament_name, round: p.round_name };
      let blob;
      // BUCS team ties can be drawn (3-3): "A drew with B", "A to draw with B".
      if (p.is_scored && p.winner_name === 'Draw') {
        blob = await resultCard({ ...base, winner: p.player1_name, loser: p.player2_name, verb: 'drew with',
          score: p.actual_score, points: p.points_earned, correct: p.predicted_winner === 'Draw' });
      } else if (!p.is_scored && p.predicted_winner === 'Draw') {
        blob = await pickCard({ ...base, winner: p.player1_name, loser: p.player2_name, verb: 'to draw with', score: p.predicted_score });
      } else if (p.is_scored && p.winner_name) {
        const winnerP1 = p.winner_name === p.player1_name;
        blob = await resultCard({ ...base, winner: p.winner_name, loser: winnerP1 ? p.player2_name : p.player1_name,
          score: winnerFirst(p.actual_score, winnerP1), points: p.points_earned, correct: p.points_earned > 0 && p.predicted_winner === p.winner_name });
      } else {
        blob = await pickCard({ ...base, winner: p.predicted_winner, loser: pickedP1 ? p.player2_name : p.player1_name,
          score: winnerFirst(p.predicted_score, pickedP1) });
      }
      await shareImage(blob, 'courtcall.png', 'My CourtCall pick 🎾');
    } finally { setSharing(null); }
  };

  if (predictions.length === 0) {
    return (
      <div style={{ textAlign: 'center', padding: 50, color: 'var(--text-muted)' }}>
        <div style={{ fontSize: 50, marginBottom: 16 }}>🎯</div>
        <div style={{ fontSize: 16, fontWeight: 600 }}>No predictions yet</div>
        <div style={{ fontSize: 13, color: 'var(--text-dim)', marginTop: 4 }}>Head to Tournaments and start making your calls!</div>
      </div>
    );
  }

  return (
    <div>
      <h2 style={{ fontSize: 17, fontWeight: 600, marginBottom: 14 }}>Your Predictions</h2>
      <div style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
        {[{ label: 'Total Pts', value: totalPoints, color: 'var(--accent)' }, { label: 'Scored', value: scored.length, color: 'var(--blue)' }, { label: 'Pending', value: pending.length, color: 'var(--orange)' }].map(s => (
          <div key={s.label} style={{ flex: 1, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '10px 12px', textAlign: 'center' }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: s.color, fontFamily: 'var(--mono)' }}>{s.value}</div>
            <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginTop: 2 }}>{s.label}</div>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {predictions.map((p, i) => (
          <div key={p.id} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: 14, animation: `fadeIn 0.3s ease ${i * 0.04}s both` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{p.tournament_name || 'Unknown'} · {p.round_name}</span>
              {p.is_scored ? (
                <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, fontFamily: 'var(--mono)', background: p.points_earned > 0 ? 'var(--accent-glow)' : 'var(--red-glow)', color: p.points_earned > 0 ? 'var(--accent)' : 'var(--red)' }}>
                  {p.points_earned > 0 ? `+${p.points_earned}` : '0'} pts
                </span>
              ) : <Tag text="Pending" color="var(--orange)" />}
            </div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>
              <span style={{ color: p.predicted_winner === p.player1_name ? 'var(--accent)' : 'var(--text)' }}>{p.player1_name}</span>
              <span style={{ color: 'var(--text-dim)', margin: '0 6px', fontSize: 11 }}>vs</span>
              <span style={{ color: p.predicted_winner === p.player2_name ? 'var(--accent)' : 'var(--text)' }}>{p.player2_name}</span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
              Called: <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{p.predicted_winner}</span>
              {p.predicted_sets && ` in ${p.predicted_sets} sets`}
              {p.predicted_score && ` · ${p.predicted_score}`}
            </div>
            <button onClick={() => sharePick(p)} disabled={sharing === p.id} aria-label={`${p.is_scored ? 'Share result' : 'Share pick'}: ${p.player1_name} v ${p.player2_name}`} style={{
              marginTop: 10, padding: '0 14px', minHeight: 40, borderRadius: 10, border: '1px solid var(--border)', background: 'transparent',
              color: 'var(--text-muted)', fontSize: 12, fontWeight: 600, cursor: 'pointer',
            }}>
              {sharing === p.id ? 'Making image…' : p.is_scored ? '📸 Share result' : '📸 Share pick'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
