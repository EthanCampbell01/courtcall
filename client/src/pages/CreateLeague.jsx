import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../utils/api';
import BackButton from '../components/BackButton';

export default function CreateLeague({ showToast }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [tournamentId, setTournamentId] = useState('');
  const [tournaments, setTournaments] = useState([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // Only tournaments still to be played make sense for a new league.
    api.getTournaments().then(t => setTournaments(t.filter(x => x.status !== 'completed'))).catch(console.error);
  }, []);

  const handleCreate = async (e) => {
    e?.preventDefault();
    if (!nameOk || saving) return;
    setSaving(true);
    try {
      const league = await api.createLeague({ name: name.trim(), tournament_id: tournamentId || null });
      showToast('League created! 🏆');
      navigate(`/leagues/${league.id}`, { replace: true }); // Back from the league goes to Leagues, not this form
    } catch (err) { showToast('Error: ' + err.message); }
    setSaving(false);
  };

  const nameOk = name.trim().length >= 3 && name.trim().length <= 40;

  const inputStyle = { width: '100%', padding: '14px 16px', borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 15, outline: 'none', marginTop: 8 };

  return (
    <form onSubmit={handleCreate}>
      <BackButton to="/leagues" label="Leagues" />
      <h2 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 24px' }}>Create a League</h2>

      <div style={{ marginBottom: 20 }}>
        <label htmlFor="league-name" style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>League Name</label>
        <input id="league-name" value={name} maxLength={40} onChange={e => setName(e.target.value)} placeholder="The Ballycastle Bandits" style={inputStyle} autoCapitalize="words" enterKeyHint="done" />
        {name.trim().length > 0 && name.trim().length < 3 && (
          <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 6 }}>At least 3 characters</div>
        )}
      </div>
      <div style={{ marginBottom: 28 }}>
        <label htmlFor="league-tournament" style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Tournament</label>
        <select id="league-tournament" value={tournamentId} onChange={e => setTournamentId(e.target.value)} style={{ ...inputStyle, appearance: 'auto' }}>
          <option value="">Every tournament (season-long)</option>
          {tournaments.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>

      <button type="submit" disabled={!nameOk || saving} style={{
        width: '100%', padding: 16, borderRadius: 14, border: 'none', cursor: nameOk ? 'pointer' : 'default',
        background: nameOk ? 'linear-gradient(135deg, var(--accent), var(--accent-dim))' : 'var(--border)',
        color: nameOk ? 'var(--bg)' : 'var(--text-dim)', fontSize: 15, fontWeight: 700, opacity: saving ? 0.6 : 1,
      }}>
        {saving ? 'Creating…' : 'Create League 🏆'}
      </button>
    </form>
  );
}
