import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from './Button';

/** Wide content that scrolls sideways. It takes keyboard focus only while there is something to scroll to. */
export function ScrollBox({ label, className, children, middle = false }: { label: string; className?: string; children: ReactNode; /** A drawing begins in its middle, a table at its first column. */ middle?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const box = ref.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    let placed = false;
    const watch = new ResizeObserver(() => {
      const style = getComputedStyle(box);
      const more = style.overflowX === 'visible' ? 0 : box.scrollWidth - box.clientWidth;
      setScrolls(more > 1);
      if (!middle || placed || more <= 1) return;
      placed = true;
      box.scrollLeft = (more / 2) * (style.direction === 'rtl' ? -1 : 1);
    });
    watch.observe(box);
    if (box.firstElementChild) watch.observe(box.firstElementChild);
    return () => watch.disconnect();
  }, [middle]);
  return (
    <div ref={ref} className={cx('table-wrap', className)} {...(scrolls && { tabIndex: 0, role: 'region', 'aria-label': label })}>
      {children}
    </div>
  );
}
