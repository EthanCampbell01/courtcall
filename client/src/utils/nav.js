import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';

// Where each history entry in this app session points, by its index.
// React Router stores the index in history.state.idx.
const paths = [];
const scrolls = new Map(); // location.key -> scrollY

export const historyIndex = () => {
  const idx = window.history.state?.idx;
  return typeof idx === 'number' ? idx : 0;
};

export function recordLocation(path) {
  const idx = historyIndex();
  paths[idx] = path;
  paths.length = idx + 1; // anything after this was a forward history we've left
}

export const previousPath = () => {
  const idx = historyIndex();
  return idx > 0 ? paths[idx - 1] ?? null : null;
};

export const saveScroll = (key, y) => scrolls.set(key, y);
export const savedScroll = (key) => scrolls.get(key);

/**
 * Go back like the browser would, but only to the screen the button names.
 * An iPhone Home Screen app has no browser back button, and a link opened
 * straight into a screen has nothing to go back to, so then go to `fallback`.
 */
export function useGoBack() {
  const navigate = useNavigate();
  // to: the screen the button names. Without one, any previous screen will do.
  return useCallback((to) => {
    const prev = previousPath();
    const pathname = (p) => p.split(/[?#]/)[0];
    if (prev && (!to || pathname(prev) === pathname(to))) navigate(-1);
    else navigate(to || '/', { replace: !prev });
  }, [navigate]);
}
