import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, peek } from './api';
import { useGoBack } from './nav';

// Matches skipped in this sitting, so "Skip" moves on instead of coming back.
const skipKey = (tid) => `courtcall_skipped_${tid}`;
const readSkipped = (tid) => { try { return new Set(JSON.parse(sessionStorage.getItem(skipKey(tid)) || '[]')); } catch { return new Set(); } };
const writeSkipped = (tid, set) => { try { sessionStorage.setItem(skipKey(tid), JSON.stringify([...set])); } catch { /* private mode */ } };
export const clearSkipped = (tid) => { try { sessionStorage.removeItem(skipKey(tid)); } catch { /* private mode */ } };

/**
 * Walk a tournament's open, unpicked matches one after another: save a pick
 * (or skip) and the next one opens, until there are none left.
 */
export function usePickRun(tournamentId, matchId) {
  const navigate = useNavigate();
  const goBack = useGoBack();
  const [entry, setEntry] = useState(() => peek('/me/to-pick')?.tournaments?.find(t => t.id === tournamentId) || null);

  useEffect(() => {
    let live = true;
    api.toPick().then(d => { if (live) setEntry(d.tournaments.find(t => t.id === tournamentId) || { match_ids: [] }); }).catch(() => {});
    return () => { live = false; };
  }, [tournamentId, matchId]);

  const skipped = readSkipped(tournamentId);
  const others = (entry?.match_ids || []).filter(id => id !== matchId && !skipped.has(id));
  const isOpenHere = !!entry?.match_ids?.includes(matchId);
  // "Match 2 of 7": where this one sits among what's left to pick
  const total = others.length + (isOpenHere ? 1 : 0);

  /** After saving (or skipping): open the next match, or go back when done. Returns how many are left. */
  const advance = useCallback(async ({ skip = false } = {}) => {
    const s = readSkipped(tournamentId);
    if (skip) { s.add(matchId); writeSkipped(tournamentId, s); }
    let ids = [];
    try { ids = (await api.toPick()).tournaments.find(t => t.id === tournamentId)?.match_ids || []; } catch { /* offline: go back */ }
    const next = ids.find(id => id !== matchId && !s.has(id));
    if (next) {
      navigate(`/predict/${tournamentId}/${next}`, { replace: true }); // Back still returns to the draw
      return ids.filter(id => !s.has(id) && id !== matchId).length;
    }
    clearSkipped(tournamentId);
    goBack(`/tournament/${tournamentId}`);
    return 0;
  }, [tournamentId, matchId, navigate, goBack]);

  return { total, remaining: others.length, advance };
}
