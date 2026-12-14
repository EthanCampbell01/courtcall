import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { api } from '../utils/api';
import BackButton from '../components/BackButton';

export default function JoinLeague({ showToast }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const clean = (v) => v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const [code, setCode] = useState(() => clean(searchParams.get('code') || ''));
  const [saving, setSaving] = useState(false);

  const handleJoin = async (e) => {
    e?.preventDefault();
    if (code.length < 4 || saving) return;
    setSaving(true);
    try {
      const result = await api.joinLeague(code, user.id);
      showToast('Joined league! 🎉');
      navigate(`/leagues/${result.league.id}`, { replace: true });
    } catch (err) {
      // Already a member: just take them there.
      if (err.data?.league?.id) {
        showToast("You're already in this league");
        navigate(`/leagues/${err.data.league.id}`, { replace: true });
        return;
      } else {
        showToast(err.message);
      }
    }
    setSaving(false);
  };

  return (
    <form onSubmit={handleJoin}>
      <BackButton to="/leagues" label="Leagues" />
      <h2 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 8px' }}>Join a League</h2>
      <p style={{ fontSize: 14, color: 'var(--text-muted)', margin: '0 0 24px', lineHeight: 1.5 }}>Enter the code a mate sent you. Invite links fill it in for you.</p>
      <div style={{ marginBottom: 28 }}>
        <label htmlFor="join-code" style={{ fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Invite Code</label>
        <input id="join-code" value={code} onChange={e => setCode(clean(e.target.value))} placeholder="ABC123" maxLength={8}
          autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="go"
          style={{ width: '100%', padding: 16, borderRadius: 12, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--accent)', fontSize: 24, fontWeight: 700, fontFamily: 'var(--mono)', textAlign: 'center', letterSpacing: 4, outline: 'none', marginTop: 8 }}
        />
      </div>
      <button type="submit" disabled={code.length < 4 || saving} style={{
        width: '100%', padding: 16, borderRadius: 14, border: 'none', cursor: code.length >= 4 ? 'pointer' : 'default',
        background: code.length >= 4 ? 'linear-gradient(135deg, var(--accent), var(--accent-dim))' : 'var(--border)',
        color: code.length >= 4 ? 'var(--bg)' : 'var(--text-dim)', fontSize: 15, fontWeight: 700, opacity: saving ? 0.6 : 1,
      }}>
        {saving ? 'Joining…' : 'Join League 🎉'}
      </button>
    </form>
  );
}
