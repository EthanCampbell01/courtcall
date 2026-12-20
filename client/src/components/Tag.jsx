import PropTypes from 'prop-types';

Tag.propTypes = {
  text: PropTypes.string.isRequired,
  color: PropTypes.string,
};

export default function Tag({ text, color = 'var(--text-muted)' }) {
  return (
    <span style={{
      fontSize: 10, fontWeight: 700, padding: '4px 10px', borderRadius: 'var(--radius-sm)',
      background: 'var(--bg-raised)', color,
      border: '1px solid var(--border)',
      whiteSpace: 'nowrap',
    }}>
      {text}
    </span>
  );
}
