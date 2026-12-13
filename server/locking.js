// When a match stops accepting picks, and whether it can be picked at all.

const TZ = 'Europe/London';

/**
 * Interpret a date-time string. Strings with a zone (Z or +01:00) are absolute.
 * Bare "YYYY-MM-DDTHH:MM" strings come from tournamentsoftware and the admin
 * form, and mean Irish/UK local time, whatever timezone the server runs in.
 */
function parseLocalTime(value) {
  if (!value) return null;
  const s = String(value).trim();
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) {
    const d = new Date(s);
    return isNaN(d) ? null : d;
  }
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) {
    const d = new Date(s);
    return isNaN(d) ? null : d;
  }
  const [, y, mo, d, h, mi, sec] = m.map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi, sec || 0);
  // Work out London's UTC offset at that instant, then shift.
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(guess)).map(p => [p.type, p.value]),
  );
  const shown = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return new Date(guess - (shown - guess));
}

/** The moment picks close: the earlier of the round deadline and the scheduled start. */
function lockTime(match) {
  const times = [parseLocalTime(match.prediction_deadline), parseLocalTime(match.scheduled_time)].filter(Boolean);
  if (!times.length) return null;
  return new Date(Math.min(...times.map(t => t.getTime())));
}

function isLocked(match, now = new Date()) {
  if (match.status && match.status !== 'upcoming') return true;
  const t = lockTime(match);
  return !!t && now >= t;
}

const PLACEHOLDER = /^(tbd|tbc|bye|-|)$/i;

function isPredictable(match) {
  return !PLACEHOLDER.test(String(match.player1_name || '').trim())
      && !PLACEHOLDER.test(String(match.player2_name || '').trim());
}

module.exports = { parseLocalTime, lockTime, isLocked, isPredictable };
