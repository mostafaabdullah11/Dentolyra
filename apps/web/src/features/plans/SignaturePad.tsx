import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';

/** Minimum ink (in CSS pixels of stroke length) before a drawing counts as a signature, so a stray tap is not accepted. */
const MIN_INK = 60;

/**
 * Draw-to-sign pad (mouse, finger or stylus via pointer events). Reports a PNG data URL once there is enough ink, or null.
 * The image is stored with the consent record; it is evidence of the decision, not a cryptographic identity.
 */
export function SignaturePad({ label, onChange }: { label: string; onChange: (png: string | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const ink = useRef(0);
  const [signed, setSigned] = useState(false);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    const { width, height } = c.getBoundingClientRect();
    c.width = Math.max(1, Math.round((width || 600) * ratio));
    c.height = Math.max(1, Math.round((height || 180) * ratio));
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0f2a3d';
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    last.current = point(e);
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    const ctx = canvas.current?.getContext('2d');
    if (!last.current || !ctx) return;
    const p = point(e);
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    ink.current += Math.hypot(p.x - last.current.x, p.y - last.current.y);
    last.current = p;
  }
  function up() {
    if (!last.current) return;
    last.current = null;
    const ok = ink.current >= MIN_INK;
    setSigned(ok);
    onChange(ok && canvas.current ? canvas.current.toDataURL('image/png') : null);
  }
  function clear() {
    const c = canvas.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    ink.current = 0;
    setSigned(false);
    onChange(null);
  }

  return (
    <div className="signature">
      <div className="row row--between">
        <span className="field__label">{label}</span>
        <Button variant="link" size="sm" onClick={clear}>
          Clear signature
        </Button>
      </div>
      <canvas
        ref={canvas}
        className="signature__pad"
        role="img"
        aria-label={signed ? `${label}: signed` : `${label}: sign here with a finger, stylus or mouse`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerLeave={up}
      />
      <span className="field__hint">{signed ? 'Signed. Clear to sign again.' : 'Sign inside the box.'}</span>
    </div>
  );
}
