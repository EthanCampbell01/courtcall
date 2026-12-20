import PropTypes from 'prop-types';

const DEFAULT = '🎾';
const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || '?';

Avatar.propTypes = {
  avatar: PropTypes.string,
  name: PropTypes.string,
  size: PropTypes.number,
  ring: PropTypes.string,
};

/** A player's mark: the avatar they chose, else their initials. Decorative (names sit beside it). */
export default function Avatar({ avatar, name, size = 28, ring }) {
  const chosen = avatar && avatar !== DEFAULT;
  return (
    <span aria-hidden="true" style={{
      width: size, height: size, borderRadius: '50%', flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      background: chosen ? 'var(--bg-raised)' : 'var(--border-light)', color: 'var(--text)',
      fontFamily: chosen ? undefined : 'var(--display)', fontStretch: chosen ? undefined : 'var(--display-stretch)',
      fontWeight: 600, fontSize: chosen ? Math.round(size * 0.6) : Math.round(size * 0.42), lineHeight: 1,
      border: ring ? `2px solid ${ring}` : 'none',
    }} data-initials={chosen ? undefined : initials(name)} className={chosen ? undefined : 'cc-initials'}>{chosen ? avatar : null}</span>
  );
}
