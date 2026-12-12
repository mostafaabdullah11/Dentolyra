/**
 * Safety net for visit drafts that have not reached the server (connection lost, server unavailable, conflict, tab
 * reloaded). The unsaved draft is mirrored to this tab's sessionStorage, scoped to the signed-in doctor and the visit,
 * and removed as soon as the server has it. sessionStorage (not localStorage) is deliberate: on a shared clinic
 * workstation nothing clinical outlives the browser tab, and an explicit sign-out clears it immediately.
 */
const PREFIX = 'dc.visitDraft.';
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

export interface DraftBackup {
  /** The draft as JSON, exactly as the workspace would send it. */
  json: string;
  /** The server version the unsaved changes were made on. */
  baseVersion: number;
  savedAt: string;
}

const key = (userId: string, visitId: string) => `${PREFIX}${userId}.${visitId}`;

function store(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export const draftBackup = {
  write(userId: string, visitId: string, json: string, baseVersion: number) {
    try {
      store()?.setItem(key(userId, visitId), JSON.stringify({ json, baseVersion, savedAt: new Date().toISOString() } satisfies DraftBackup));
    } catch {
      /* storage full or disabled: the in-memory draft and the leave-page guard still protect the work */
    }
  },
  read(userId: string, visitId: string): DraftBackup | null {
    const raw = store()?.getItem(key(userId, visitId));
    if (!raw) return null;
    try {
      const b = JSON.parse(raw) as DraftBackup;
      if (typeof b.json !== 'string' || Date.now() - new Date(b.savedAt).getTime() > MAX_AGE_MS) {
        this.clear(userId, visitId);
        return null;
      }
      return b;
    } catch {
      this.clear(userId, visitId);
      return null;
    }
  },
  clear(userId: string, visitId: string) {
    store()?.removeItem(key(userId, visitId));
  },
  /** Explicit sign-out: remove every backed-up draft in this tab. */
  clearAll() {
    const s = store();
    if (!s) return;
    for (const k of Object.keys(s)) if (k.startsWith(PREFIX)) s.removeItem(k);
  },
};
