import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DraftPayload } from '../data/endpoints';
import { draftBackup } from '../features/visit/draftBackup';
import { mockApi, visitDetail } from './mockApi';
import { fakeSession, jsonResponse, renderApp } from './renderApp';

afterEach(() => vi.unstubAllGlobals());

const KEY = 'dc.visitDraft.test-Doctor.v1';
const puts = (calls: { method: string; url: string; body: unknown }[]) => calls.filter((c) => c.method === 'PUT' && c.url === '/api/visits/v1/draft');

describe('Review fixes — unsaved visit changes are never silently lost', () => {
  it('keeps changes in this tab when saving fails, and offers them back after a reload', async () => {
    let online = false;
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail(),
      'PUT /api/visits/v1/draft': () => (online ? jsonResponse({ version: 8, updatedAt: '2026-12-02T09:00:00Z', alerts: [] }) : jsonResponse({ title: 'Service unavailable' }, 503)),
    });
    renderApp('/doctor/visits/v1/exam', fakeSession('Doctor'));
    await userEvent.type(await screen.findByLabelText('Systolic (mmHg)'), '120');
    await userEvent.type(screen.getByLabelText('Diastolic (mmHg)'), '80');
    expect(await screen.findByText('Not saved · kept in this tab, retrying', {}, { timeout: 4000 })).toBeInTheDocument();
    const backup = JSON.parse(sessionStorage.getItem(KEY)!) as { json: string; baseVersion: number };
    expect(backup.baseVersion).toBe(7);
    expect((JSON.parse(backup.json) as DraftPayload).examination.bpSystolic).toBe(120);

    // The tab is reloaded (or the doctor pressed Reload after a conflict): the server still has the old draft.
    cleanup();
    online = true;
    renderApp('/doctor/visits/v1/exam', fakeSession('Doctor'));
    expect(await screen.findByText('Unsaved changes found')).toBeInTheDocument();
    expect(screen.queryByText(/saved from elsewhere since then/)).not.toBeInTheDocument();
    const before = puts(calls).length;
    await userEvent.click(screen.getByRole('button', { name: 'Restore my changes' }));
    expect(screen.getByLabelText('Systolic (mmHg)')).toHaveValue(120);
    await waitFor(() => expect(puts(calls).length).toBeGreaterThan(before), { timeout: 4000 });
    expect((puts(calls).at(-1)!.body as { version: number; draft: DraftPayload }).draft.examination.bpDiastolic).toBe(80);
    await waitFor(() => expect(sessionStorage.getItem(KEY)).toBeNull());
  });

  it('edits made during a slow save follow one by one, never as a conflict with oneself', async () => {
    let version = 7;
    let release = () => {};
    const slow = new Promise<void>((r) => (release = r));
    const { calls } = mockApi({
      'GET /api/visits/v1': visitDetail(),
      // Like the server: only the current version may be replaced.
      'PUT /api/visits/v1/draft': async (_url: URL, init: RequestInit & { body?: string }) => {
        const sent = (JSON.parse(init.body!) as { version: number }).version;
        if (version === 7) await slow;
        if (sent !== version) return jsonResponse({ title: 'Changed' }, 409);
        version++;
        await new Promise((r) => setTimeout(r, 50));
        return jsonResponse({ version, updatedAt: '2026-12-02T09:00:00Z', alerts: [] });
      },
    });
    renderApp('/doctor/visits/v1/diagnosis', fakeSession('Doctor'));
    const pause = () => new Promise((r) => setTimeout(r, 1700)); // longer than the autosave delay
    const notes = await screen.findByLabelText('Clinical notes (optional)');
    await userEvent.type(notes, 'a');
    await waitFor(() => expect(puts(calls)).toHaveLength(1), { timeout: 4000 });
    await userEvent.type(notes, 'b');
    await pause();
    await userEvent.type(notes, 'c');
    await pause();
    expect(puts(calls)).toHaveLength(1);
    release();
    expect(await screen.findByText(/^Draft saved/, {}, { timeout: 4000 })).toBeInTheDocument();
    await waitFor(() => expect((puts(calls).at(-1)!.body as { draft: DraftPayload }).draft.notes).toMatch(/abc$/));
    expect(puts(calls).map((c) => (c.body as { version: number }).version)).toEqual([7, 8, 9]);
    expect(screen.queryByText('Changed elsewhere')).not.toBeInTheDocument();
  }, 15_000);

  it('warns when the draft was saved elsewhere since, and discarding removes the copy', async () => {
    draftBackup.write('test-Doctor', 'v1', JSON.stringify({ ...visitDetail().draft, notes: 'Unsaved note' }), 5);
    mockApi({ 'GET /api/visits/v1': visitDetail({ version: 9 }) });
    renderApp('/doctor/visits/v1/exam', fakeSession('Doctor'));
    expect(await screen.findByText(/saved from elsewhere since then: restoring replaces that version/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Discard them' }));
    expect(screen.queryByText('Unsaved changes found')).not.toBeInTheDocument();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('a copy identical to the server draft, or for a signed visit, is dropped without asking', async () => {
    draftBackup.write('test-Doctor', 'v1', JSON.stringify({ x: 1 }), 7);
    mockApi({ 'GET /api/visits/v1': visitDetail({ status: 'Signed', signedBy: 'Dr. Layla Ahmed', signedAt: '2026-12-02T10:00:00Z' }) });
    renderApp('/doctor/visits/v1/review', fakeSession('Doctor'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Signed visit' })).toBeInTheDocument();
    expect(screen.queryByText('Unsaved changes found')).not.toBeInTheDocument();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('copies are scoped to the doctor, expire, and are all removed by sign-out', () => {
    draftBackup.write('doc-a', 'v1', '{}', 1);
    draftBackup.write('doc-b', 'v2', '{}', 1);
    expect(draftBackup.read('doc-b', 'v1')).toBeNull();
    expect(draftBackup.read('doc-a', 'v1')).not.toBeNull();
    sessionStorage.setItem('dc.visitDraft.doc-a.old', JSON.stringify({ json: '{}', baseVersion: 1, savedAt: '2020-01-01T00:00:00Z' }));
    expect(draftBackup.read('doc-a', 'old')).toBeNull();
    sessionStorage.setItem('unrelated', 'keep');
    draftBackup.clearAll();
    expect(draftBackup.read('doc-a', 'v1')).toBeNull();
    expect(draftBackup.read('doc-b', 'v2')).toBeNull();
    expect(sessionStorage.getItem('unrelated')).toBe('keep');
  });
});
