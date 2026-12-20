import { useState, useEffect, useCallback } from 'react';
import PropTypes from 'prop-types';
import { api } from '../utils/api';
import { plural } from '../utils/plural';
import BackButton from '../components/BackButton';

// Older admin routes still read a user_id; the server goes by the session cookie.
const storedUserId = () => {
  try { return JSON.parse(window.localStorage.getItem('courtcall_user'))?.id; }
  catch { return null; }
};

AdminPanel.propTypes = {
  showToast: PropTypes.func.isRequired,
};

export default function AdminPanel({ showToast }) {
  const [tab, setTab] = useState('launch');
  const [tournaments, setTournaments] = useState([]);
  const [selectedTournament, setSelectedTournament] = useState(null);
  const [tournamentDetail, setTournamentDetail] = useState(null);
  const [isAdmin, setIsAdmin] = useState(null); // null = checking, true/false = known
  const [adminCheckError, setAdminCheckError] = useState(false);

  const checkAdmin = () => {
    const user = (() => { try { return JSON.parse(window.localStorage.getItem('courtcall_user')); } catch { return null; } })();
    if (!user) { setIsAdmin(false); return; }
    setIsAdmin(null);
    setAdminCheckError(false);
    fetch(`/api/auth/is-admin?user_id=${user.id}`)
      .then(r => r.json())
      .then(d => setIsAdmin(d.isAdmin === true))
      .catch(() => setAdminCheckError(true));
  };

  // Check admin access on mount
  useEffect(() => {
    api.getTournaments().then(setTournaments).catch(console.error);
    checkAdmin();
  }, []);

  useEffect(() => {
    if (!selectedTournament) return;
    let cancelled = false;
    api.getTournament(selectedTournament)
      .then(d => { if (!cancelled) setTournamentDetail(d); })
      .catch(console.error);
    return () => { cancelled = true; };
  }, [selectedTournament]);

  const tabStyle = (active) => ({
    padding: '0 16px', minHeight: 44, borderRadius: 'var(--radius-md)', border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`, whiteSpace: 'nowrap',
    background: active ? 'var(--accent-glow)' : 'transparent', color: active ? 'var(--accent)' : 'var(--text-muted)',
    fontSize: 12, fontWeight: 600, cursor: 'pointer',
  });

  return (
    <div>
      <BackButton to="/" label="Back" />
      <h2 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 8px' }}>Admin panel</h2>

      {isAdmin === false && (
        <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 20, textAlign: 'center', marginBottom: 20 }}>
          
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>Admin access required</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.5 }}>
            Only the first registered account has admin access. Ask your circuit admin to manage tournaments.
          </div>
        </div>
      )}

      {isAdmin === null && (
        <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
          {adminCheckError ? (
            <>
              <div style={{ marginBottom: 12 }}>Failed to check admin access — network error</div>
              <button onClick={checkAdmin} style={{ padding: '8px 16px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--text)', fontSize: 13, cursor: 'pointer' }}>
                Retry
              </button>
            </>
          ) : 'Checking access...'}</div>
      )}

      {!!isAdmin && <>
      <p style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 20 }}>Add tournaments, input draws, enter results</p>

      <div style={{ display: 'flex', gap: 6, marginBottom: 20, overflowX: 'auto' }}>
        {['launch', 'scraper', 'bucs', 'matches', 'tournament', 'results', 'users', 'backups'].map(t => (
          <button key={t} onClick={() => setTab(t)} style={tabStyle(tab === t)}>
            {t === 'launch' ? 'Launch' : t === 'scraper' ? 'TI scraper' : t === 'bucs' ? 'BUCS' : t === 'matches' ? 'Add Matches' : t === 'tournament' ? 'Add Tournament' : t === 'results' ? 'Enter Results' : t === 'users' ? 'Players' : 'Backups'}
          </button>
        ))}
      </div>

      {tab === 'launch' && <LaunchPanel />}
      {tab === 'scraper' && <ScraperPanel tournaments={tournaments} showToast={showToast} />}
      {tab === 'tournament' && <AddTournament showToast={showToast} onAdded={() => api.getTournaments().then(setTournaments).catch(console.error)} />}
      {tab === 'matches' && <AddMatches tournaments={tournaments} showToast={showToast} selectedTournament={selectedTournament} setSelectedTournament={setSelectedTournament} tournamentDetail={tournamentDetail} onAdded={() => selectedTournament && api.getTournament(selectedTournament).then(setTournamentDetail).catch(console.error)} />}
      {tab === 'results' && <EnterResults tournaments={tournaments} showToast={showToast} selectedTournament={selectedTournament} setSelectedTournament={setSelectedTournament} tournamentDetail={tournamentDetail} onResultSaved={() => selectedTournament && api.getTournament(selectedTournament).then(setTournamentDetail).catch(console.error)} />}
      {tab === 'users' && <UsersPanel showToast={showToast} />}
      {tab === 'backups' && <BackupsPanel showToast={showToast} />}
      {tab === 'bucs' && <BucsPanel showToast={showToast} />}
      </>}
    </div>
  );
}

const LAUNCH_ICON = { ok: 'Done', todo: 'Fix', warn: 'Check', info: 'Note' };
const LAUNCH_COLOR = { ok: 'var(--accent)', todo: 'var(--red)', warn: 'var(--orange)', info: 'var(--text-muted)' };

/** What the live server still needs, worst first (from GET /api/admin/readiness). */
function LaunchPanel() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => {
    setError(null);
    fetch('/api/admin/readiness', { credentials: 'same-origin' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`Couldn't load the checklist (${r.status})`))))
      .then(setData).catch(e => setError(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (error) return <div role="alert" style={{ color: 'var(--red)', fontSize: 13 }}>{error} <button type="button" onClick={load} style={smallBtn}>Retry</button></div>;
  if (!data) return <div style={{ color: 'var(--text-muted)', fontSize: 13 }} aria-busy="true">Checking…</div>;

  const order = { todo: 0, warn: 1, info: 2, ok: 3 };
  const checks = [...data.checks].sort((a, b) => order[a.state] - order[b.state]);
  const todo = checks.filter(c => c.state === 'todo').length;
  const warn = checks.filter(c => c.state === 'warn').length;
  return (
    <div>
      <div style={{
        background: todo ? 'var(--red-glow)' : warn ? 'var(--orange-glow)' : 'var(--accent-glow)',
        border: `1px solid ${todo ? 'var(--red)' : warn ? 'var(--orange)' : 'var(--accent)'}`,
        borderRadius: 'var(--radius-lg)', padding: 14, marginBottom: 14,
      }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>
          {todo ? `${todo} thing${todo === 1 ? '' : 's'} to fix before players sign up` : warn ? 'Ready, with a few things worth doing' : 'Ready to launch'}
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>The same list is printed in the server log at every start.</div>
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {checks.map(c => (
          <li key={c.id} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '10px 12px' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
              <span aria-hidden="true" style={{ fontSize: 12, fontWeight: 700, color: LAUNCH_COLOR[c.state], minWidth: 42 }}>{LAUNCH_ICON[c.state]}</span>
              <span style={{ fontSize: 14, fontWeight: 600 }}>{c.label}<span className="sr-only"> ({c.state === 'todo' ? 'must fix' : c.state === 'warn' ? 'should fix' : c.state === 'ok' ? 'done' : 'note'})</span></span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3, lineHeight: 1.5, overflowWrap: 'anywhere' }}>{c.detail}</div>
            {!!c.fix && c.state !== 'ok' && <div style={{ fontSize: 12, color: 'var(--text)', marginTop: 4, lineHeight: 1.5 }}>{c.fix}</div>}
          </li>
        ))}
      </ul>
      <button type="button" onClick={load} style={{ ...smallBtn, marginTop: 12 }}>Check again</button>
    </div>
  );
}

const tournamentShape = PropTypes.shape({
  id: PropTypes.string.isRequired,
  name: PropTypes.string.isRequired,
  ti_url: PropTypes.string,
});

const tournamentDetailShape = PropTypes.shape({
  events: PropTypes.arrayOf(
    PropTypes.shape({
      id: PropTypes.string.isRequired,
      code: PropTypes.string,
      name: PropTypes.string,
      rounds: PropTypes.arrayOf(
        PropTypes.shape({
          id: PropTypes.string.isRequired,
          name: PropTypes.string.isRequired,
          matches: PropTypes.arrayOf(
            PropTypes.shape({
              id: PropTypes.string.isRequired,
              player1_name: PropTypes.string,
              player2_name: PropTypes.string,
              status: PropTypes.string,
            })
          ),
        })
      ),
    })
  ),
});

AddTournament.propTypes = {
  showToast: PropTypes.func.isRequired,
  onAdded: PropTypes.func.isRequired,
};

function AddTournament({ showToast, onAdded }) {
  const [name, setName] = useState('');
  const [club, setClub] = useState('');
  const [dates, setDates] = useState('');
  const [surface, setSurface] = useState('Hard');
  const [saving, setSaving] = useState(false);

  const handleAdd = async () => {
    if (!name || !club || !dates) return;
    setSaving(true);
    try {
      await api.addTournament({ name, club, dates, surface, province: 'Ulster' });
      showToast('Tournament added!');
      setName(''); setClub(''); setDates('');
      onAdded();
    } catch (err) { showToast('Error: ' + err.message); }
    setSaving(false);
  };

  const inputStyle = { width: '100%', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none', marginTop: 6 };

  return (
    <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', padding: 20 }}>
      <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Add Tournament</h3>
      {[
        { label: 'Name', value: name, set: setName, placeholder: 'Ballycastle Open 2026' },
        { label: 'Club', value: club, set: setClub, placeholder: 'Ballycastle Tennis Club' },
        { label: 'Dates', value: dates, set: setDates, placeholder: '14–20 Jul 2026' },
      ].map(f => (
        <div key={f.label} style={{ marginBottom: 14 }}>
          <label style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>{f.label}</label>
          <input value={f.value} onChange={e => f.set(e.target.value)} placeholder={f.placeholder} style={inputStyle} />
        </div>
      ))}
      <div style={{ marginBottom: 14 }}>
        <label style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Surface</label>
        <select aria-label="Surface" value={surface} onChange={e => setSurface(e.target.value)} style={{ ...inputStyle, appearance: 'auto' }}>
          {['Hard', 'Grass', 'Artificial Grass', 'Clay'].map(s => <option key={s}>{s}</option>)}
        </select>
      </div>
      <button onClick={handleAdd} disabled={!name || !club || !dates || saving} style={{
        width: '100%', padding: 14, borderRadius: 'var(--radius-lg)', border: 'none', cursor: 'pointer',
        background: 'var(--accent)', color: 'var(--bg)', fontWeight: 700, fontSize: 14, opacity: saving ? 0.6 : 1,
      }}>
        Add Tournament
      </button>
    </div>
  );
}

AddMatches.propTypes = {
  tournaments: PropTypes.arrayOf(tournamentShape).isRequired,
  showToast: PropTypes.func.isRequired,
  selectedTournament: PropTypes.string,
  setSelectedTournament: PropTypes.func.isRequired,
  tournamentDetail: tournamentDetailShape,
  onAdded: PropTypes.func.isRequired,
};

function AddMatches({ tournaments, showToast, selectedTournament, setSelectedTournament, tournamentDetail, onAdded }) {
  const [matchText, setMatchText] = useState('');
  const [selectedRound, setSelectedRound] = useState('');
  const [saving, setSaving] = useState(false);
  const [showAddRound, setShowAddRound] = useState(false);
  const [newRoundName, setNewRoundName] = useState('');

  // Gather all rounds from all events
  const allRounds = [];
  if (tournamentDetail?.events) {
    for (const ev of tournamentDetail.events) {
      for (const rd of ev.rounds) {
        allRounds.push({ ...rd, eventCode: ev.code });
      }
    }
  }

  const handleAdd = async () => {
    if (!selectedRound || !matchText.trim()) return;
    setSaving(true);
    try {
      // Parse text: each line is "Player1 Name [seed] vs Player2 Name [seed]"
      const lines = matchText.trim().split('\n').filter(l => l.trim());
      const matches = lines.map(line => {
        const parts = line.split(/\s+vs\s+/i);
        if (parts.length !== 2) throw new Error(`Invalid format: "${line}". Use "Player1 vs Player2"`);

        const parsePlayer = (str) => {
          const seedMatch = str.match(/\[(\d+)\]\s*$/);
          const seed = seedMatch ? parseInt(seedMatch[1]) : null;
          const name = str.replace(/\[\d+\]\s*$/, '').trim();
          return { name, seed };
        };

        const p1 = parsePlayer(parts[0].trim());
        const p2 = parsePlayer(parts[1].trim());
        return { player1_name: p1.name, player1_seed: p1.seed, player2_name: p2.name, player2_seed: p2.seed };
      });

      await api.addMatches(selectedRound, matches);
      showToast(`${matches.length} matches added!`);
      setMatchText('');
      onAdded();
    } catch (err) { showToast('Error: ' + err.message); }
    setSaving(false);
  };

  const selectStyle = { width: '100%', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none', marginTop: 6, appearance: 'auto' };

  return (
    <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', padding: 20 }}>
      <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Add Matches to Draw</h3>

      <div style={{ marginBottom: 14 }}>
        <label style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Tournament</label>
        <select aria-label="Tournament" value={selectedTournament || ''} onChange={e => { setSelectedTournament(e.target.value); setSelectedRound(''); }} style={selectStyle}>
          <option value="">Select tournament...</option>
          {tournaments.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>

      {allRounds.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <label style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Round</label>
          <select aria-label="Round" value={selectedRound} onChange={e => setSelectedRound(e.target.value)} style={selectStyle}>
            <option value="">Select round...</option>
            {allRounds.map(r => <option key={r.id} value={r.id}>{r.eventCode} — {r.name}</option>)}
          </select>
          {!showAddRound ? (
            <button onClick={() => setShowAddRound(true)} style={{
              marginTop: 6, padding: '6px 10px', borderRadius: 'var(--radius-md)', border: '1px dashed var(--border)',
              background: 'transparent', color: 'var(--text-dim)', fontSize: 11, cursor: 'pointer',
            }}>
              + Add another round
            </button>
          ) : (
            <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
              <input value={newRoundName} onChange={e => setNewRoundName(e.target.value)} placeholder="e.g. Quarter-Finals" style={{ ...selectStyle, flex: 1 }} />
              <button onClick={async () => {
                if (!newRoundName.trim() || !tournamentDetail?.events?.[0]) return;
                try {
                  const eventId = tournamentDetail.events[0].id;
                  const deadline = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
                  await api.addRound({ event_id: eventId, name: newRoundName.trim(), round_order: allRounds.length + 1, prediction_deadline: deadline });
                  showToast('Round added!');
                  setNewRoundName(''); setShowAddRound(false); onAdded();
                } catch (err) { showToast('Error: ' + err.message); }
              }} style={{
                padding: '10px 14px', borderRadius: 'var(--radius-md)', border: 'none', cursor: 'pointer',
                background: 'var(--accent)', color: 'var(--bg)', fontSize: 12, fontWeight: 600,
              }}>Add</button>
            </div>
          )}
        </div>
      )}

      {!!selectedRound && <>
          <div style={{ marginBottom: 14 }}>
            <label style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Matches (one per line)</label>
            <textarea
              value={matchText} onChange={e => setMatchText(e.target.value)}
              placeholder={"C. McAllister [1] vs D. O'Brien\nR. Stewart vs F. Gallagher [4]\nP. Murray [3] vs J. Quinn"}
              rows={6}
              style={{ width: '100%', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 13, fontFamily: 'var(--mono)', outline: 'none', marginTop: 6, resize: 'vertical' }}
            />
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
              Format: Player Name [seed] vs Player Name [seed] — seeds are optional
            </div>
          </div>

          <button onClick={handleAdd} disabled={!matchText.trim() || saving} style={{
            width: '100%', padding: 14, borderRadius: 'var(--radius-lg)', border: 'none', cursor: 'pointer',
            background: 'var(--accent)', color: 'var(--bg)', fontWeight: 700, fontSize: 14, opacity: saving ? 0.6 : 1,
          }}>
            Add Matches
          </button>

          <MatchTimePicker roundId={selectedRound} tournamentDetail={tournamentDetail} showToast={showToast} />
        </>}

      {!!selectedTournament && allRounds.length === 0 && <QuickSetup tournamentId={selectedTournament} showToast={showToast} onCreated={onAdded} />}
    </div>
  );
}

MatchTimePicker.propTypes = {
  roundId: PropTypes.string.isRequired,
  tournamentDetail: PropTypes.object,
  showToast: PropTypes.func.isRequired,
};

function MatchTimePicker({ roundId, tournamentDetail, showToast }) {
  const [times, setTimes] = useState({});
  const [saving, setSaving] = useState({});

  const matches = tournamentDetail?.events?.flatMap(ev =>
    ev.rounds.filter(r => r.id === roundId).flatMap(r => r.matches || [])
  ) || [];

  if (matches.length === 0) return null;

  const handleSave = async (matchId) => {
    setSaving(s => ({ ...s, [matchId]: true }));
    try {
      await api.setMatchTime(matchId, times[matchId] || null);
      showToast('Time saved');
    } catch (err) { showToast('Error: ' + err.message); }
    setSaving(s => ({ ...s, [matchId]: false }));
  };

  return (
    <div style={{ marginTop: 20 }}>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 10 }}>
        Scheduled Times
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {matches.map(m => {
          const existing = m.scheduled_time ? m.scheduled_time.slice(0, 16) : '';
          const val = times[m.id] !== undefined ? times[m.id] : existing;
          return (
            <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--bg)', borderRadius: 'var(--radius-md)', padding: '8px 10px', border: '1px solid var(--border)' }}>
              <div style={{ flex: 1, fontSize: 12, color: 'var(--text)' }}>
                {m.player1_name} <span style={{ color: 'var(--text-dim)' }}>vs</span> {m.player2_name}
              </div>
              <input
                type="datetime-local"
                value={val}
                onChange={e => setTimes(t => ({ ...t, [m.id]: e.target.value }))}
                style={{ padding: '4px 8px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)', background: 'var(--card)', color: 'var(--text)', fontSize: 11 }}
              />
              <button
                onClick={() => handleSave(m.id)}
                disabled={saving[m.id]}
                style={{ padding: '4px 10px', borderRadius: 'var(--radius-sm)', border: 'none', cursor: 'pointer', background: 'var(--accent)', color: 'var(--bg)', fontSize: 11, fontWeight: 600, opacity: saving[m.id] ? 0.6 : 1 }}
              >
                Save
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * QuickSetup — creates event + round when admin selects a tournament with no draw.
 * Handles the most common case: single-event tournament (e.g. Men's Singles).
 */
QuickSetup.propTypes = {
  tournamentId: PropTypes.string.isRequired,
  showToast: PropTypes.func.isRequired,
  onCreated: PropTypes.func,
};

function QuickSetup({ tournamentId, showToast, onCreated }) {
  const [eventCode, setEventCode] = useState('MS');
  const [eventName, setEventName] = useState("Men's Singles");
  const [roundName, setRoundName] = useState('Round 1');
  const [deadlineDays, setDeadlineDays] = useState('3');
  const [saving, setSaving] = useState(false);

  const presets = [
    { code: 'MS', name: "Men's Singles" },
    { code: 'WS', name: "Women's Singles" },
    { code: 'MD', name: "Men's Doubles" },
    { code: 'WD', name: "Women's Doubles" },
    { code: 'XD', name: "Mixed Doubles" },
    { code: 'TEAM', name: "Team Match" },
  ];

  const handleCreate = async () => {
    setSaving(true);
    try {
      const ev = await api.addEvent({ tournament_id: tournamentId, code: eventCode, name: eventName, draw_size: 8 });
      const deadline = new Date(Date.now() + parseInt(deadlineDays) * 24 * 60 * 60 * 1000).toISOString();
      await api.addRound({ event_id: ev.id, name: roundName, round_order: 1, prediction_deadline: deadline });
      showToast('Event and round created! Now add matches.');
      onCreated?.();
    } catch (err) { showToast('Error: ' + err.message); }
    setSaving(false);
  };

  const inputStyle = { width: '100%', padding: '10px 12px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 13, outline: 'none', marginTop: 4 };

  return (
    <div style={{ background: 'var(--bg)', borderRadius: 'var(--radius-lg)', padding: 16, marginTop: 8 }}>
      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12 }}>Quick setup: create an event and round</div>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
        {presets.map(p => (
          <button key={p.code} onClick={() => { setEventCode(p.code); setEventName(p.name); }} style={{
            padding: '6px 10px', borderRadius: 'var(--radius-md)', border: 'none', cursor: 'pointer',
            background: eventCode === p.code ? 'var(--accent-glow)' : 'var(--card)',
            color: eventCode === p.code ? 'var(--accent)' : 'var(--text-dim)',
            fontSize: 11, fontWeight: 600,
          }}>
            {p.code}
          </button>
        ))}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
        <div>
          <label style={{ fontSize: 10, color: 'var(--text-dim)', textTransform: 'uppercase' }}>Event Code</label>
          <input value={eventCode} onChange={e => setEventCode(e.target.value)} style={inputStyle} />
        </div>
        <div>
          <label style={{ fontSize: 10, color: 'var(--text-dim)', textTransform: 'uppercase' }}>Event Name</label>
          <input value={eventName} onChange={e => setEventName(e.target.value)} style={inputStyle} />
        </div>
        <div>
          <label style={{ fontSize: 10, color: 'var(--text-dim)', textTransform: 'uppercase' }}>First Round Name</label>
          <input value={roundName} onChange={e => setRoundName(e.target.value)} style={inputStyle} />
        </div>
        <div>
          <label style={{ fontSize: 10, color: 'var(--text-dim)', textTransform: 'uppercase' }}>Deadline (days from now)</label>
          <input type="number" value={deadlineDays} onChange={e => setDeadlineDays(e.target.value)} min="1" max="30" style={inputStyle} />
        </div>
      </div>

      <button onClick={handleCreate} disabled={!eventCode || !roundName || saving} style={{
        width: '100%', padding: 12, borderRadius: 'var(--radius-md)', border: 'none', cursor: 'pointer',
        background: 'var(--accent)', color: 'var(--bg)', fontWeight: 700, fontSize: 13, opacity: saving ? 0.6 : 1,
      }}>
        Create Event & Round
      </button>
    </div>
  );
}

EnterResults.propTypes = {
  tournaments: PropTypes.arrayOf(tournamentShape).isRequired,
  showToast: PropTypes.func.isRequired,
  selectedTournament: PropTypes.string,
  setSelectedTournament: PropTypes.func.isRequired,
  tournamentDetail: tournamentDetailShape,
  onResultSaved: PropTypes.func,
};

function EnterResults({ tournaments, showToast, selectedTournament, setSelectedTournament, tournamentDetail, onResultSaved }) {
  const [selectedMatch, setSelectedMatch] = useState('');
  const [winnerName, setWinnerName] = useState('');
  const [score, setScore] = useState('');
  const [resultType, setResultType] = useState('normal');
  const [saving, setSaving] = useState(false);

  // Gather all upcoming/in-progress matches
  const allMatches = [];
  if (tournamentDetail?.events) {
    for (const ev of tournamentDetail.events) {
      for (const rd of ev.rounds) {
        for (const m of rd.matches) {
          if (!/^(tbd|bye)$/i.test(m.player1_name) && !/^(tbd|bye)$/i.test(m.player2_name)) {
            allMatches.push({ ...m, roundName: rd.name, eventCode: ev.code });
          }
        }
      }
    }
  }

  const currentMatch = allMatches.find(m => m.id === selectedMatch);
  const isCorrection = currentMatch?.status === 'completed';

  const selectMatch = (id) => {
    setSelectedMatch(id);
    const m = allMatches.find(x => x.id === id);
    if (m?.status === 'completed') {
      // Prefill so a correction starts from what's saved
      setWinnerName(m.winner_name || '');
      const sc = m.score || '';
      if (/w\/o/i.test(sc)) { setResultType('walkover'); setScore(''); }
      else if (/^bye$/i.test(sc)) { setResultType('bye'); setScore(''); }
      else if (/ret/i.test(sc)) { setResultType('retirement'); setScore(sc.replace(/\s*ret\.?$/i, '')); }
      else { setResultType('normal'); setScore(sc); }
    } else {
      setWinnerName(''); setScore(''); setResultType('normal');
    }
  };

  const handleUndo = async () => {
    if (!currentMatch) return;
    if (!window.confirm(`Clear the result for ${currentMatch.player1_name} v ${currentMatch.player2_name}? Points for this match are removed until you enter it again.`)) return;
    setSaving(true);
    try {
      await api.removeResult(currentMatch.id);
      showToast('Result cleared');
      setSelectedMatch(''); setWinnerName(''); setScore(''); setResultType('normal');
      onResultSaved?.();
    } catch (err) { showToast('Error: ' + err.message); }
    setSaving(false);
  };

  const handleSubmit = async () => {
    if (!selectedMatch || !winnerName) return;
    setSaving(true);
    try {
      const result = await api.submitResult({
        match_id: selectedMatch,
        winner_name: winnerName,
        score: score || null,
        result_type: resultType,
      });
      showToast(`Result saved! ${plural(result.scored, 'prediction')} scored`);
      setSelectedMatch(''); setWinnerName(''); setScore(''); setResultType('normal');
      onResultSaved?.();
    } catch (err) { showToast('Error: ' + err.message); }
    setSaving(false);
  };

  const selectStyle = { width: '100%', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none', marginTop: 6, appearance: 'auto' };
  const inputStyle = { width: '100%', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none', marginTop: 6 };

  return (
    <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-xl)', padding: 20 }}>
      <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Enter Match Result</h3>

      <div style={{ marginBottom: 14 }}>
        <label style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Tournament</label>
        <select aria-label="Tournament" value={selectedTournament || ''} onChange={e => { setSelectedTournament(e.target.value); setSelectedMatch(''); }} style={selectStyle}>
          <option value="">Select tournament...</option>
          {tournaments.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>

      {allMatches.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <label style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Match</label>
          <select aria-label="Match" value={selectedMatch} onChange={e => selectMatch(e.target.value)} style={selectStyle}>
            <option value="">Select match...</option>
            <optgroup label="Waiting for a result">
              {allMatches.filter(m => m.status !== 'completed').map(m => (
                <option key={m.id} value={m.id}>{m.eventCode} {m.roundName}: {m.player1_name} vs {m.player2_name}</option>
              ))}
            </optgroup>
            <optgroup label="Correct a result">
              {allMatches.filter(m => m.status === 'completed').map(m => (
                <option key={m.id} value={m.id}>{m.eventCode} {m.roundName}: {m.player1_name} vs {m.player2_name} ({m.score || 'done'})</option>
              ))}
            </optgroup>
          </select>
        </div>
      )}

      {!!currentMatch && <>
          <div style={{ marginBottom: 14 }}>
            <label style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Winner</label>
            <select aria-label="Winner" value={winnerName} onChange={e => setWinnerName(e.target.value)} style={selectStyle}>
              <option value="">Select winner...</option>
              <option value={currentMatch.player1_name}>{currentMatch.player1_name}</option>
              <option value={currentMatch.player2_name}>{currentMatch.player2_name}</option>
            </select>
          </div>

          <div style={{ marginBottom: 14 }}>
            <label style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Result Type</label>
            <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
              {[
                { id: 'normal', label: 'Normal' },
                { id: 'walkover', label: 'Walkover' },
                { id: 'retirement', label: 'Retired' },
                { id: 'bye', label: 'Bye' },
              ].map(rt => (
                <button key={rt.id} onClick={() => setResultType(rt.id)} style={{
                  flex: 1, padding: '8px 4px', borderRadius: 'var(--radius-md)', border: 'none', cursor: 'pointer',
                  background: resultType === rt.id ? 'var(--accent-glow)' : 'var(--bg)',
                  color: resultType === rt.id ? 'var(--accent)' : 'var(--text-dim)',
                  fontSize: 11, fontWeight: 600,
                }}>
                  {rt.label}
                </button>
              ))}
            </div>
          </div>

          {resultType === 'normal' && (
            <>
              <div style={{ marginBottom: 14 }}>
                <label style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Score</label>
                <input value={score} onChange={e => setScore(e.target.value)} placeholder="6-3 6-4 or 6-3 3-6 10-8" style={inputStyle} />
                <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 6 }}>Sets played is worked out from the score.</div>
              </div>
            </>
          )}

          {resultType === 'retirement' && (
            <div style={{ marginBottom: 14 }}>
              <label style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase' }}>Score at retirement (optional)</label>
              <input value={score} onChange={e => setScore(e.target.value)} placeholder="e.g. 4-2" style={inputStyle} />
            </div>
          )}

          {(resultType === 'walkover' || resultType === 'bye') && (
            <div style={{ padding: 12, background: 'var(--bg)', borderRadius: 'var(--radius-md)', marginBottom: 14, fontSize: 12, color: 'var(--text-muted)' }}>
              {resultType === 'walkover' ? 'Walkover: the opponent withdrew before match started. Only winner points awarded.' : 'Bye: the player advances automatically. Only winner points awarded.'}
            </div>
          )}

          <button onClick={handleSubmit} disabled={!winnerName || saving} style={{
            width: '100%', padding: 14, borderRadius: 'var(--radius-lg)', border: 'none', cursor: 'pointer',
            background: 'var(--accent)', color: 'var(--bg)', fontWeight: 700, fontSize: 14, opacity: saving ? 0.6 : 1,
          }}>
            {isCorrection ? 'Update Result & Rescore' : 'Save Result & Score Predictions'}
          </button>
          {!!isCorrection && (
            <button onClick={handleUndo} disabled={saving} style={{
              width: '100%', padding: 12, borderRadius: 'var(--radius-lg)', marginTop: 8, cursor: 'pointer',
              background: 'transparent', border: '1px solid var(--red)', color: 'var(--red)', fontWeight: 600, fontSize: 13,
            }}>
              Clear this result
            </button>
          )}
        </>}

      {tournamentDetail?.events?.length > 0 && (
        <RoundDeadlines key={tournamentDetail.id} tournamentDetail={tournamentDetail} showToast={showToast} onSaved={onResultSaved} />
      )}
    </div>
  );
}

// ISO instant → "YYYY-MM-DDTHH:MM" in UK time, for a datetime-local input.
function toUkLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(d).replace(' ', 'T');
}

function RoundDeadlines({ tournamentDetail, showToast, onSaved }) {
  const rounds = tournamentDetail.events.flatMap(ev => ev.rounds.map(r => ({ ...r, eventCode: ev.code })));
  const [values, setValues] = useState(() => Object.fromEntries(rounds.map(r => [r.id, toUkLocalInput(r.prediction_deadline)])));
  const [savingId, setSavingId] = useState(null);

  const save = async (roundId) => {
    setSavingId(roundId);
    try {
      // Sent without a timezone: the server reads it as UK time.
      await api.setRoundDeadline(roundId, values[roundId] || null);
      showToast(values[roundId] ? 'Deadline saved' : 'Deadline removed: picks lock at each match start');
      onSaved?.();
    } catch (err) { showToast('Error: ' + err.message); }
    setSavingId(null);
  };

  const saveFormat = async (eventId, format) => {
    try {
      await api.setEventFormat(eventId, format);
      showToast(format === 'one_set' ? 'Set to one set per match' : 'Set to best of three');
      onSaved?.();
    } catch (err) { showToast('Error: ' + err.message); }
  };

  return (
    <div style={{ marginTop: 24, paddingTop: 18, borderTop: '1px solid var(--border)' }}>
      <h3 style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>Match format</h3>
      <p style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 12 }}>
        Detected from results once play starts. Set it now if you know it, e.g. Ballycastle plays one set to 10.
      </p>
      {tournamentDetail.events.map(ev => (
        <div key={ev.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <label htmlFor={`format-${ev.id}`} style={{ fontSize: 12, flex: 1, color: 'var(--text-muted)' }}>{ev.name}</label>
          <select id={`format-${ev.id}`} defaultValue={ev.format || 'best_of_3'} onChange={e => saveFormat(ev.id, e.target.value)}
            style={{ padding: '8px 10px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 13 }}>
            <option value="best_of_3">Best of three</option>
            <option value="one_set">One set</option>
          </select>
        </div>
      ))}

      <h3 style={{ fontSize: 15, fontWeight: 600, margin: '20px 0 4px' }}>Round deadlines</h3>
      <p style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 12 }}>
        UK time. Picks lock at the deadline or each match's start time, whichever is first. Leave blank to lock at start times only.
      </p>
      {rounds.map(r => (
        <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <label htmlFor={`deadline-${r.id}`} style={{ fontSize: 12, width: 110, color: 'var(--text-muted)' }}>{r.eventCode} {r.name}</label>
          <input id={`deadline-${r.id}`} type="datetime-local" value={values[r.id] || ''}
            onChange={e => setValues(v => ({ ...v, [r.id]: e.target.value }))}
            style={{ flex: 1, padding: '8px 10px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 13, colorScheme: 'dark' }} />
          <button onClick={() => save(r.id)} disabled={savingId === r.id} style={{
            padding: '8px 12px', borderRadius: 'var(--radius-md)', border: 'none', cursor: 'pointer',
            background: 'var(--accent-glow)', color: 'var(--accent)', fontSize: 12, fontWeight: 600,
          }}>Save</button>
        </div>
      ))}
    </div>
  );
}

ScraperPanel.propTypes = {
  tournaments: PropTypes.arrayOf(tournamentShape).isRequired,
  showToast: PropTypes.func.isRequired,
};

// Import past seasons so ratings and the form guide have history. Runs in the
// background on the server; this card shows progress.
function HistoryImport({ showToast }) {
  const [job, setJob] = useState(null);
  const year = new Date().getFullYear();
  const [seasons, setSeasons] = useState([year - 2, year - 1, year]);

  const load = () => fetch('/api/admin/import-history', { credentials: 'same-origin' }).then(r => r.json()).then(setJob).catch(() => {});
  useEffect(() => {
    load();
    const t = setInterval(() => { if (job?.status === 'running') load(); }, 5000);
    return () => clearInterval(t);
  }, [job?.status]);  

  const start = async () => {
    const res = await fetch('/api/admin/import-history', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seasons, circuit_id: 'ti-ulster' }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return showToast(body.error || 'Could not start the import');
    showToast('Import started. It runs in the background.');
    load();
  };

  const toggle = (y) => setSeasons(s => (s.includes(y) ? s.filter(x => x !== y) : [...s, y].sort()));

  return (
    <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 16, marginBottom: 20 }}>
      <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>Import past seasons</div>
      <p style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 12 }}>
        Pulls finished Ulster senior tournaments from tournamentsoftware so ratings, underdog points and the form guide have history.
        They stay out of the Draws list. Runs once by itself on first deploy; already-imported tournaments are skipped.
      </p>
      <div style={{ display: 'flex', gap: 6, marginBottom: 12 }} role="group" aria-label="Seasons">
        {[year - 3, year - 2, year - 1, year].map(y => (
          <button key={y} type="button" aria-pressed={seasons.includes(y)} onClick={() => toggle(y)} style={{
            flex: 1, padding: '8px 0', borderRadius: 'var(--radius-md)', cursor: 'pointer', fontSize: 12, fontWeight: 600,
            border: `1px solid ${seasons.includes(y) ? 'var(--accent)' : 'var(--border)'}`,
            background: seasons.includes(y) ? 'var(--accent-glow)' : 'transparent', color: seasons.includes(y) ? 'var(--accent)' : 'var(--text-muted)',
          }}>{y}</button>
        ))}
      </div>
      <button onClick={start} disabled={job?.status === 'running' || !seasons.length} style={{
        width: '100%', padding: 12, borderRadius: 'var(--radius-md)', border: 'none', cursor: 'pointer', background: 'var(--accent)', color: 'var(--bg)', fontWeight: 700, fontSize: 13,
        opacity: job?.status === 'running' || !seasons.length ? 0.6 : 1,
      }}>{job?.status === 'running' ? 'Importing…' : 'Import selected seasons'}</button>
      {!!job && job.status !== 'idle' && (
        <div role="status" style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 10, lineHeight: 1.6 }}>
          {job.status === 'running' && <>Working on: {job.current || 'starting'}<br /></>}
          {job.status === 'done' && <>Finished {job.finishedAt ? new Date(job.finishedAt).toLocaleString('en-GB') : ''}<br /></>}
          {job.status === 'failed' && <>Stopped: {job.error}<br /></>}
          {job.imported ?? 0} imported · {job.skipped ?? 0} already there · {job.failed ?? 0} failed
        </div>
      )}
    </div>
  );
}

function ScraperPanel({ tournaments, showToast }) {
  const [selectedTournament, setSelectedTournament] = useState('');
  const [tiUrl, setTiUrl] = useState('');
  const [scraping, setScraping] = useState(false);
  const [linking, setLinking] = useState(false);
  const [status, setStatus] = useState(null);
  const [discovered, setDiscovered] = useState([]);
  const [discoverySearch, setDiscoverySearch] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [circuits, setCircuits] = useState([]);

  const loadDiscovered = useCallback(() =>
    fetch(`/api/admin/discovered?user_id=${storedUserId() || ''}`)
      .then(r => r.json()).then(d => setDiscovered(Array.isArray(d) ? d : [])).catch(() => {}), []);

  useEffect(() => {
    fetch(`/api/admin/scraper-status?user_id=${storedUserId() || ''}`).then(r => r.json()).then(setStatus).catch(console.error);
    loadDiscovered();
    fetch('/api/circuits').then(r => r.json()).then(d => setCircuits(Array.isArray(d) ? d : [])).catch(() => {});
  }, [loadDiscovered]);

  const handleLink = async () => {
    if (!selectedTournament || !tiUrl.trim()) return;
    setLinking(true);
    try {
      await fetch('/api/admin/link-ti', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tournament_id: selectedTournament, ti_url: tiUrl.trim(), user_id: storedUserId() }),
      }).then(r => r.json());
      showToast('Tournament linked to Tennis Ireland');
      setTiUrl('');
      fetch(`/api/admin/scraper-status?user_id=${storedUserId() || ''}`).then(r => r.json()).then(setStatus).catch(() => {});
    } catch (err) { alert(err.message); }
    finally { setLinking(false); }
  };

  const handleScrape = async () => {
    if (!selectedTournament) return;
    const t = tournaments.find(t => t.id === selectedTournament);
    const guidMatch = (t?.ti_url || tiUrl).match(/([A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12})/i);
    if (!guidMatch) { alert('No valid TI GUID found. Link the tournament first.'); return; }

    setScraping(true);
    try {
      const result = await fetch('/api/admin/scrape', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tournament_id: selectedTournament, ti_guid: guidMatch[1], user_id: storedUserId() }),
      }).then(r => r.json());

      if (result.success) {
        showToast(`Scraped! ${result.matches} matches imported`);
      } else {
        alert(result.error || 'Scrape failed');
      }
      fetch(`/api/admin/scraper-status?user_id=${storedUserId() || ''}`).then(r => r.json()).then(setStatus).catch(() => {});
    } catch (err) { alert(err.message); }
    finally { setScraping(false); }
  };

  const handleDiscover = async () => {
    setDiscovering(true);
    try {
      const result = await fetch('/api/admin/discover', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: storedUserId() }),
      }).then(r => r.json());
      if (result.success) {
        showToast(result.newCount > 0 ? `Found ${result.newCount} new tournament(s)` : 'No new tournaments found');
        loadDiscovered();
      } else {
        showToast('Discovery failed: ' + (result.error || 'Unknown error'));
      }
    } catch (err) { showToast('Discovery failed: ' + err.message); }
    finally { setDiscovering(false); }
  };

  const handleApprove = async (disc, circuit_id, surface, province) => {
    const result = await fetch(`/api/admin/discovered/${disc.id}/approve`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: storedUserId(), circuit_id, surface, province }),
    }).then(r => r.json());
    if (result.success) {
      showToast('Tournament added. It will be scraped automatically.');
      setDiscovered(prev => prev.filter(d => d.id !== disc.id));
    } else {
      showToast('Failed: ' + (result.error || 'Unknown error'));
    }
  };

  const handleDismiss = async (disc) => {
    await fetch(`/api/admin/discovered/${disc.id}/dismiss`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: storedUserId() }),
    });
    setDiscovered(prev => prev.filter(d => d.id !== disc.id));
  };

  return (
    <div>
      <HistoryImport showToast={showToast} />
      <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 16, marginBottom: 20 }}>
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>How it works</div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>
          1. Find the tournament on ti.tournamentsoftware.com<br />
          2. Copy the URL (contains the tournament GUID)<br />
          3. Select the tournament below and paste the URL<br />
          4. Hit "Scrape Now" to pull the draw automatically<br />
          5. The scraper also runs every 4 hours for linked tournaments
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <label style={labelStyle}>Tournament</label>
        <select aria-label="Tournament" value={selectedTournament} onChange={(e) => setSelectedTournament(e.target.value)} style={selectStyle}>
          <option value="">Select tournament...</option>
          {tournaments.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>

      <div style={{ marginBottom: 16 }}>
        <label style={labelStyle}>TournamentSoftware URL</label>
        <input
          value={tiUrl} onChange={(e) => setTiUrl(e.target.value)}
          placeholder="https://ti.tournamentsoftware.com/tournament/GUID..."
          style={inputStyle2}
        />
        <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
          Paste the full URL from ti.tournamentsoftware.com
        </div>
      </div>

      {!selectedTournament && (
        <div style={{ fontSize: 12, color: 'var(--accent)', marginBottom: 8 }}>
          Choose a tournament above first
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, marginBottom: 24 }}>
        <button onClick={handleLink} disabled={!selectedTournament || !tiUrl.trim() || linking} style={{
          flex: 1, padding: 12, borderRadius: 'var(--radius-lg)', border: 'none',
          cursor: (!selectedTournament || !tiUrl.trim() || linking) ? 'not-allowed' : 'pointer',
          background: 'var(--blue-glow)', color: 'var(--blue)', fontSize: 13, fontWeight: 600,
          opacity: (!selectedTournament || !tiUrl.trim() || linking) ? 0.4 : 1,
        }}>
          {linking ? 'Linking...' : 'Link'}
        </button>
        <button onClick={handleScrape} disabled={!selectedTournament || scraping} style={{
          flex: 2, padding: 12, borderRadius: 'var(--radius-lg)', border: 'none',
          cursor: (!selectedTournament || scraping) ? 'not-allowed' : 'pointer',
          background: scraping ? 'var(--border)' : 'var(--accent)',
          color: scraping ? 'var(--text-dim)' : 'var(--bg)', fontSize: 13, fontWeight: 700,
          opacity: (!selectedTournament || scraping) ? 0.4 : 1,
        }}>
          {scraping ? 'Scraping…' : 'Scrape now'}
        </button>
      </div>

      {/* Linked Tournaments */}
      {status?.linked_tournaments?.length > 0 && (
        <>
          <h3 style={{ fontSize: 13, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 10 }}>Linked Tournaments</h3>
          {status.linked_tournaments.map(t => (
            <div key={t.id} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 12, marginBottom: 8 }}>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>{t.name}</div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', wordBreak: 'break-all', marginBottom: 6 }}>{t.ti_url}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 12 }}>
                <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{plural(t.match_count, 'match', 'matches')}</span>
                <span style={{ color: 'var(--blue)', fontFamily: 'var(--mono)' }}>{t.completed_count} completed</span>
                <button
                  onClick={async () => {
                    const guidMatch = t.ti_url.match(/([A-F0-9]{8}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{12})/i);
                    if (!guidMatch) return;
                    const res = await fetch('/api/admin/scrape', {
                      method: 'POST', headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ tournament_id: t.id, ti_guid: guidMatch[1], user_id: storedUserId() }),
                    }).then(r => r.json());
                    if (res.success) {
                      showToast(`Scraped! ${res.matches} matches imported`);
                      fetch(`/api/admin/scraper-status?user_id=${storedUserId() || ''}`).then(r => r.json()).then(setStatus).catch(() => {});
                    } else {
                      showToast('Scrape failed: ' + (res.error || 'Unknown error'));
                    }
                  }}
                  style={{ marginLeft: 'auto', padding: '4px 10px', borderRadius: 'var(--radius-md)', border: 'none', cursor: 'pointer', background: 'var(--accent)', color: 'var(--bg)', fontSize: 11, fontWeight: 600 }}
                >
                  Scrape
                </button>
              </div>
            </div>
          ))}
        </>
      )}

      {/* Tournament Discovery */}
      <div style={{ marginTop: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <h3 style={{ fontSize: 13, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', margin: 0 }}>
            Auto-Discovery {discovered.length > 0 && <span style={{ background: 'var(--orange)', color: '#000', borderRadius: 'var(--radius-md)', padding: '1px 6px', fontSize: 10, marginLeft: 6 }}>{discovered.length}</span>}
          </h3>
          <button onClick={handleDiscover} disabled={discovering} style={{
            padding: '6px 12px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)',
            background: 'var(--card)', color: discovering ? 'var(--text-dim)' : 'var(--text)',
            fontSize: 12, fontWeight: 600, cursor: discovering ? 'default' : 'pointer',
          }}>
            {discovering ? 'Searching…' : 'Find new tournaments'}
          </button>
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 12, lineHeight: 1.5 }}>
          Searches TI for tournaments not yet in CourtCall. Runs automatically every 24 hours.
        </div>

        {discovered.length > 0 && (
          <input
            value={discoverySearch} onChange={e => setDiscoverySearch(e.target.value)}
            placeholder="Search by name or location..."
            style={{ ...inputStyle2, marginBottom: 16, fontSize: 12, padding: '10px 14px' }}
          />
        )}

        <DiscoveryGroups
          discovered={discovered}
          search={discoverySearch}
          circuits={circuits}
          onApprove={handleApprove}
          onDismiss={handleDismiss}
        />
      </div>
    </div>
  );
}

const CIRCUIT_LABELS = {
  'ti-ulster':   { label: 'Ulster', },
  'ti-leinster': { label: 'Leinster', },
  'ti-munster':  { label: 'Munster', },
  'bucs-tennis': { label: 'BUCS', },
};

const discoveredShape = PropTypes.shape({
  id: PropTypes.string.isRequired,
  name: PropTypes.string.isRequired,
  location: PropTypes.string,
  start_date: PropTypes.string,
  suggested_circuit_id: PropTypes.string,
});

const circuitShape = PropTypes.shape({
  id: PropTypes.string.isRequired,
  name: PropTypes.string.isRequired,
});

DiscoveryGroups.propTypes = {
  discovered: PropTypes.arrayOf(discoveredShape).isRequired,
  search: PropTypes.string.isRequired,
  circuits: PropTypes.arrayOf(circuitShape).isRequired,
  /** Called with (disc, circuit_id, surface, province) */
  onApprove: PropTypes.func.isRequired,
  onDismiss: PropTypes.func.isRequired,
};

function DiscoveryGroups({ discovered, search, circuits, onApprove, onDismiss }) {
  const q = search.toLowerCase();
  const filtered = discovered.filter(d =>
    !q || d.name.toLowerCase().includes(q) || (d.location || '').toLowerCase().includes(q)
  );

  if (filtered.length === 0) {
    return <div style={{ fontSize: 12, color: 'var(--text-dim)', padding: '12px 0' }}>
      {discovered.length === 0 ? 'No pending discoveries' : 'No results for that search'}
    </div>;
  }

  // Group by suggested_circuit_id, sorted by start_date within each group
  const parseDiscDate = (d) => {
    if (!d.start_date) return Infinity;
    const dt = new Date(d.start_date);
    return isNaN(dt) ? Infinity : dt.getTime();
  };
  const groups = {};
  for (const d of filtered) {
    const key = d.suggested_circuit_id || '__none__';
    if (!groups[key]) groups[key] = [];
    groups[key].push(d);
  }
  for (const key of Object.keys(groups)) {
    groups[key].sort((a, b) => parseDiscDate(a) - parseDiscDate(b));
  }

  // Ordered: known circuits first, then unassigned
  const knownCircuits = Object.keys(CIRCUIT_LABELS);
  const order = [...knownCircuits.filter(k => groups[k]), ...(groups['__none__'] ? ['__none__'] : [])];

  return (
    <>
      {order.map(key => {
        const items = groups[key];
        const meta = CIRCUIT_LABELS[key];
        return (
          <div key={key} style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
              {meta ? meta.label : 'Unassigned'} <span style={{ fontWeight: 400 }}>({items.length})</span>
            </div>
            {items.map(disc => (
              <DiscoveryItem key={disc.id} disc={disc} circuits={circuits} onApprove={onApprove} onDismiss={onDismiss} />
            ))}
          </div>
        );
      })}
    </>
  );
}

DiscoveryItem.propTypes = {
  disc: discoveredShape.isRequired,
  circuits: PropTypes.arrayOf(circuitShape).isRequired,
  /** Called with (disc, circuit_id, surface, province) */
  onApprove: PropTypes.func.isRequired,
  onDismiss: PropTypes.func.isRequired,
};

function DiscoveryItem({ disc, circuits, onApprove, onDismiss }) {
  const [expanded, setExpanded] = useState(false);
  const [circuit_id, setCircuitId] = useState(disc.suggested_circuit_id || '');
  const [surface, setSurface] = useState('Hard');
  const [province, setProvince] = useState(() => {
    const cid = disc.suggested_circuit_id;
    if (cid === 'ti-ulster') return 'Ulster';
    if (cid === 'ti-leinster') return 'Leinster';
    if (cid === 'ti-munster') return 'Munster';
    return 'Ulster';
  });
  const [saving, setSaving] = useState(false);

  const doApprove = async () => {
    setSaving(true);
    await onApprove(disc, circuit_id || null, surface, province);
    setSaving(false);
  };

  return (
    <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 12, marginBottom: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 2 }}>{disc.name}</div>
          {!!disc.location && <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 2 }}>{disc.location}</div>}
          {!!disc.start_date && <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{disc.start_date}</div>}
        </div>
        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
          <button onClick={() => setExpanded(e => !e)} style={{
            padding: '5px 10px', borderRadius: 'var(--radius-md)', border: '1px solid var(--accent)',
            background: 'var(--accent-glow)', color: 'var(--accent)', fontSize: 11, fontWeight: 600, cursor: 'pointer',
          }}>
            {expanded ? 'Cancel' : 'Approve'}
          </button>
          <button onClick={() => onDismiss(disc)} style={{
            padding: '5px 10px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)',
            background: 'transparent', color: 'var(--text-dim)', fontSize: 11, cursor: 'pointer',
          }}>
            ✕
          </button>
        </div>
      </div>

      {!!expanded && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
          <div style={{ marginBottom: 10 }}>
            <label style={labelStyle}>Circuit</label>
            <select aria-label="Circuit" value={circuit_id} onChange={e => setCircuitId(e.target.value)} style={{ ...selectStyle, marginTop: 4, fontSize: 12 }}>
              <option value="">None / assign later</option>
              {circuits.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
            <div style={{ flex: 1 }}>
              <label style={labelStyle}>Surface</label>
              <select aria-label="Surface" value={surface} onChange={e => setSurface(e.target.value)} style={{ ...selectStyle, marginTop: 4, fontSize: 12 }}>
                {['Hard', 'Grass', 'Artificial Grass', 'Clay'].map(s => <option key={s}>{s}</option>)}
              </select>
            </div>
            <div style={{ flex: 1 }}>
              <label style={labelStyle}>Province</label>
              <select aria-label="Province" value={province} onChange={e => setProvince(e.target.value)} style={{ ...selectStyle, marginTop: 4, fontSize: 12 }}>
                {['Ulster', 'Leinster', 'Munster', 'Connacht'].map(p => <option key={p}>{p}</option>)}
              </select>
            </div>
          </div>
          <button onClick={doApprove} disabled={saving} style={{
            width: '100%', padding: '10px', borderRadius: 'var(--radius-md)', border: 'none', cursor: saving ? 'default' : 'pointer',
            background: 'var(--accent)',
            color: 'var(--bg)', fontWeight: 700, fontSize: 13, opacity: saving ? 0.6 : 1,
          }}>
            {saving ? 'Adding...' : 'Add to CourtCall'}
          </button>
        </div>
      )}
    </div>
  );
}

UsersPanel.propTypes = {
  showToast: PropTypes.func.isRequired,
};

function UsersPanel({ showToast }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [confirmReset, setConfirmReset] = useState(null); // user id awaiting a second tap
  const [issued, setIssued] = useState(null); // { username, temp_pin }

  const resetPin = async (user) => {
    if (confirmReset !== user.id) { setConfirmReset(user.id); return; }
    setConfirmReset(null);
    try { setIssued(await api.resetPin(user.id)); }
    catch (e) { showToast(e.message || "Couldn't reset the PIN"); }
  };
  const shown = users.filter(u => !query.trim() || `${u.display_name} ${u.username}`.toLowerCase().includes(query.trim().toLowerCase()));


  useEffect(() => {
    fetch(`/api/admin/users?user_id=${storedUserId()}`)
      .then(r => r.json())
      .then(d => { setUsers(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  const toggleAdmin = (user) => {
    const newVal = !user.is_admin;
    fetch(`/api/admin/users/${user.id}/set-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: storedUserId(), admin: newVal }),
    })
      .then(r => r.json())
      .then(d => {
        if (d.success) {
          setUsers(prev => prev.map(u => u.id === user.id ? { ...u, is_admin: newVal } : u));
          showToast(`${user.username} is ${newVal ? 'now an admin' : 'no longer an admin'}`);
        }
      })
      .catch(() => showToast('Failed to update admin status'));
  };

  if (loading) return <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>Loading users...</div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {!!issued && (
        <div role="status" style={{ background: 'var(--accent-glow)', border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)', borderRadius: 'var(--radius-lg)', padding: 16, marginBottom: 8 }}>
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>One-time PIN for <strong style={{ color: 'var(--text)' }}>@{issued.username}</strong></div>
          <div style={{ fontSize: 32, fontWeight: 700, fontFamily: 'var(--mono)', letterSpacing: 6, color: 'var(--accent)', margin: '6px 0' }}>{issued.temp_pin}</div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>
            Send it to them privately. They sign in with it once and then choose their own PIN. It isn't shown again.
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button onClick={() => { navigator.clipboard?.writeText(issued.temp_pin).then(() => showToast('PIN copied')).catch(() => {}); }} style={smallBtn}>Copy</button>
            <button onClick={() => setIssued(null)} style={{ ...smallBtn, background: 'transparent', color: 'var(--text-muted)' }}>Done</button>
          </div>
        </div>
      )}
      <label htmlFor="player-search" style={{ ...labelStyle, display: 'block' }}>Find a player</label>
      <input id="player-search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Name or username" style={{ ...inputStyle2, marginTop: 0, marginBottom: 4 }} autoCapitalize="off" autoCorrect="off" />
      <p style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>{shown.length} of {users.length} players</p>
      {shown.map(user => (
        <div key={user.id} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '12px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 22 }}>{user.avatar}</span>
            <div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{user.display_name}</div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>@{user.username}</div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <button onClick={() => resetPin(user)} onBlur={() => setConfirmReset(c => (c === user.id ? null : c))} style={{
              ...smallBtn, background: confirmReset === user.id ? 'var(--orange-glow)' : 'transparent',
              border: `1px solid ${confirmReset === user.id ? 'var(--orange)' : 'var(--border)'}`,
              color: confirmReset === user.id ? 'var(--orange)' : 'var(--text-muted)',
            }}>
              {confirmReset === user.id ? 'Tap again to reset' : 'Reset PIN'}
            </button>
            {!!user.is_admin && <span style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 600, background: 'var(--accent-glow)', padding: '2px 8px', borderRadius: 'var(--radius-sm)' }}>Admin</span>}
            <button
              onClick={() => toggleAdmin(user)}
              disabled={user.is_env_admin}
              title={user.is_env_admin ? 'Set via environment variable' : ''}
              style={{
                padding: '0 12px', minHeight: 44, borderRadius: 'var(--radius-md)', fontSize: 12, fontWeight: 600, cursor: user.is_env_admin ? 'not-allowed' : 'pointer',
                border: `1px solid ${user.is_admin ? 'var(--red)' : 'var(--accent)'}`,
                background: user.is_admin ? 'var(--red-glow)' : 'var(--accent-glow)',
                color: user.is_admin ? 'var(--red)' : 'var(--accent)',
                opacity: user.is_env_admin ? 0.5 : 1,
              }}
            >
              {user.is_admin ? 'Revoke Admin' : 'Make Admin'}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

const smallBtn = { padding: '0 12px', minHeight: 44, borderRadius: 'var(--radius-md)', fontSize: 12, fontWeight: 600, cursor: 'pointer', border: 'none', background: 'var(--accent)', color: 'var(--bg)' };

BucsPanel.propTypes = {
  showToast: PropTypes.func.isRequired,
};

// BUCS university team tennis: which season, last import, import now.
function BucsPanel({ showToast }) {
  const [data, setData] = useState(null);
  const [seasonUrl, setSeasonUrl] = useState('');
  const load = () => api.bucsStatus().then(setData).catch(e => showToast(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const running = data?.status?.state === 'running';
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async (e) => {
    e?.preventDefault();
    try { await api.bucsImport(seasonUrl.trim() || undefined); setSeasonUrl(''); showToast('Importing BUCS fixtures…'); load(); }
    catch (err) { showToast(err.message); }
  };

  if (!data) return <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>Loading…</div>;
  const st = data.status || {};
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 6 }}>BUCS university tennis</div>
        <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.6 }}>
          Team leagues from BUCS Play, one tournament per region. Updated every 6 hours while the season runs.<br />
          Season: <a href={data.url} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>{data.community.slug}</a><br />
          Last import: <strong style={{ color: 'var(--text)' }}>
            {running ? `running${st.progress ? ` (${st.progress.done}/${st.progress.total})` : ''}…`
              : st.state === 'failed' ? <span style={{ color: 'var(--red)' }}>failed: {st.error}</span>
              : st.summary ? `${when(st.finished_at)} · ${st.summary.ties} ties in ${st.summary.leagues} leagues${st.summary.cups ? `, ${st.summary.cups} cups` : ''}` : 'never'}
          </strong>
          {st.summary?.errors?.length > 0 && <div style={{ color: 'var(--orange)', fontSize: 12 }}>{st.summary.errors.length} league(s) failed: {st.summary.errors.slice(0, 2).join('; ')}</div>}
        </div>
        <button onClick={start} disabled={running} style={{ ...smallBtn, marginTop: 12, minHeight: 44, padding: '0 16px', opacity: running ? 0.6 : 1 }}>
          {running ? 'Importing…' : 'Import now'}
        </button>
      </div>
      {data.tournaments.length > 0 && (
        <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.7 }}>
          {data.tournaments.map(t => <div key={t.id}>{t.name} <span style={{ color: 'var(--text-dim)' }}>· {t.status}</span></div>)}
        </div>
      )}
      <form onSubmit={start} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 16 }}>
        <label htmlFor="bucs-season" style={{ ...labelStyle, display: 'block' }}>New season</label>
        <div style={{ fontSize: 12, color: 'var(--text-dim)', margin: '4px 0 0', lineHeight: 1.5 }}>
          Each September BUCS starts a new season page. Paste the address of any BUCS tennis page from it (a league table is fine), then import.
        </div>
        <input id="bucs-season" value={seasonUrl} onChange={e => setSeasonUrl(e.target.value)} placeholder="https://bucs.playwaze.com/bucs-tennis-27-28/…" style={inputStyle2} autoCapitalize="off" autoCorrect="off" inputMode="url" />
        <button type="submit" disabled={!seasonUrl.trim() || running} style={{ ...smallBtn, marginTop: 10, opacity: !seasonUrl.trim() || running ? 0.5 : 1 }}>Switch season and import</button>
      </form>
    </div>
  );
}

BackupsPanel.propTypes = {
  showToast: PropTypes.func.isRequired,
};

// Copies of the database: when they were made, a manual one, and downloads.
function BackupsPanel({ showToast }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.listBackups().then(setData).catch(e => showToast(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const makeNow = async () => {
    setBusy(true);
    try { const made = await api.makeBackup(); showToast(`Backed up (${Math.round(made.bytes / 1024)} KB)`); await load(); }
    catch (e) { showToast(e.message || 'Backup failed'); }
    setBusy(false);
  };

  if (!data) return <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>Loading backups…</div>;
  const st = data.status || {};
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 16 }}>
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 6 }}>Automatic backups</div>
        <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.6 }}>
          Daily, and before every deploy. The newest 14 are kept.<br />
          Last backup: <strong style={{ color: 'var(--text)' }}>{when(st.last_backup)}</strong><br />
          Off-site copy: {data.offsite
            ? (st.last_upload_error
              ? <strong style={{ color: 'var(--red)' }}>failing ({st.last_upload_error})</strong>
              : <strong style={{ color: 'var(--accent)' }}>on, last {when(st.last_upload)}</strong>)
            : <strong style={{ color: 'var(--orange)' }}>off</strong>}
        </div>
        {!data.offsite && (
          <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 8, lineHeight: 1.5 }}>
            These copies sit on the same disk as the database. To survive losing it, set the BACKUP_S3_* settings (see README), or download a copy now and then.
          </div>
        )}
        <button onClick={makeNow} disabled={busy} style={{ ...smallBtn, marginTop: 12, minHeight: 44, padding: '0 16px', opacity: busy ? 0.6 : 1 }}>
          {busy ? 'Backing up…' : 'Back up now'}
        </button>
      </div>
      {data.backups.map(b => (
        <div key={b.name} style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '10px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{when(b.created_at)} <span style={{ color: 'var(--text-dim)', fontWeight: 400 }}>· {b.name.match(/-([a-z]+)\.db/)?.[1]}</span></div>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{Math.round(b.bytes / 1024)} KB</div>
          </div>
          <a href={`/api/admin/backups/${b.name}`} download style={{ ...smallBtn, display: 'inline-flex', alignItems: 'center', background: 'transparent', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>Download</a>
        </div>
      ))}
      {data.backups.length === 0 && <div style={{ fontSize: 13, color: 'var(--text-dim)', textAlign: 'center', padding: 20 }}>No backups yet.</div>}
      <div style={{ fontSize: 12, color: 'var(--text-dim)', lineHeight: 1.5 }}>
        To restore one, set RESTORE_BACKUP to its file name on Railway and redeploy. The current database is kept beside it.
      </div>
    </div>
  );
}

const labelStyle = { fontSize: 12, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' };
const inputStyle2 = { width: '100%', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 13, outline: 'none', marginTop: 8 };
const selectStyle = { width: '100%', padding: '12px 14px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none', marginTop: 8, appearance: 'auto' };
