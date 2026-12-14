import { useEffect } from 'react';

let open = 0;

/**
 * For modals and bottom sheets: Escape closes them, and the page behind
 * doesn't scroll while one is open (on iPhone, a swipe on the sheet
 * otherwise drags the page underneath).
 */
export function useSheet(isOpen, onClose) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    open += 1;
    const root = document.documentElement;
    if (open === 1) root.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      open -= 1;
      if (open === 0) root.style.overflow = '';
    };
  }, [isOpen, onClose]);
}
