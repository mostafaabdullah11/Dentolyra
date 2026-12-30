import { useEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';

/** Keep wide clinical grids intact. Show the cue only while there is more to see. */
export function ScrollRegion({ guide, ...props }: ComponentPropsWithoutRef<'div'> & { guide: ReactNode }) {
  const region = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const node = region.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setOverflow(node.scrollWidth > node.clientWidth + 1));
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      {overflow && <p className="scroll-guide">{guide}</p>}
      <div {...props} ref={region} />
    </>
  );
}
