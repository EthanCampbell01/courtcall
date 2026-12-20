import { useEffect, useState } from 'react';

/** A slim bar while the phone has no connection, so a failed save never comes as a surprise. */
export default function OfflineBanner() {
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  useEffect(() => {
    const on = () => setOffline(false), off = () => setOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  if (!offline) return null;
  return (
    <div role="status" style={{
      position: 'sticky', top: 0, zIndex: 50, margin: '0 0 10px', padding: '8px 14px', borderRadius: 'var(--radius-lg)',
      background: 'var(--card)', border: '1px solid var(--orange)', color: 'var(--text)', fontSize: 13, textAlign: 'center',
    }}>
      No signal. You can look around, but picks won&apos;t save until you&apos;re back online.
    </div>
  );
}
