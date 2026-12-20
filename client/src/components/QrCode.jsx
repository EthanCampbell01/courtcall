import PropTypes from 'prop-types';
import { useMemo } from 'react';
import qrcode from 'qrcode-generator';

/**
 * A QR code drawn as one SVG path, so it stays sharp at any size: a TV, a phone, a printed A4 poster.
 * Dark modules on a light square with a quiet zone, which every phone camera reads.
 */
export default function QrCode({ value, size = 200, label, dark = 'var(--bg)', light = '#FFFFFF' }) {
  const { path, n } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
      }
    }
    return { path: d, n: count + 8 }; // 4 modules of quiet zone each side
  }, [value]);

  return (
    <svg
      viewBox={`0 0 ${n} ${n}`}
      width={size}
      height={size}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      style={{ display: 'block', borderRadius: 'var(--radius-md)' }}
    >
      <rect width={n} height={n} fill={light} />
      <path d={path} fill={dark} />
    </svg>
  );
}

QrCode.propTypes = {
  value: PropTypes.string.isRequired,
  size: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
  label: PropTypes.string.isRequired,
  dark: PropTypes.string,
  light: PropTypes.string,
};
