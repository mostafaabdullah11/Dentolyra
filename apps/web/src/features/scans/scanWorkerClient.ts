import type { AlignResult, Deviation, Orientation, ScanFormat, Vec3 } from './scanGeometry';
import type { WorkerRequest } from './scanWorker';

export interface LoadedScan {
  positions: Float32Array;
  normals: Float32Array;
  index: Uint32Array | null;
  colors: Float32Array | Uint8Array | null;
  triangles: number;
  min: Vec3;
  max: Vec3;
  orientation: Orientation;
}

type Pending = { resolve: (v: { result: unknown; ms: number }) => void; reject: (e: Error) => void };

/** Promise wrapper around the scan worker. One worker per viewer; terminated with it. */
export class ScanWorkerClient {
  private readonly worker: Worker;
  private next = 1;
  private readonly pending = new Map<number, Pending>();

  constructor() {
    this.worker = new Worker(new URL('./scanWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: unknown; ms?: number; message?: string }>) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.ok) p.resolve({ result: e.data.result, ms: e.data.ms ?? 0 });
      else p.reject(new Error(e.data.message ?? 'The scan could not be processed.'));
    };
    this.worker.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(e.message || 'The scan worker stopped.'));
      this.pending.clear();
    };
  }

  private call<T>(req: WorkerRequest, transfer: Transferable[] = []) {
    const id = this.next++;
    return new Promise<{ result: T; ms: number }>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as Pending['resolve'], reject });
      this.worker.postMessage({ id, req }, transfer);
    });
  }

  load(key: string, buffer: ArrayBuffer, format: ScanFormat) {
    return this.call<LoadedScan>({ kind: 'load', key, buffer, format }, [buffer]);
  }
  section(key: string, axis: 0 | 1 | 2, value: number, matrix?: number[]) {
    return this.call<Float32Array>({ kind: 'section', key, axis, value, matrix });
  }
  align(moving: string, fixed: string) {
    return this.call<AlignResult>({ kind: 'align', moving, fixed });
  }
  deviation(moving: string, fixed: string, matrix: number[]) {
    return this.call<Deviation>({ kind: 'deviation', moving, fixed, matrix });
  }
  drop(key: string) {
    return this.call<null>({ kind: 'drop', key });
  }
  dispose() {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error('The viewer was closed.'));
    this.pending.clear();
  }
}
