import PropTypes from 'prop-types';
import { useGoBack } from '../utils/nav';

BackButton.propTypes = {
  to: PropTypes.string,
  label: PropTypes.string,
};

// Goes back to the named screen (keeping its tab and scroll position) when
// that's where you came from; otherwise straight to it. Never a dead end,
// even in the Home Screen app, which has no browser back button.
export default function BackButton({ to, label = 'Back' }) {
  const goBack = useGoBack();
  return (
    <button
      type="button"
      onClick={() => goBack(to)}
      style={{
        background: 'none', border: 'none', color: 'var(--accent)', cursor: 'pointer',
        fontSize: 14, fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: 4,
        minHeight: 44, padding: '0 12px 0 0', margin: '-6px 0 6px',
      }}
    >
      <span aria-hidden="true">←</span> {label}
    </button>
  );
}
