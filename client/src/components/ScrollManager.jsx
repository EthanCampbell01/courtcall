import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { recordLocation, saveScroll, savedScroll } from '../utils/nav';

/**
 * New screens open at the top; going back returns to where you were.
 * (The browser's own restoration runs before React has drawn the page.)
 */
export default function ScrollManager() {
  const location = useLocation();
  const type = useNavigationType();
  const lastPathname = useRef(null);

  useEffect(() => {
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  }, []);

  useLayoutEffect(() => {
    recordLocation(location.pathname + location.search);
    const sameScreen = lastPathname.current === location.pathname;
    lastPathname.current = location.pathname;
    if (type === 'REPLACE' && sameScreen) return undefined; // e.g. a round tab changed: stay put
    const y = type === 'POP' ? savedScroll(location.key) : undefined;
    if (y == null) { window.scrollTo(0, 0); return undefined; }
    // Cached screens draw at once; others need a moment for their data.
    window.scrollTo(0, y);
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (Math.abs(window.scrollY - y) < 2 || tries > 15) { clearInterval(timer); return; }
      if (document.documentElement.scrollHeight - window.innerHeight >= y) window.scrollTo(0, y);
    }, 50);
    return () => clearInterval(timer);
  }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => saveScroll(location.key, window.scrollY));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', onScroll); };
  }, [location.key]);

  return null;
}
