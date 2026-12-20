import { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';

PullToRefresh.propTypes = {
  onRefresh: PropTypes.func.isRequired,
  enabled: PropTypes.bool,
};

const TRIGGER = 72;

/**
 * Pull down from the top of the page to refresh. The iPhone Home Screen app
 * has no reload button, so without this there's no obvious way to get
 * fresh results.
 */
export default function PullToRefresh({ onRefresh, enabled = true }) {
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const start = useRef(null);
  const pullRef = useRef(0);

  useEffect(() => {
    if (!enabled) return undefined;
    const sheetOpen = () => document.documentElement.style.overflow === 'hidden';
    const onStart = (e) => {
      if (window.scrollY > 0 || e.touches.length !== 1 || sheetOpen()) { start.current = null; return; }
      start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const onMove = (e) => {
      if (!start.current) return;
      const dx = e.touches[0].clientX - start.current.x;
      const dy = e.touches[0].clientY - start.current.y;
      if (dy <= 0 || Math.abs(dx) > dy || window.scrollY > 0) { pullRef.current = 0; setPull(0); return; }
      pullRef.current = Math.min(110, dy * 0.5);
      setPull(pullRef.current);
    };
    const onEnd = async () => {
      const reached = pullRef.current >= TRIGGER * 0.75;
      start.current = null; pullRef.current = 0; setPull(0);
      if (!reached) return;
      setBusy(true);
      try { await onRefresh(); } finally { setTimeout(() => setBusy(false), 500); }
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    };
  }, [enabled, onRefresh]);

  if (!busy && pull < 8) return null;
  const progress = busy ? 1 : Math.min(1, pull / (TRIGGER * 0.75));
  return (
    <div role="status" aria-label={busy ? 'Refreshing' : 'Pull to refresh'} style={{
      position: 'fixed', left: '50%', zIndex: 40,
      top: `calc(var(--safe-top) + ${busy ? 64 : 16 + pull * 0.6}px)`,
      transform: 'translateX(-50%)', width: 36, height: 36, borderRadius: 'var(--radius-xl)',
      background: 'var(--card)', border: '1px solid var(--border-light)',
      boxShadow: '0 6px 20px rgba(0,0,0,0.45)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      transition: busy ? 'top 0.2s ease' : 'none',
    }}>
      <span aria-hidden="true" style={{
        display: 'inline-block', color: 'var(--accent)', fontSize: 18, lineHeight: 1, fontWeight: 700,
        opacity: 0.4 + progress * 0.6,
        transform: `rotate(${progress * 270}deg)`,
        animation: busy ? 'ptr-spin 0.7s linear infinite' : 'none',
      }}>↻</span>
      <style>{'@keyframes ptr-spin { to { transform: rotate(360deg); } }'}</style>
    </div>
  );
}
