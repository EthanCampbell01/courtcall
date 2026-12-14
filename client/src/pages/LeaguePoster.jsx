import { useEffect, useState } from 'react';
import { api } from '../utils/api';
import QrCode from '../components/QrCode';

/**
 * An A4 poster for the club noticeboard: scan the code, land in the league.
 * A page of its own (no app header or tab bar), so printing it prints only the poster.
 */
export default function LeaguePoster() {
  const id = decodeURIComponent(window.location.pathname.split('/')[2] || '');
  const [league, setLeague] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.getLeague(id).then(setLeague).catch(e => setError(e.status === 401 ? 'Sign in to CourtCall first, then open the poster from your league.' : e.message));
  }, [id]);

  useEffect(() => { document.title = league ? `${league.name} poster · CourtCall` : 'Poster · CourtCall'; }, [league]);

  if (error) {
    return (
      <main className="poster-screen">
        <p role="alert" className="poster-error">{error}</p>
        <a href="/leagues" className="poster-back">← Your leagues</a>
      </main>
    );
  }
  if (!league) return <main className="poster-screen" aria-busy="true" />;

  const host = window.location.host;
  const joinUrl = `${window.location.origin}/leagues/join?code=${league.invite_code}`;
  const where = league.tournament_name || 'every tournament this season';

  return (
    <main className="poster-screen">
      <div className="poster-toolbar">
        <a href={`/leagues/${league.id}`} className="poster-back">← Back to the league</a>
        <button type="button" className="poster-print" onClick={() => window.print()}>🖨️ Print or save as PDF</button>
      </div>
      <p className="poster-hint">A4, portrait. Pin it by the court sheets or the bar.</p>

      <article className="poster" aria-label={`Poster for ${league.name}`}>
        <div className="poster-brand">🎾 <span>Court</span>Call</div>
        <h1 className="poster-headline">Think you can<br />call it?</h1>
        <p className="poster-sub">
          Join <strong>{league.name}</strong> and pick the winners at {where}.
          Back the underdogs, beat your mates, top the table.
        </p>

        <div className="poster-qr">
          <QrCode value={joinUrl} size="100%" label={`QR code to join ${league.name}`} />
        </div>
        <p className="poster-scan">Scan with your phone camera</p>
        <p className="poster-or">or go to <strong>{host}</strong> and enter code</p>
        <p className="poster-code">{league.invite_code}</p>

        <ol className="poster-steps">
          <li><strong>Scan</strong> and pick a name and a 4-digit PIN.</li>
          <li><strong>Pick</strong> who wins each match before it starts. Underdogs pay more.</li>
          <li><strong>Watch</strong> the table move as the results come in.</li>
        </ol>
        {league.buy_in > 0 ? null : <p className="poster-foot">Free to play. Just bragging rights.</p>}
      </article>
    </main>
  );
}
