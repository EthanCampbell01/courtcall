import PropTypes from 'prop-types';
import { useState, useRef, useEffect } from 'react';

RefreshButton.propTypes = {
  onRefresh: PropTypes.func,
};

export default function RefreshButton({ onRefresh }) {
  const [refreshing, setRefreshing] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const handleClick = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh?.();
    } catch (e) {
      console.error('Refresh failed:', e);
    }
    timerRef.current = setTimeout(() => setRefreshing(false), 400);
  };

  return (
    <button onClick={handleClick} disabled={refreshing} aria-label="Refresh" style={{
      background: 'none', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)',
      width: 44, height: 44, cursor: 'pointer', display: 'flex',
      alignItems: 'center', justifyContent: 'center', fontSize: 14,
      color: 'var(--text-muted)', transition: 'all 0.2s',
    }}>
      <span style={{
        display: 'inline-block',
        animation: refreshing ? 'spin 0.6s linear infinite' : 'none',
      }}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
      </span>
      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </button>
  );
}
