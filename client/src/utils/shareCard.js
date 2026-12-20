// Share cards: 1080x1350 PNGs (fits WhatsApp, Instagram and stories) drawn on a
// canvas in the browser, then handed to the phone's share sheet.

const W = 1080, H = 1350;
const C = {
  bg: 'var(--bg)', card: '#131920', border: '#1E2733', text: 'var(--text)',
  muted: 'var(--text-muted)', dim: 'var(--text-dim)', accent: 'var(--accent)', red: 'var(--red)', gold: 'var(--gold)',
};
const SANS = '"DM Sans Variable", "DM Sans", system-ui, sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, monospace';
const clean = (n) => String(n || '').replace(/\s*\[\d+\]/g, '');

async function canvas() {
  try {
    await Promise.all([
      document.fonts.load(`700 64px ${SANS}`), document.fonts.load(`500 32px ${SANS}`), document.fonts.load(`700 48px ${MONO}`),
    ]);
  } catch { /* fall back to system fonts */ }
  const el = document.createElement('canvas');
  el.width = W; el.height = H;
  const ctx = el.getContext('2d');
  // Background with a faint court outline
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.85, 120, 0, W * 0.85, 120, 700);
  glow.addColorStop(0, 'color-mix(in srgb, var(--accent) 16%, transparent)'); glow.addColorStop(1, 'color-mix(in srgb, var(--accent) 0%, transparent)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'color-mix(in srgb, var(--text) 5%, transparent)'; ctx.lineWidth = 4;
  ctx.strokeRect(90, 330, W - 180, 860);
  ctx.beginPath(); ctx.moveTo(90, 760); ctx.lineTo(W - 90, 760); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W / 2, 330); ctx.lineTo(W / 2, 1190); ctx.stroke();
  // Wordmark
  ctx.fillStyle = C.accent; roundRect(ctx, 90, 90, 72, 72, 18); ctx.fill();
  ctx.fillStyle = C.bg; ctx.font = `700 40px ${SANS}`; ctx.textAlign = 'center'; ctx.fillText('C', 126, 141);
  ctx.textAlign = 'left'; ctx.fillStyle = C.accent; ctx.font = `700 44px ${SANS}`; ctx.fillText('CourtCall', 184, 138);
  return { el, ctx };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// Shrink text until it fits the width.
function fit(ctx, text, weight, size, family, maxWidth) {
  let s = size;
  do { ctx.font = `${weight} ${s}px ${family}`; s -= 2; } while (ctx.measureText(text).width > maxWidth && s > 20);
  return text;
}

function footer(ctx, line) {
  ctx.fillStyle = C.dim; ctx.font = `500 30px ${SANS}`; ctx.textAlign = 'center';
  ctx.fillText(line, W / 2, H - 80); ctx.textAlign = 'left';
}

const toBlob = (el) => new Promise(res => el.toBlob(res, 'image/png'));

/** A pick that hasn't been played yet. */
export async function pickCard({ tournament, round, winner, loser, score, verb = 'to beat' }) {
  const { el, ctx } = await canvas();
  ctx.fillStyle = C.muted; fit(ctx, `${tournament} · ${round}`, 500, 34, SANS, W - 180); ctx.fillText(`${tournament} · ${round}`, 90, 270);
  ctx.fillStyle = C.dim; ctx.font = `600 30px ${SANS}`; ctx.fillText('MY PICK', 140, 420);
  ctx.fillStyle = C.accent; fit(ctx, clean(winner), 700, 86, SANS, W - 280); ctx.fillText(clean(winner), 140, 530);
  ctx.fillStyle = C.muted; ctx.font = `500 40px ${SANS}`; ctx.fillText(verb, 140, 610);
  ctx.fillStyle = C.text; fit(ctx, clean(loser), 700, 60, SANS, W - 280); ctx.fillText(clean(loser), 140, 690);
  if (score) { ctx.fillStyle = C.text; ctx.font = `700 120px ${MONO}`; ctx.fillText(score, 140, 950); }
  footer(ctx, 'Think you know better? Make your picks on CourtCall');
  return toBlob(el);
}

/** A scored pick. */
export async function resultCard({ tournament, round, winner, loser, score, points, correct, upset = false, verb = 'beat' }) {
  const { el, ctx } = await canvas();
  ctx.fillStyle = C.muted; fit(ctx, `${tournament} · ${round}`, 500, 34, SANS, W - 180); ctx.fillText(`${tournament} · ${round}`, 90, 270);
  const headline = !correct ? 'Not this time' : upset ? 'Called the upset!' : 'Called it!';
  ctx.fillStyle = !correct ? C.red : upset ? C.gold : C.accent;
  fit(ctx, headline, 700, 110, SANS, W - 280);
  ctx.fillText(headline, 140, 500);
  ctx.font = `700 150px ${MONO}`; ctx.fillText(`+${points}`, 140, 690);
  const numberWidth = ctx.measureText(`+${points}`).width; // measure in the number's font
  ctx.fillStyle = C.muted; ctx.font = `500 40px ${SANS}`; ctx.fillText('pts', 140 + numberWidth + 20, 690);
  ctx.fillStyle = C.text; fit(ctx, `${clean(winner)} ${verb} ${clean(loser)}`, 600, 46, SANS, W - 280);
  ctx.fillText(`${clean(winner)} ${verb} ${clean(loser)}`, 140, 900);
  if (score) { ctx.fillStyle = C.muted; ctx.font = `700 64px ${MONO}`; ctx.fillText(score, 140, 1000); }
  footer(ctx, 'Fantasy picks for club tennis · CourtCall');
  return toBlob(el);
}

/** A whole draw's picks before play: "my calls", for the group chat. */
export async function slateCard({ tournament, draw, picks }) {
  const { el, ctx } = await canvas();
  ctx.fillStyle = C.muted; fit(ctx, `${tournament} · ${draw}`, 500, 34, SANS, W - 180); ctx.fillText(`${tournament} · ${draw}`, 90, 270);
  ctx.fillStyle = C.accent; ctx.font = `700 84px ${SANS}`; ctx.fillText('My picks', 90, 380);
  const shown = picks.slice(0, 8);
  shown.forEach((p, i) => {
    const y = 450 + i * 92;
    ctx.fillStyle = i % 2 ? '#0F141A' : C.card; roundRect(ctx, 90, y, W - 180, 80, 18); ctx.fill();
    const loser = ` ${p.verb || 'to beat'} ${clean(p.loser)}`;
    ctx.fillStyle = C.text; fit(ctx, clean(p.winner), 700, 36, SANS, 420); ctx.fillText(clean(p.winner), 120, y + 52);
    const wWidth = ctx.measureText(clean(p.winner)).width;
    ctx.fillStyle = C.muted; fit(ctx, loser, 500, 30, SANS, W - 300 - wWidth - (p.score ? 150 : 0)); ctx.fillText(loser, 120 + wWidth, y + 52);
    if (p.score) { ctx.fillStyle = C.accent; ctx.font = `700 30px ${MONO}`; ctx.textAlign = 'right'; ctx.fillText(p.score, W - 120, y + 52); ctx.textAlign = 'left'; }
  });
  if (picks.length > shown.length) {
    ctx.fillStyle = C.dim; ctx.font = `500 30px ${SANS}`; ctx.fillText(`+ ${picks.length - shown.length} more`, 120, 450 + shown.length * 92 + 40);
  }
  footer(ctx, 'Think you know better? Make your picks on CourtCall');
  return toBlob(el);
}

/** Top of a league table, with the invite code. */
export async function leagueCard({ name, rows, inviteCode }) {
  const { el, ctx } = await canvas();
  ctx.fillStyle = C.text; fit(ctx, name, 700, 64, SANS, W - 180); ctx.fillText(name, 90, 290);
  rows.slice(0, 6).forEach((r, i) => {
    const y = 400 + i * 120;
    ctx.fillStyle = i === 0 ? 'color-mix(in srgb, var(--accent) 12%, transparent)' : C.card; roundRect(ctx, 90, y, W - 180, 100, 22); ctx.fill();
    ctx.fillStyle = i === 0 ? C.accent : C.muted; ctx.font = `700 44px ${MONO}`; ctx.fillText(String(r.rank ?? i + 1), 130, y + 66);
    ctx.fillStyle = C.text; fit(ctx, r.display_name, 600, 44, SANS, 560); ctx.fillText(r.display_name, 220, y + 64);
    ctx.fillStyle = C.accent; ctx.font = `700 46px ${MONO}`; ctx.textAlign = 'right'; ctx.fillText(String(r.total_points), W - 130, y + 66); ctx.textAlign = 'left';
  });
  footer(ctx, inviteCode ? `Join us on CourtCall with code ${inviteCode}` : 'CourtCall · fantasy picks for club tennis');
  return toBlob(el);
}

/** Open the share sheet with the image, or download it where sharing files isn't supported. */
export async function shareImage(blob, filename, text) {
  const file = new File([blob], filename, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], text }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return 'downloaded';
}

/** Scores are stored from player 1's side; cards read better with the winner's games first. */
export function winnerFirst(score, winnerIsPlayer1) {
  if (!score || winnerIsPlayer1 || /w\/o|ret|bye/i.test(score)) return score;
  return score.split(/\s+/).map(s => {
    const m = s.match(/^(\d+)-(\d+)(\(\d+\))?$/);
    return m ? `${m[2]}-${m[1]}${m[3] || ''}` : s;
  }).join(' ');
}
