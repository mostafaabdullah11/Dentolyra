import { useEffect, useRef, useState } from 'react';
import type { DecodedImage } from './dicom';
import { createRenderer, type Renderer, type RendererKind } from './renderer';

/* Shared by the comparison (4c) and the patient's viewer (4d). */
/** One image on its own canvas, drawn by WebGL2 when possible; adjustments redraw, the view is CSS. */
export function useLayer(img: DecodedImage | null, win: { center: number; width: number; gamma?: number } | null, forceCpu: boolean) {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [prefer, setPrefer] = useState<RendererKind>(forceCpu ? 'canvas2d' : 'webgl2');
  const [key, setKey] = useState(0);
  const renderer = useRef<Renderer | null>(null);
  const [kind, setKind] = useState<RendererKind | null>(null);
  useEffect(() => {
    if (!canvas || !img) return;
    const r = createRenderer(canvas, img, prefer);
    if (!r) {
      if (prefer === 'webgl2') {
        setPrefer('canvas2d');
        setKey((k) => k + 1);
      }
      return;
    }
    renderer.current = r;
    setKind(r.kind);
    const lost = (e: Event) => {
      e.preventDefault();
      renderer.current = null;
      setPrefer('canvas2d');
      setKey((k) => k + 1);
    };
    canvas.addEventListener('webglcontextlost', lost);
    return () => {
      canvas.removeEventListener('webglcontextlost', lost);
      r.dispose();
      if (renderer.current === r) renderer.current = null;
    };
  }, [canvas, img, prefer]);
  useEffect(() => {
    const r = renderer.current;
    if (!r || !win || !img) return;
    const frame = requestAnimationFrame(() => r.draw({ center: win.center, width: win.width, invert: false, sharpen: 0, gamma: win.gamma ?? 1 }));
    return () => cancelAnimationFrame(frame);
  }, [kind, canvas, win?.center, win?.width, win?.gamma, img]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ref: setCanvas, key, kind };
}
