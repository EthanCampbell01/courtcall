import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import ReactionBar from './ReactionBar';
import { plural } from '../utils/plural';
import { resultCard, shareImage, winnerFirst } from '../utils/shareCard';

// "Today", "Yesterday", or "Sat 14 Dec", in the viewer's time zone.
function dayLabel(iso, now) {
  const d = new Date(iso);
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function timeLabel(iso, now) {
  const mins = Math.round((now - new Date(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 60 * 12) return `${Math.round(mins / 60)}h ago`;
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

const card = { background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, padding: '12px 14px' };
const meta = { fontSize: 11, color: 'var(--text-dim)', marginTop: 3 };
const nameLink = { color: 'inherit', textDecoration: 'none', fontWeight: 600 };

function Name({ p, meId }) {
  if (p.user_id === meId) return <span style={{ ...nameLink, color: 'var(--accent)' }}>You</span>;
  if (!p.username) return <span style={nameLink}>{p.display_name}</span>;
  return <Link to={`/u/${p.username}`} style={nameLink}>{p.display_name}</Link>;
}

// "You, Ciara and Paddy" / "Ciara, Paddy and 4 others", with you first.
function Names({ players, meId, max = 2 }) {
  const list = [...players].sort((a, b) => (b.user_id === meId) - (a.user_id === meId));
  const shown = list.length > max + 1 ? list.slice(0, max) : list;
  const rest = list.length - shown.length;
  const parts = shown.map(p => <Name key={p.user_id} p={p} meId={meId} />);
  if (rest) parts.push(<span key="rest">{plural(rest, 'other')}</span>);
  return parts.map((part, i) => (
    <Fragment key={i}>{i === 0 ? '' : i === parts.length - 1 ? ' and ' : ', '}{part}</Fragment>
  ));
}

function Faces({ players }) {
  return (
    <span aria-hidden="true" style={{ display: 'flex', flexShrink: 0 }}>
      {players.slice(0, 3).map((p, i) => (
        <span key={p.user_id} style={{
          width: 26, height: 26, borderRadius: '50%', background: 'var(--bg-raised)', border: '2px solid var(--card)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, marginLeft: i ? -9 : 0,
        }}>{p.avatar || '🎾'}</span>
      ))}
    </span>
  );
}

function where(item) {
  return [item.event_name || item.event_code, item.round_name].filter(Boolean).join(' · ');
}

function Joined({ item, meId, now }) {
  const onlyOwner = item.players.length === 1 && item.players[0].is_owner;
  return (
    <div style={{ ...card, background: 'transparent', borderStyle: 'dashed', display: 'flex', gap: 10, alignItems: 'center' }}>
      <Faces players={item.players} />
      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
        <Names players={item.players} meId={meId} /> {onlyOwner ? 'started the league 🏁' : `joined 👋`}
        <div style={meta}>{timeLabel(item.at, now)}</div>
      </div>
    </div>
  );
}

function Picks({ item, meId, now }) {
  const total = item.backed.reduce((s, b) => s + b.n, 0);
  return (
    <div style={card}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <Faces players={item.players} />
        <div style={{ fontSize: 13, minWidth: 0 }}>
          <Names players={item.players} meId={meId} /> {item.players.length === 1 && item.players[0].user_id !== meId ? 'is' : 'are'} in for {where(item) || 'this round'}
          <div style={meta}>{plural(item.count, 'pick')} · {timeLabel(item.at, now)}</div>
        </div>
      </div>
      {item.is_hidden
        ? <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 8 }}>🔒 Who they backed shows when play starts</div>
        : total > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 4 }}>The league is backing</div>
            {item.backed.map(b => (
              <div key={b.name} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginTop: 3 }}>
                <span style={{ flex: '0 0 42%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name}</span>
                <span style={{ flex: 1, height: 6, borderRadius: 3, background: 'var(--bg-raised)', overflow: 'hidden' }}>
                  <span style={{ display: 'block', height: '100%', width: `${(b.n / total) * 100}%`, background: 'var(--accent)' }} />
                </span>
                <span style={{ fontFamily: 'var(--mono)', color: 'var(--text-muted)', minWidth: 16, textAlign: 'right' }}>{b.n}</span>
              </div>
            ))}
            {item.open > 0 && <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 6 }}>🔒 {plural(item.open, 'more pick')} shown when their matches start</div>}
          </div>
        )}
    </div>
  );
}

function Chip({ p, meId, tone, faded }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 9px 3px 5px', borderRadius: 999,
      background: faded ? 'transparent' : 'var(--bg-raised)', border: '1px solid var(--border)', fontSize: 12,
      color: faded ? 'var(--text-dim)' : 'var(--text)',
    }}>
      <span aria-hidden="true">{p.avatar || '🎾'}</span>
      <Name p={p} meId={meId} />
      {p.points > 0 && <span style={{ fontFamily: 'var(--mono)', fontWeight: 700, color: tone }}>+{p.points}</span>}
    </span>
  );
}

function ShareCall({ item, mine }) {
  const [busy, setBusy] = useState(false);
  const share = async () => {
    setBusy(true);
    try {
      const blob = await resultCard({
        tournament: item.tournament_name, round: item.round_name, points: mine.points, correct: true, upset: mine.upset,
        ...(item.draw
          ? { winner: item.player1_name, loser: item.player2_name, verb: 'drew with', score: item.score }
          : { winner: item.winner_name, loser: item.loser_name, score: winnerFirst(item.score, item.winner_is_p1) }),
      });
      await shareImage(blob, 'courtcall-call.png', mine.upset ? 'Called the upset on CourtCall 🐶' : 'Called it on CourtCall 🎾');
    } finally { setBusy(false); }
  };
  return (
    <button type="button" onClick={share} disabled={busy} style={{
      minHeight: 44, padding: '0 14px', borderRadius: 999, border: `1px solid ${mine.upset ? 'var(--gold)' : 'var(--border)'}`,
      background: 'transparent', color: mine.upset ? 'var(--gold)' : 'var(--text-muted)', fontSize: 12, fontWeight: 600, cursor: 'pointer',
    }}>{busy ? 'Making card…' : mine.upset ? '📤 Share your upset call' : '📤 Share'}</button>
  );
}

function Result({ item, meId, now, reactions, onReact, onRemove }) {
  const nobody = item.callers.length === 0;
  const mine = item.callers.find(p => p.user_id === meId);
  return (
    <div style={{ ...card, ...(item.upset ? { borderColor: 'var(--gold)', boxShadow: '0 0 18px -8px var(--gold)' } : {}) }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
        <div style={{ fontSize: 14, fontWeight: 600, minWidth: 0 }}>
          {item.draw
            ? <>{item.player1_name} <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>drew with</span> {item.player2_name}</>
            : <>{item.winner_name} <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>beat</span> {item.loser_name}</>}
        </div>
        {!!item.upset && <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.8, color: 'var(--ink, #000)', background: 'var(--gold)', borderRadius: 999, padding: '3px 8px', flexShrink: 0 }}>UPSET 🐶</span>}
      </div>
      <div style={meta}>{[item.score, where(item), timeLabel(item.at, now)].filter(Boolean).join(' · ')}</div>

      <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {item.callers.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: 'var(--accent)', marginRight: 2 }}>Called it</span>
            {item.callers.map(p => <Chip key={p.user_id} p={p} meId={meId} tone={p.upset ? 'var(--gold)' : 'var(--accent)'} />)}
          </div>
        )}
        {item.missed.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: 'var(--text-dim)', marginRight: 2 }}>{nobody ? 'Nobody saw it coming' : 'Missed'}</span>
            {item.missed.map(p => <Chip key={p.user_id} p={p} meId={meId} tone="var(--text-muted)" faded />)}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <ReactionBar predictionId={item.reaction_id} reactions={reactions} currentUserId={meId} onReact={onReact} onRemove={onRemove} />
        {!!mine && <ShareCall item={item} mine={mine} />}
      </div>
    </div>
  );
}

export default function ActivityFeed({ items, user, reactions, onReact, onRemove }) {
  if (!items.length) {
    return (
      <div style={{ textAlign: 'center', padding: 40, color: 'var(--text-muted)' }}>
        <div aria-hidden="true" style={{ fontSize: 40, marginBottom: 12 }}>📢</div>
        <div style={{ fontSize: 14 }}>Nothing yet. Picks, results and upsets show up here as they happen.</div>
      </div>
    );
  }
  const now = new Date();
  let lastDay = null;
  return (
    <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
      {items.map((item, i) => {
        const day = dayLabel(item.at, now);
        const header = day !== lastDay;
        lastDay = day;
        return (
          <li key={item.id} className="fade-in" style={{ animationDelay: `${Math.min(i, 12) * 0.03}s` }}>
            {!!header && <h3 style={{ fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--text-dim)', margin: i ? '12px 0 6px' : '0 0 6px' }}>{day}</h3>}
            {item.kind === 'joined' && <Joined item={item} meId={user.id} now={now} />}
            {item.kind === 'picks' && <Picks item={item} meId={user.id} now={now} />}
            {item.kind === 'result' && (
              <Result item={item} meId={user.id} now={now} reactions={reactions[item.reaction_id] || []} onReact={onReact} onRemove={onRemove} />
            )}
          </li>
        );
      })}
    </ol>
  );
}
