import PropTypes from 'prop-types';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../utils/api';
import { winnerFirst } from '../utils/shareCard';
import QrCode from '../components/QrCode';

const REFRESH_MS = 30_000;
const TZ = 'Europe/London';

const clock = (d) => d.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

/** "14:30" for today, "Sat 14:30" for another day; tournamentsoftware times are local, no zone. */
function startTime(value, now) {
  if (!value) return null;
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  const today = now.toLocaleDateString('en-CA', { timeZone: TZ });
  const time = `${m[4]}:${m[5]}`;
  if (`${m[1]}-${m[2]}-${m[3]}` === today) return time;
  const day = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
  return `${day} ${time}`;
}

const seed = (s) => (s ? <span className="tv-seed">[{s}]</span> : null);

function Split({ split, m }) {
  if (!split) return null;
  const total = split.p1 + split.p2 + (split.draw || 0);
  if (!total) return <div className="tv-split-empty">No picks from the league</div>;
  const pct = (n) => Math.round((n / total) * 100);
  return (
    <div className="tv-split" aria-label={`League picks: ${split.p1} for ${m.player1_name}, ${split.p2} for ${m.player2_name}${split.draw ? `, ${split.draw} for a draw` : ''}`}>
      <div className="tv-split-bar">
        <span style={{ width: `${pct(split.p1)}%` }} className="tv-split-p1" />
        {split.draw ? <span style={{ width: `${pct(split.draw)}%` }} className="tv-split-draw" /> : null}
        <span style={{ width: `${pct(split.p2)}%` }} className="tv-split-p2" />
      </div>
      <div className="tv-split-labels">
        <span>{pct(split.p1)}%</span>
        {split.draw ? <span>{pct(split.draw)}% draw</span> : null}
        <span>{pct(split.p2)}%</span>
      </div>
    </div>
  );
}
Split.propTypes = { split: PropTypes.object, m: PropTypes.object.isRequired };

function UpNext({ m, now }) {
  const live = m.status === 'in_progress';
  const when = live ? null : startTime(m.scheduled_time, now);
  return (
    <li className={`tv-match${live ? ' tv-live' : ''}`}>
      <div className="tv-match-meta">
        {live ? <span className="tv-pill tv-pill-live">● On court</span> : when ? <span className="tv-pill">{when}</span> : null}
        <span>{m.event} · {m.round}</span>
      </div>
      <div className="tv-match-players">
        <span>{m.player1_name}{seed(m.player1_seed)}</span>
        <span className="tv-vs">v</span>
        <span>{m.player2_name}{seed(m.player2_seed)}</span>
      </div>
      {m.split ? <Split split={m.split} m={m} /> : <div className="tv-split-empty">Picks open in the app</div>}
    </li>
  );
}
UpNext.propTypes = { m: PropTypes.object.isRequired, now: PropTypes.instanceOf(Date).isRequired };

function Result({ m }) {
  const draw = m.winner_name === 'Draw';
  const p1Won = m.winner_name === m.player1_name;
  const loser = p1Won ? m.player2_name : m.player1_name;
  const score = m.score && !draw ? winnerFirst(m.score, p1Won) : m.score; // winner's games (or rubbers) first
  const picks = m.split ? m.split.p1 + m.split.p2 + (m.split.draw || 0) : 0;
  return (
    <li className="tv-result">
      <div className="tv-match-meta"><span>{m.event} · {m.round}</span></div>
      <div className="tv-result-line">
        {draw
          ? <span><strong>{m.player1_name}</strong> drew with <strong>{m.player2_name}</strong></span>
          : <span><strong className="tv-winner">{m.winner_name}</strong> beat {loser}</span>}
        {score ? <span className="tv-score">{score}</span> : null}
      </div>
      {picks ? <div className="tv-called">{m.called} of {picks} called it{m.called === 0 ? ' 😱' : m.called === picks ? ' ✅' : ''}</div> : null}
    </li>
  );
}
Result.propTypes = { m: PropTypes.object.isRequired };

/**
 * A TV can't scroll: in each column, hide whatever doesn't fit whole (rather than show half a row),
 * and a heading whose list has nothing left to show.
 */
function useFitColumns(root, deps) {
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    const fit = () => {
      if (getComputedStyle(el).overflow !== 'hidden') return; // portrait/phone layout scrolls instead
      for (const col of el.querySelectorAll('.tv-col')) {
        const bottom = col.getBoundingClientRect().bottom;
        for (const item of col.querySelectorAll('li, h2, p')) { item.style.visibility = ''; item.removeAttribute('aria-hidden'); }
        for (const item of col.querySelectorAll('li, h2')) {
          if (item.getBoundingClientRect().bottom > bottom + 0.5) { item.style.visibility = 'hidden'; item.setAttribute('aria-hidden', 'true'); }
        }
        for (const h of col.querySelectorAll('h2')) {
          const list = h.nextElementSibling;
          if (list && (list.tagName === 'OL' || list.tagName === 'UL') && ![...list.children].some(li => li.style.visibility !== 'hidden')) {
            h.style.visibility = 'hidden'; h.setAttribute('aria-hidden', 'true');
          }
        }
      }
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

export default function TvBoard() {
  const token = decodeURIComponent(window.location.pathname.replace(/^\/tv\//, '').split('/')[0] || '');
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(null); // 'gone' when the link was switched off
  const [stale, setStale] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const root = useRef(null);

  const load = useCallback(async () => {
    try {
      const data = await api.tvBoard(token);
      setBoard(data);
      setStale(false);
      setError(null);
    } catch (e) {
      if (e.status === 404) setError('gone');
      else setStale(true); // keep showing the last board; try again next round
    }
  }, [token]);

  useEffect(() => {
    load();
    const poll = setInterval(load, REFRESH_MS);
    const tick = setInterval(() => setNow(new Date()), 15_000);
    return () => { clearInterval(poll); clearInterval(tick); };
  }, [load]);

  // Keep the screen awake while the board is showing (where the browser allows it).
  useEffect(() => {
    let lock = null;
    const grab = async () => {
      try { if ('wakeLock' in navigator && document.visibilityState === 'visible') lock = await navigator.wakeLock.request('screen'); } catch { /* not allowed here */ }
    };
    grab();
    document.addEventListener('visibilitychange', grab);
    return () => { document.removeEventListener('visibilitychange', grab); lock?.release?.().catch(() => {}); };
  }, []);

  useFitColumns(root, [board]);

  useEffect(() => { document.title = board ? `${board.league.name} · CourtCall TV` : 'CourtCall TV'; }, [board]);

  const fullscreen = () => {
    const el = root.current;
    if (!document.fullscreenElement && el?.requestFullscreen) el.requestFullscreen().catch(() => {});
    else if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
  };

  if (error === 'gone') {
    return (
      <main className="tv tv-message">
        <h1>📺 This TV link has been switched off</h1>
        <p>Ask the league owner for the new link: League → Clubhouse TV.</p>
      </main>
    );
  }
  if (!board) return <main className="tv tv-message" aria-busy="true"><p>Loading the board…</p></main>;

  const joinUrl = `${window.location.origin}/leagues/join?code=${board.join_code}`;
  const leader = board.leaderboard[0];

  return (
    <main className="tv" ref={root}>
      <header className="tv-head">
        <div className="tv-brand">🎾 <span>Court</span>Call</div>
        <div className="tv-title">
          <h1>{board.league.name}</h1>
          {board.tournaments.length ? <p>{board.tournaments.join(' · ')}</p> : null}
        </div>
        <div className="tv-clock" aria-label={`Time ${clock(now)}`}>
          {stale ? <span className="tv-stale" title="Reconnecting">●</span> : null}
          {clock(now)}
          <button type="button" className="tv-fs" onClick={fullscreen} aria-label="Full screen">⛶</button>
        </div>
      </header>

      <section className="tv-col tv-table" aria-labelledby="tv-table-h">
        <h2 id="tv-table-h">The table</h2>
        {board.leaderboard.length ? (
          <ol className="tv-rows">
            {board.leaderboard.slice(0, 10).map((r) => (
              <li key={`${r.rank}-${r.display_name}`} className={r.rank === 1 && leader.total_points > 0 ? 'tv-row tv-row-top' : 'tv-row'}>
                <span className="tv-rank">{r.rank === 1 && leader.total_points > 0 ? '👑' : r.rank}</span>
                <span className="tv-name">{r.avatar ? `${r.avatar} ` : ''}{r.display_name}</span>
                {r.streak >= 3 ? <span className="tv-streak" aria-label={`${r.streak} right in a row`}>🔥{r.streak}</span> : null}
                <span className="tv-pts">{r.total_points}</span>
              </li>
            ))}
          </ol>
        ) : <p className="tv-empty">No one in the league yet: scan the code to be first.</p>}
      </section>

      <section className="tv-col" aria-labelledby="tv-next-h">
        <h2 id="tv-next-h">On court and up next</h2>
        {board.up_next.length
          ? <ul className="tv-list">{board.up_next.map(m => <UpNext key={m.id} m={m} now={now} />)}</ul>
          : <p className="tv-empty">Nothing scheduled right now.</p>}
      </section>

      <section className="tv-col" aria-labelledby="tv-res-h">
        <h2 id="tv-res-h">Latest results</h2>
        {board.results.length
          ? <ul className="tv-list">{board.results.slice(0, board.big_calls.length ? 3 : 5).map(m => <Result key={m.id} m={m} />)}</ul>
          : <p className="tv-empty">Results land here as they come in.</p>}

        {board.big_calls.length ? (
          <>
            <h2 className="tv-h2-gap">Calls of the week</h2>
            <ul className="tv-list">
              {board.big_calls.slice(0, 2).map((c, i) => (
                <li key={i} className="tv-call">
                  <span className="tv-call-pts">+{c.points}</span>
                  <span><strong>{c.display_name}</strong> backed {c.backed} over {c.against}{c.underdog ? <span className="tv-pill tv-pill-dog">underdog</span> : null}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      <aside className="tv-join" aria-label="Join the league">
        <QrCode value={joinUrl} size="100%" label={`QR code to join ${board.league.name}`} />
        <div className="tv-join-text">
          <strong>Scan to join</strong>
          <span>or enter code</span>
          <span className="tv-code">{board.join_code}</span>
          <span className="tv-join-small">Pick the winners. Underdogs pay more.</span>
        </div>
      </aside>
    </main>
  );
}
