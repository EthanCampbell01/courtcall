const BASE = '/api';

// Last successful response for each GET path, kept for this tab only.
// Pages read it with peek() to paint straight away while they refetch.
const cache = new Map();
export const peek = (path) => cache.get(path);
const clearCache = () => cache.clear();
if (typeof window !== 'undefined') window.addEventListener('courtcall:signed-out', clearCache);

async function request(path, options = {}) {
  const headers = { ...options.headers };
  if (options.method && options.method !== 'GET') {
    headers['Content-Type'] = 'application/json';
  }
  let res;
  try {
    res = await fetch(`${BASE}${path}`, { ...options, headers, credentials: 'same-origin' });
  } catch {
    // No connection (or it dropped mid-request): say so plainly, and that nothing was saved.
    const err = new Error(options.method && options.method !== 'GET'
      ? "No signal, so that wasn't saved. Try again when you're back online."
      : "No signal right now. Pull down to refresh when you're back online.");
    err.offline = true;
    throw err;
  }
  // Signed in with a one-time PIN from an admin: the app asks for a new PIN first.
  if (res.status === 403 && !path.startsWith('/auth/')) {
    const peekBody = await res.clone().json().catch(() => null);
    if (peekBody?.must_change_pin) window.dispatchEvent(new Event('courtcall:must-change-pin'));
  }
  // Session expired or never existed: tell the app to show the sign-in screen.
  if (res.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/register')) {
    window.dispatchEvent(new Event('courtcall:signed-out'));
  }
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(res.ok ? 'Invalid response from server' : `Server error (${res.status})`);
  }
  if (!res.ok) {
    const err = new Error(data.error || 'Request failed');
    err.status = res.status;
    err.data = data; // e.g. the league you're already in
    throw err;
  }
  const method = (options.method || 'GET').toUpperCase();
  if (method === 'GET') cache.set(path, data);
  else clearCache(); // any change can affect any list; refetches repopulate it
  return data;
}

export const api = {
  // Auth
  register: (username, display_name, pin, avatar) =>
    request('/auth/register', { method: 'POST', body: JSON.stringify({ username, display_name, pin, avatar }) }),
  login: (username, pin) =>
    request('/auth/login', { method: 'POST', body: JSON.stringify({ username, pin }) }),
  me: () => request('/auth/me'),
  session: () => request('/auth/session'),
  toPick: () => request('/me/to-pick'),
  myPicks: (recent = 50) => request(`/me/picks?recent=${recent}`),
  recap: (since) => request(`/me/recap${since ? `?since=${encodeURIComponent(since)}` : ''}`),
  changePin: (current_pin, new_pin) =>
    request('/auth/change-pin', { method: 'POST', body: JSON.stringify({ current_pin, new_pin }) }),
  resetPin: (userId) => request(`/admin/users/${userId}/reset-pin`, { method: 'POST', body: '{}' }),
  listBackups: () => request('/admin/backups'),
  bucsStatus: () => request('/admin/bucs'),
  bucsImport: (season_url) => request('/admin/bucs/import', { method: 'POST', body: JSON.stringify(season_url ? { season_url } : {}) }),
  makeBackup: () => request('/admin/backups', { method: 'POST', body: '{}' }),
  logout: () => request('/auth/logout', { method: 'POST', body: '{}' }),

  // Tournaments
  getTournaments: (circuitId) => request(`/tournaments${circuitId ? `?circuit=${circuitId}` : ''}`),
  getTournament: (id) => request(`/tournaments/${id}`),
  getMatchForm: (matchId) => request(`/matches/${matchId}/form`),
  getMatchOdds: (matchId) => request(`/matches/${matchId}/odds`),
  getStandings: (slug, season) => request(`/circuits/${slug}/standings?season=${season}`),
  getProfile: (username) => request(`/users/${username}`),
  pushPublicKey: () => request('/push/public-key'),
  pushSubscribe: (subscription) => request('/push/subscribe', { method: 'POST', body: JSON.stringify(subscription) }),
  pushUnsubscribe: (endpoint) => request('/push/unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint }) }),

  // Circuits
  getCircuits: () => request('/circuits'),
  getUserCircuits: (userId) => request(`/circuits/user/${userId}`),
  joinCircuit: (circuit_id, user_id) =>
    request('/circuits/join', { method: 'POST', body: JSON.stringify({ circuit_id, user_id }) }),

  // Predictions
  submitPrediction: (data) =>
    request('/predictions', { method: 'POST', body: JSON.stringify(data) }),
  getUserPredictions: (userId) => request(`/predictions/${userId}`),
  getTournamentPredictions: (userId, tournamentId) =>
    request(`/predictions/${userId}/${tournamentId}`),

  // Leagues
  createLeague: (data) =>
    request('/leagues', { method: 'POST', body: JSON.stringify(data) }),
  joinLeague: (invite_code, user_id) =>
    request('/leagues/join', { method: 'POST', body: JSON.stringify({ invite_code, user_id }) }),
  getUserLeagues: (userId) => request(`/leagues/user/${userId}`),
  getLeague: (id) => request(`/leagues/${id}`),
  crowd: (tournamentId) => request(`/tournaments/${encodeURIComponent(tournamentId)}/crowd`),
  leagueWeek: (id) => request(`/leagues/${id}/week`),
  leagueWaiting: (id) => request(`/leagues/${id}/waiting`),
  nudge: (id, userId) => request(`/leagues/${id}/nudge`, { method: 'POST', body: JSON.stringify({ user_id: userId }) }),
  inviteInfo: (code) => request(`/leagues/invite/${encodeURIComponent(code)}`),
  tvOn: (id) => request(`/leagues/${id}/tv`, { method: 'POST', body: '{}' }),
  tvOff: (id) => request(`/leagues/${id}/tv`, { method: 'DELETE', body: '{}' }),
  tvBoard: (token) => request(`/tv/${encodeURIComponent(token)}`),

  // Admin — auto-injects user_id for auth
  addTournament: (data) => {
    const user = getStoredUser();
    return request('/admin/tournaments', { method: 'POST', body: JSON.stringify({ ...data, user_id: user?.id }) });
  },
  addEvent: (data) => {
    const user = getStoredUser();
    return request('/admin/events', { method: 'POST', body: JSON.stringify({ ...data, user_id: user?.id }) });
  },
  addRound: (data) => {
    const user = getStoredUser();
    return request('/admin/rounds', { method: 'POST', body: JSON.stringify({ ...data, user_id: user?.id }) });
  },
  addMatches: (round_id, matches) => {
    const user = getStoredUser();
    return request('/admin/matches', { method: 'POST', body: JSON.stringify({ round_id, matches, user_id: user?.id }) });
  },
  submitResult: (data) => {
    const user = getStoredUser();
    return request('/admin/results', { method: 'POST', body: JSON.stringify({ ...data, user_id: user?.id }) });
  },
  removeResult: (matchId) =>
    request(`/admin/results/${matchId}`, { method: 'DELETE', body: '{}' }),
  setEventFormat: (eventId, format) =>
    request(`/admin/events/${eventId}`, { method: 'PATCH', body: JSON.stringify({ format }) }),
  setRoundDeadline: (roundId, prediction_deadline) =>
    request(`/admin/rounds/${roundId}`, { method: 'PATCH', body: JSON.stringify({ prediction_deadline }) }),
  setMatchTime: (matchId, scheduled_time) => {
    const user = getStoredUser();
    return request(`/admin/matches/${matchId}`, { method: 'PATCH', body: JSON.stringify({ scheduled_time, user_id: user?.id }) });
  },
};

function getStoredUser() {
  try { return JSON.parse(window.localStorage.getItem('courtcall_user')); }
  catch { return null; }
}
