import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

/** QR code drawn as SVG cells in React (no innerHTML, so it works under the strict CSP and prints sharply). */
export function QrCode({ value, size = 112, label }: { value: string; size?: number; label: string }) {
  const { count, cells } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(value);
    qr.make();
    const n = qr.getModuleCount();
    const dark: [number, number][] = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) dark.push([c, r]);
    return { count: n, cells: dark };
  }, [value]);
  const quiet = 2;
  return (
    <svg className="qr" role="img" aria-label={label} width={size} height={size} viewBox={`${-quiet} ${-quiet} ${count + quiet * 2} ${count + quiet * 2}`} shapeRendering="crispEdges">
      <rect x={-quiet} y={-quiet} width={count + quiet * 2} height={count + quiet * 2} fill="#fff" />
      {cells.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#000" />
      ))}
    </svg>
  );
}
