/// <reference lib="webworker" />
/**
 * Scan worker (Phase 3e): parses scans and keeps their geometry, so section outlines, alignment and surface change are
 * computed off the main thread. Every request carries an id; the answer (or error) echoes it.
 */
import { align, deviation, orientationOf, parseScan, PointGrid, sectionOutline, type ScanFormat, type ScanMesh } from './scanGeometry';

export type WorkerRequest =
  | { kind: 'load'; key: string; buffer: ArrayBuffer; format: ScanFormat }
  | { kind: 'section'; key: string; axis: 0 | 1 | 2; value: number; matrix?: number[] }
  | { kind: 'align'; moving: string; fixed: string }
  | { kind: 'deviation'; moving: string; fixed: string; matrix: number[] }
  | { kind: 'drop'; key: string };

const meshes = new Map<string, ScanMesh>();
const grids = new Map<string, PointGrid>();
const scope = self as unknown as DedicatedWorkerGlobalScope;

const grid = (key: string) => {
  let g = grids.get(key);
  if (!g) {
    const m = meshes.get(key);
    if (!m) throw new Error('The scan is not loaded.');
    g = new PointGrid(m.positions);
    grids.set(key, g);
  }
  return g;
};
const mesh = (key: string) => {
  const m = meshes.get(key);
  if (!m) throw new Error('The scan is not loaded.');
  return m;
};

scope.onmessage = (e: MessageEvent<{ id: number; req: WorkerRequest }>) => {
  const { id, req } = e.data;
  const t0 = performance.now();
  try {
    switch (req.kind) {
      case 'load': {
        const m = parseScan(req.buffer, req.format);
        const orientation = orientationOf(m);
        meshes.set(req.key, m);
        grids.delete(req.key);
        const positions = m.positions.slice();
        const normals = m.normals.slice();
        const index = m.index ? m.index.slice() : null;
        const colors = m.colors ? m.colors.slice() : null;
        const transfer = [positions.buffer, normals.buffer, ...(index ? [index.buffer] : []), ...(colors ? [colors.buffer] : [])];
        scope.postMessage({ id, ok: true, ms: performance.now() - t0, result: { positions, normals, index, colors, triangles: m.triangles, min: m.min, max: m.max, orientation } }, transfer);
        return;
      }
      case 'section': {
        const segments = sectionOutline(mesh(req.key), req.axis, req.value, req.matrix);
        scope.postMessage({ id, ok: true, ms: performance.now() - t0, result: segments }, [segments.buffer]);
        return;
      }
      case 'align': {
        const result = align(mesh(req.moving).positions, grid(req.fixed));
        scope.postMessage({ id, ok: true, ms: performance.now() - t0, result });
        return;
      }
      case 'deviation': {
        const result = deviation(mesh(req.moving).positions, req.matrix, grid(req.fixed), mesh(req.fixed).normals);
        scope.postMessage({ id, ok: true, ms: performance.now() - t0, result }, [result.values.buffer]);
        return;
      }
      case 'drop':
        meshes.delete(req.key);
        grids.delete(req.key);
        scope.postMessage({ id, ok: true, ms: 0, result: null });
        return;
    }
  } catch (err) {
    scope.postMessage({ id, ok: false, message: err instanceof Error ? err.message : 'The scan could not be processed.' });
  }
};
