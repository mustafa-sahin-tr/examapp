import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { OfflineDownloadsService } from './offline-downloads.service';
import { AuthService } from './auth.service';
import { OFFLINE_STORE, OfflineStore, base64Size } from '../platform/offline-store';
import { OFFLINE_MAX_DOWNLOADS, OfflineDownload, OfflinePackage } from '../models/offline';
import { WorksheetKind } from '../models/activity';

class MemoryStore implements OfflineStore {
  readonly files = new Map<string, string>();
  async readText(path: string) { return this.files.get(path) ?? null; }
  async writeText(path: string, data: string) { this.files.set(path, data); }
  async writeBase64(path: string, base64: string) { this.files.set(path, base64); return base64Size(base64); }
  async remove(path: string) { for (const key of [...this.files.keys()]) if (key === path || key.startsWith(`${path}/`)) this.files.delete(key); }
  async displayUrl(path: string) { return `mem:${path}`; }
}

const pkg = (instanceId = 41, worksheetId = 7): OfflinePackage => ({
  formatVersion: 1,
  instanceId,
  worksheetId,
  downloadedAt: '2026-12-02T10:00:00Z',
  timeLimitSeconds: 600,
  solveSettings: { choiceDisplay: 'Image', allowStudentSwitch: true },
  session: { id: instanceId, worksheetId, testName: 'Kesirler 1', kind: WorksheetKind.Test, testInstanceQuestions: [{}, {}] },
  images: [{ url: '/img/q/a.png?sig=1' }, { url: '/img/q/a.png?sig=2' }, { url: '/img/q/b.jpg?sig=3' }],
});

describe('OfflineDownloadsService (#1378)', () => {
  let service: OfflineDownloadsService;
  let http: HttpTestingController;
  let store: MemoryStore;

  /** Waits until the service's awaited steps (file writes, FileReader) have sent the expected request. */
  const req = (match: Parameters<HttpTestingController['expectOne']>[0]) => vi.waitFor(() => http.expectOne(match));

  beforeEach(() => {
    store = new MemoryStore();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: OFFLINE_STORE, useValue: store },
        { provide: AuthService, useValue: { user: signal({ id: 5 }), getUserIdFromLocalStorage: () => 5 } },
      ],
    });
    service = TestBed.inject(OfflineDownloadsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  async function download(p = pkg()) {
    const done = service.download(p.worksheetId);
    (await req({ method: 'POST', url: `/api/exam/offline/worksheets/${p.worksheetId}` })).flush(p);
    (await req('/img/q/a.png?sig=1')).flush(new Blob(['png-bytes'], { type: 'image/png' }));
    (await req('/img/q/b.jpg?sig=3')).flush(new Blob(['jpg'], { type: 'image/jpeg' }));
    return done;
  }

  it('download_StoresPackageAndEachImageOnce_AndListsIt', async () => {
    const result = await download();

    expect(result.ok).toBe(true);
    const item = service.items()[0];
    expect(item).toEqual(expect.objectContaining({ instanceId: 41, worksheetId: 7, name: 'Kesirler 1', questionCount: 2, state: 'downloaded', timeLimitSeconds: 600 }));
    expect(item.images).toEqual({ '/img/q/a.png': '0.png', '/img/q/b.jpg': '1.jpg' });
    expect(item.sizeBytes).toBeGreaterThan(0);
    expect(store.files.has('offline/u5/41/package.json')).toBe(true);
    expect(store.files.has('offline/u5/41/img/0.png')).toBe(true);
    expect(JSON.parse(store.files.get('offline/u5/index.json')!)).toHaveLength(1);
    expect((await service.readPackage(41))?.session.testName).toBe('Kesirler 1');
  });

  it('download_ReportsProgress_AndClearsItWhenDone', async () => {
    const seen: number[] = [];
    const watch = setInterval(() => {
      const p = service.downloading().get(7);
      if (p !== undefined && seen.at(-1) !== p) seen.push(p);
    }, 0);
    await download();
    clearInterval(watch);

    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((p, i) => p >= 0 && p <= 1 && (i === 0 || p >= seen[i - 1]))).toBe(true);
    expect(service.downloading().has(7)).toBe(false);
  });

  it('download_AlreadyDownloaded_ReturnsItWithoutARequest', async () => {
    await download();
    const again = await service.download(7);
    expect(again).toEqual({ ok: true, item: service.items()[0] });
  });

  it('download_Full_RefusesWithoutARequest', async () => {
    const items: OfflineDownload[] = Array.from({ length: OFFLINE_MAX_DOWNLOADS }, (_, i) => ({
      instanceId: 100 + i, worksheetId: 200 + i, name: 'x', kind: WorksheetKind.Test, subjectName: null, questionCount: 1,
      timeLimitSeconds: null, sizeBytes: 1, downloadedAt: '', state: 'downloaded', images: {},
    }));
    store.files.set('offline/u5/index.json', JSON.stringify(items));

    expect(await service.download(7)).toEqual({ ok: false, reason: 'limit' });
  });

  it('download_ServerRefusal_MapsTheErrorCode', async () => {
    const done = service.download(7);
    (await req('/api/exam/offline/worksheets/7')).flush({ errorCode: 'TimedSessionInProgress' }, { status: 409, statusText: 'Conflict' });
    expect(await done).toEqual({ ok: false, reason: 'timedInProgress' });
    expect(service.items()).toEqual([]);
  });

  it('download_ImageFails_RemovesHalfWrittenFiles', async () => {
    const done = service.download(7);
    (await req('/api/exam/offline/worksheets/7')).flush(pkg());
    (await req('/img/q/a.png?sig=1')).flush(new Blob(['x']));
    (await req('/img/q/b.jpg?sig=3')).flush(new Blob(['gone']), { status: 404, statusText: 'Not Found' });

    expect(await done).toEqual({ ok: false, reason: 'failed' });
    expect([...store.files.keys()].some((k) => k.startsWith('offline/u5/41'))).toBe(false);
    expect(service.items()).toEqual([]);
  });

  it('remove_NeverOpened_CancelsOnTheServerAndDeletesFiles', async () => {
    await download();
    const done = service.remove(41);
    (await req({ method: 'DELETE', url: '/api/exam/offline/sessions/41' })).flush(null, { status: 204, statusText: 'No Content' });

    expect(await done).toEqual({ ok: true });
    expect(service.items()).toEqual([]);
    expect([...store.files.keys()].some((k) => k.startsWith('offline/u5/41'))).toBe(false);
  });

  it('remove_ServerUnreachable_KeepsTheDownload', async () => {
    await download();
    const done = service.remove(41);
    (await req('/api/exam/offline/sessions/41')).error(new ProgressEvent('error'), { status: 0 });

    expect(await done).toEqual({ ok: false, reason: 'failed' });
    expect(service.items()).toHaveLength(1);
  });

  it('remove_UnsyncedAnswers_IsRefused', async () => {
    await download();
    const items = service.items().map((i) => ({ ...i, state: 'inProgress' as const }));
    store.files.set('offline/u5/index.json', JSON.stringify(items));
    // Force a reload of the list.
    (service as unknown as { loadedFor: number | null }).loadedFor = null;

    expect(await service.remove(41)).toEqual({ ok: false, reason: 'unsynced' });
  });

  async function finishedDownload() {
    await download();
    await service.updateProgress(41, (p) => {
      p.answers[501] = { selectedAnswerId: 9, timeTaken: 12 };
      p.finishedAt = '2026-12-02T12:00:00Z';
      p.activeSeconds = 80;
    }, { work: true });
  }

  it('sync_ServerCouldNotEndIt_StaysUnsent_NextTryUsesANewSyncId', async () => {
    await download();
    await service.updateProgress(41, (p) => (p.finishedAt = '2026-12-02T12:00:00Z'), { work: true });

    const first = service.sync(41);
    const req1 = await req({ method: 'POST', url: '/api/exam/offline/sessions/41/sync' });
    const firstId = req1.request.body.syncId;
    req1.flush({ syncId: firstId, savedAnswers: 0, rejectedAnswers: [], drawingsSaved: false, status: 0 });
    expect(await first).toEqual({ ok: false, reason: 'failed' });
    expect(service.items()[0].state).toBe('inProgress');

    const second = service.sync(41);
    const req2 = await req({ method: 'POST', url: '/api/exam/offline/sessions/41/sync' });
    expect(req2.request.body.syncId).not.toBe(firstId);
    req2.flush({ syncId: req2.request.body.syncId, savedAnswers: 0, rejectedAnswers: [], drawingsSaved: false, status: 1 });
    expect((await second).ok).toBe(true);
  });

  it('sync_SendsTheFinishedSession_AndKeepsItAsSent', async () => {
    await finishedDownload();
    const done = service.sync(41);
    const request = await req({ method: 'POST', url: '/api/exam/offline/sessions/41/sync' });
    expect(request.request.body).toEqual(expect.objectContaining({
      finish: true, activeSeconds: 80, answers: [{ instanceQuestionId: 501, selectedAnswerId: 9, answerPayload: null, timeTaken: 12 }],
    }));
    expect(request.request.body.syncId).toMatch(/^[0-9a-f-]{36}$/);
    request.flush({ syncId: request.request.body.syncId, savedAnswers: 1, rejectedAnswers: [], drawingsSaved: false, status: 1 });

    expect(await done).toEqual({ ok: true, worksheetId: 7, rejected: 0 });
    expect(service.items()[0].state).toBe('synced'); // stays as "Sent" until deleted
    expect(await service.sync(41)).toEqual({ ok: true, worksheetId: 7, rejected: 0 }); // nothing sent again

    const removed = service.remove(41); // a sent one is deleted without asking the server
    expect(await removed).toEqual({ ok: true });
    expect(service.items()).toEqual([]);
  });

  it('sync_NoNetwork_KeepsItAndRetriesWithTheSameSyncId', async () => {
    await finishedDownload();
    const first = service.sync(41);
    const r1 = await req('/api/exam/offline/sessions/41/sync');
    const id = r1.request.body.syncId;
    r1.error(new ProgressEvent('error'), { status: 0 });
    expect(await first).toEqual({ ok: false, reason: 'offline' });
    expect(service.items()).toHaveLength(1);

    const second = service.sync(41);
    const r2 = await req('/api/exam/offline/sessions/41/sync');
    expect(r2.request.body.syncId).toBe(id);
    r2.flush({ errorCode: 'NotInProgress' }, { status: 409, statusText: 'Conflict' }); // already closed on the server
    expect(await second).toEqual({ ok: true, worksheetId: 7, rejected: 0 });
  });

  it('sync_NotFinished_SendsNothing', async () => {
    await download();
    expect(await service.sync(41)).toEqual({ ok: false, reason: 'failed' });
  });
});
