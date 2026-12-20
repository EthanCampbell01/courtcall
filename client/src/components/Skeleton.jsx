// Placeholder cards shown while a page's first data loads. Shaped like the
// real content so the layout doesn't jump when it arrives.
export default function Skeleton({ rows = 4, label = 'Loading' }) {
  return (
    <div role="status" aria-label={label} style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 8 }}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton" style={{ height: i === 0 ? 92 : 76, borderRadius: 'var(--radius-lg)', animationDelay: `${i * 0.08}s` }} />
      ))}
    </div>
  );
}
