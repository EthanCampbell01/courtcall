import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { PicksToMake } from '../components/PlayLoop';
import { maxPoints } from '../utils/points';
import { useAuth } from '../hooks/useAuth';
import { api, peek } from '../utils/api';
import Skeleton from '../components/Skeleton';
import { pickCard, resultCard, shareImage, winnerFirst } from '../utils/shareCard';

export default function Predictions() {
  const { user } = useAuth();
  // Open picks, the latest results and season totals; older results load on request.
  const [data, setData] = useState(() => peek('/me/picks?recent=50') || null);
  const [older, setOlder] = useState(null);
  const [olderShown, setOlderShown] = useState(100);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sharing, setSharing] = useState(null);
  const navigate = useNavigate();

  useEffect(() => {
    api.myPicks(50).then(setData).catch(console.error);
  }, [user.id]);

  if (!data) return <Skeleton rows={4} label="Loading your picks" />;

  const { open: pending, recent, summary } = data;
  const predictions = [...pending, ...recent];
  const totalPoints = summary.points;
  const showOlder = async () => {
    setLoadingOlder(true);
    try {
      const seen = new Set(recent.map(p => p.id));
      const all = await api.getUserPredictions(user.id);
      setOlder(all.filter(p => p.is_scored && !seen.has(p.id))
        .sort((a, b) => String(b.scored_at || '').localeCompare(String(a.scored_at || ''))));
    } finally { setLoadingOlder(false); }
  };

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
          score: winnerFirst(p.actual_score, winnerP1), points: p.points_earned, correct: p.points_earned > 0 && p.predicted_winner === p.winner_name,
          upset: p.predicted_winner === p.winner_name && Number(p.winner_points) > 10 });
      } else {
        blob = await pickCard({ ...base, winner: p.predicted_winner, loser: pickedP1 ? p.player2_name : p.player1_name,
          score: winnerFirst(p.predicted_score, pickedP1) });
      }
      await shareImage(blob, 'courtcall.png', 'My CourtCall pick 🎾');
    } finally { setSharing(null); }
  };

  if (predictions.length === 0) {
    return (
      <div>
        <PicksToMake />
        <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--text-muted)' }}>
          <div aria-hidden="true" style={{ fontSize: 50, marginBottom: 16 }}>🎯</div>
          <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--text)' }}>No picks yet</div>
          <div style={{ fontSize: 14, color: 'var(--text-muted)', marginTop: 6 }}>Your calls and their results show up here.</div>
          <button onClick={() => navigate('/')} style={{ marginTop: 18, minHeight: 44, padding: '0 20px', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--text)', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
            See the draws
          </button>
        </div>
      </div>
    );
  }

  // Hit rate and the current run of right calls, over the whole season.
  const hitRate = summary.scored ? Math.round((summary.right / summary.scored) * 100) : null;
  const streak = summary.streak;
  const called = (p) => (p.predicted_score && p.predicted_winner !== 'Draw'
    ? winnerFirst(p.predicted_score, p.predicted_winner === p.player1_name) : p.predicted_score);
  const ordered = [...pending, ...recent, ...(older || []).slice(0, olderShown)];

  return (
    <div>
      <PicksToMake />
      <h2 style={{ fontSize: 17, fontWeight: 600, marginBottom: 14 }}>Your picks</h2>
      <div style={{ display: 'flex', gap: 10, marginBottom: 20 }}>
        {[
          { label: 'Total pts', value: totalPoints, color: 'var(--accent)' },
          { label: 'Hit rate', value: hitRate == null ? '–' : `${hitRate}%`, color: 'var(--blue)' },
          { label: streak >= 2 ? 'In a row 🔥' : 'Waiting', value: streak >= 2 ? streak : pending.length, color: 'var(--orange)' },
        ].map(s => (
          <div key={s.label} style={{ flex: 1, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '10px 12px', textAlign: 'center' }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: s.color, fontFamily: 'var(--mono)' }}>{s.value}</div>
            <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginTop: 2 }}>{s.label}</div>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {ordered.map((p, i) => (
          <div key={p.id} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, padding: 14, animation: `fadeIn 0.3s ease ${i * 0.04}s both` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{p.tournament_name || 'Unknown'} · {p.round_name}</span>
              {p.is_scored ? (
                <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, fontFamily: 'var(--mono)', background: p.points_earned > 0 ? 'var(--accent-glow)' : 'var(--red-glow)', color: p.points_earned > 0 ? 'var(--accent)' : 'var(--red)' }}>
                  {p.points_earned > 0 ? `+${p.points_earned}` : '0'} pts
                </span>
              ) : (
                <span style={{ fontSize: 11, fontWeight: 700, fontFamily: 'var(--mono)', color: 'var(--orange)', whiteSpace: 'nowrap' }}>
                  up to +{maxPoints(p)}
                </span>
              )}
            </div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>
              <span style={{ color: p.predicted_winner === p.player1_name ? 'var(--accent)' : 'var(--text)' }}>{p.player1_name}</span>
              <span style={{ color: 'var(--text-dim)', margin: '0 6px', fontSize: 11 }}>vs</span>
              <span style={{ color: p.predicted_winner === p.player2_name ? 'var(--accent)' : 'var(--text)' }}>{p.player2_name}</span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
              Called: <span style={{ color: 'var(--accent)', fontWeight: 600 }}>{p.predicted_winner === 'Draw' ? 'a draw' : p.predicted_winner}</span>
              {p.predicted_score ? ` · ${called(p)}` : p.predicted_sets > 1 && p.format !== 'one_set' ? ` in ${p.predicted_sets} sets` : ''}
            </div>
            {!!p.is_scored && !!p.winner_name && (
              <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 2 }}>
                Result: {p.winner_name === 'Draw' ? 'drawn' : `${p.winner_name} won`}{p.actual_score ? ` · ${p.winner_name === 'Draw' ? p.actual_score : winnerFirst(p.actual_score, p.winner_name === p.player1_name)}` : ''}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
            {!p.is_scored && p.is_locked === false && (
              <button onClick={() => navigate(`/predict/${p.tournament_id}/${p.match_id}`)} aria-label={`Change pick: ${p.player1_name} v ${p.player2_name}`} style={{
                marginTop: 10, padding: '0 14px', minHeight: 44, borderRadius: 10, border: '1px solid var(--accent)', background: 'var(--accent-glow)',
                color: 'var(--accent)', fontSize: 12, fontWeight: 600, cursor: 'pointer',
              }}>✏️ Change</button>
            )}
            <button onClick={() => sharePick(p)} disabled={sharing === p.id} aria-label={`${p.is_scored ? 'Share result' : 'Share pick'}: ${p.player1_name} v ${p.player2_name}`} style={{
              marginTop: 10, padding: '0 14px', minHeight: 44, borderRadius: 10, border: '1px solid var(--border)', background: 'transparent',
              color: 'var(--text-muted)', fontSize: 12, fontWeight: 600, cursor: 'pointer',
            }}>
              {sharing === p.id ? 'Making image…' : p.is_scored ? '📸 Share result' : '📸 Share pick'}
            </button>
            </div>
          </div>
        ))}
      </div>
      {!!(older ? older.length > olderShown : summary.older > 0) && (
          <button type="button" onClick={older ? () => setOlderShown(n => n + 100) : showOlder} disabled={loadingOlder} style={{
          display: 'block', width: '100%', marginTop: 12, minHeight: 44, borderRadius: 12, border: '1px solid var(--border)',
          background: 'transparent', color: 'var(--text-muted)', fontSize: 13, fontWeight: 600, cursor: 'pointer',
        }}>{loadingOlder ? 'Loading…'
          : older ? `Show ${Math.min(100, older.length - olderShown)} more (${older.length - olderShown} left)`
          : `Show ${Math.min(100, summary.older)} older results`}</button>
        )}
    </div>
  );
}
