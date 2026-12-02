import { TestStatus } from '../models/test-instance';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { OFFLINE_MAX_DOWNLOADS, OfflineDownload, OfflinePackage, OfflineProgress, emptyOfflineProgress } from '../models/offline';
import { OFFLINE_STORE } from '../platform/offline-store';
import { storageImageKey } from '../shared/utils/storage-image-url.util';
import { AuthService } from './auth.service';

const API = '/api/exam/offline';
const ROOT = 'offline';

/** Result of a download / delete the screens turn into a message. */
export type OfflineActionResult =
  | { ok: true; item?: OfflineDownload }
  | { ok: false; reason: 'limit' | 'notInProgress' | 'mockExam' | 'timedInProgress' | 'unsynced' | 'plan' | 'failed' };

/** Result of sending a finished offline session (slice 5). `offline`: no network, it waits. */
export type OfflineSyncResult =
  | { ok: true; worksheetId: number; rejected: number }
  | { ok: false; reason: 'offline' | 'busy' | 'failed' };

/** `OfflineSyncResultDto` of `POST offline/sessions/{id}/sync`. */
interface OfflineSyncResponse {
  syncId: string;
  savedAnswers: number;
  rejectedAnswers: { instanceQuestionId: number; errorCode: string }[];
  drawingsSaved: boolean;
  status: number;
}

/**
 * Issue #1378 (slice 3): sessions downloaded to the tablet app. A download starts the session on the server
 * (`POST offline/worksheets/{id}`: normal access and plan rules), stores the package and every image under
 * `offline/u<userId>/<instanceId>/`, and lists it in `offline/u<userId>/index.json`. Downloads belong to the signed-in
 * user only. At most {@link OFFLINE_MAX_DOWNLOADS}. Delete: a never-opened download is cancelled on the server (the plan
 * use comes back); one with unsynced answers cannot be deleted.
 */
@Injectable({ providedIn: 'root' })
export class OfflineDownloadsService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly store = inject(OFFLINE_STORE);

  private readonly itemsSignal = signal<OfflineDownload[]>([]);
  /** Worksheet id → progress 0..1 while downloading. */
  private readonly downloadingSignal = signal<ReadonlyMap<number, number>>(new Map());
  private loadedFor: number | null = null;
  private progressQueue: Promise<unknown> = Promise.resolve();

  private readonly syncingSignal = signal<ReadonlySet<number>>(new Set());

  readonly items = this.itemsSignal.asReadonly();
  /** Instance ids being sent right now. */
  readonly syncing = this.syncingSignal.asReadonly();
  /** Worksheets being downloaded right now, with their progress (0..1: package, then each image). */
  readonly downloading = this.downloadingSignal.asReadonly();
  readonly totalBytes = computed(() => this.itemsSignal().reduce((sum, i) => sum + i.sizeBytes, 0));
  readonly full = computed(() => this.itemsSignal().length >= OFFLINE_MAX_DOWNLOADS);

  /** Reads the signed-in user's list (once per user). */
  async load(): Promise<void> {
    const userId = this.userId();
    if (userId === null) {
      this.itemsSignal.set([]);
      this.loadedFor = null;
      return;
    }
    if (this.loadedFor === userId) return;
    const raw = await this.store.readText(this.indexPath(userId));
    let items: OfflineDownload[] = [];
    try {
      items = raw ? (JSON.parse(raw) as OfflineDownload[]) : [];
    } catch {
      items = [];
    }
    this.itemsSignal.set(Array.isArray(items) ? items : []);
    this.loadedFor = userId;
  }

  find(worksheetId: number): OfflineDownload | undefined {
    return this.itemsSignal().find((i) => i.worksheetId === worksheetId);
  }

  async download(worksheetId: number, meta: { subjectName?: string | null } = {}): Promise<OfflineActionResult> {
    await this.load();
    const userId = this.userId();
    if (userId === null) return { ok: false, reason: 'failed' };
    const existing = this.find(worksheetId);
    if (existing) return { ok: true, item: existing };
    if (this.full()) return { ok: false, reason: 'limit' };
    if (this.downloadingSignal().has(worksheetId)) return { ok: false, reason: 'failed' };

    this.setDownloading(worksheetId, 0);
    try {
      let pkg: OfflinePackage;
      try {
        pkg = await firstValueFrom(this.http.post<OfflinePackage>(`${API}/worksheets/${worksheetId}`, null));
      } catch (error) {
        return { ok: false, reason: downloadFailure(error) };
      }

      const folder = this.itemPath(userId, pkg.instanceId);
      // The package request is the first 10%; the images (most of the bytes) the rest, one step each.
      const total = Math.max(1, new Set(pkg.images.map(({ url }) => storageImageKey(url)).filter(Boolean)).size);
      this.setDownloading(worksheetId, 0.1);
      try {
        const images: Record<string, string> = {};
        let size = 0;
        let index = 0;
        for (const { url } of pkg.images) {
          const key = storageImageKey(url);
          if (!key || images[key]) continue;
          const blob = await firstValueFrom(this.http.get(url, { responseType: 'blob' }));
          const name = `${index++}${extension(key, blob.type)}`;
          size += await this.store.writeBase64(`${folder}/img/${name}`, await blobToBase64(blob));
          images[key] = name;
          this.setDownloading(worksheetId, 0.1 + (0.9 * index) / total);
        }
        const json = JSON.stringify(pkg);
        await this.store.writeText(`${folder}/package.json`, json);
        size += new Blob([json]).size;

        const item: OfflineDownload = {
          instanceId: pkg.instanceId,
          worksheetId: pkg.worksheetId,
          name: pkg.session.testName,
          kind: pkg.session.kind,
          subjectName: meta.subjectName ?? null,
          questionCount: pkg.session.testInstanceQuestions.length,
          timeLimitSeconds: pkg.timeLimitSeconds,
          sizeBytes: size,
          downloadedAt: pkg.downloadedAt,
          state: 'downloaded',
          images,
        };
        await this.save(userId, [item, ...this.itemsSignal().filter((i) => i.instanceId !== item.instanceId)]);
        return { ok: true, item };
      } catch {
        // Half-written files go; the server session stays (downloading again resumes it).
        await this.store.remove(folder);
        return { ok: false, reason: 'failed' };
      }
    } finally {
      this.setDownloading(worksheetId, null);
    }
  }

  async remove(instanceId: number): Promise<OfflineActionResult> {
    await this.load();
    const userId = this.userId();
    const item = this.itemsSignal().find((i) => i.instanceId === instanceId);
    if (userId === null || !item) return { ok: true };
    if (item.state === 'inProgress') return { ok: false, reason: 'unsynced' };

    if (item.state === 'downloaded') {
      try {
        await firstValueFrom(this.http.delete(`${API}/sessions/${instanceId}`));
      } catch (error) {
        // 404 / 409: gone or already answered on the server — the files can go. Offline / server error: keep the
        // download so the plan use can still be given back later.
        if (!(error instanceof HttpErrorResponse) || (error.status !== 404 && error.status !== 409)) {
          return { ok: false, reason: 'failed' };
        }
      }
    }
    await this.store.remove(this.itemPath(userId, instanceId));
    await this.save(userId, this.itemsSignal().filter((i) => i.instanceId !== instanceId));
    return { ok: true };
  }

  /** The stored package of a download (slice 4 reads it to solve offline). */
  async readPackage(instanceId: number): Promise<OfflinePackage | null> {
    const userId = this.userId();
    if (userId === null) return null;
    const raw = await this.store.readText(`${this.itemPath(userId, instanceId)}/package.json`);
    return raw ? (JSON.parse(raw) as OfflinePackage) : null;
  }

  /**
   * Slice 5: sends a finished offline session (`POST offline/sessions/{id}/sync`: answers, drawings, finish). The sync id
   * is written to `progress.json` before the request and reused until it succeeds, so a retry after a lost response is
   * answered from the server's stored result instead of saving twice. Once the server has it (or already closed the
   * session), the row becomes `synced` ("Sent"): it opens the result and stays until the student deletes it.
   */
  async sync(instanceId: number): Promise<OfflineSyncResult> {
    const item = this.itemsSignal().find((i) => i.instanceId === instanceId);
    if (item?.state === 'synced') return { ok: true, worksheetId: item.worksheetId, rejected: 0 };
    if (!item || !item.finished) return { ok: false, reason: 'failed' };
    if (this.syncingSignal().has(instanceId)) return { ok: false, reason: 'busy' };
    this.setSyncing(instanceId, true);
    try {
      const progress = await this.updateProgress(instanceId, (p) => (p.syncId ||= newSyncId()), { work: true });
      const body = {
        syncId: progress.syncId,
        answers: Object.entries(progress.answers).map(([id, a]) => ({
          instanceQuestionId: Number(id),
          selectedAnswerId: a.selectedAnswerId,
          answerPayload: a.answerPayload ?? null,
          timeTaken: Math.min(86_400, Math.max(0, Math.round(a.timeTaken || 0))),
        })),
        drawings: Object.values(progress.drawings),
        finish: progress.finishedAt !== null,
        activeSeconds: progress.activeSeconds,
      };
      let rejected = 0;
      try {
        const result = await firstValueFrom(this.http.post<OfflineSyncResponse>(`${API}/sessions/${instanceId}/sync`, body));
        rejected = result.rejectedAnswers?.length ?? 0;
        if (body.finish && result.status === TestStatus.Started) {
          // Answers saved but the server could not end it (e.g. an activity on a server without the sync check): not
          // sent yet. A fresh sync id next time, since this one's stored response would only repeat the same result.
          await this.updateProgress(instanceId, (p) => (p.syncId = null), { work: true });
          return { ok: false, reason: 'failed' };
        }
      } catch (error) {
        // 409 NotInProgress: the server already closed it (an earlier send whose answer got lost) — nothing left to send.
        if (!(error instanceof HttpErrorResponse && error.status === 409 && errorCode(error) === 'NotInProgress')) {
          if (error instanceof HttpErrorResponse && error.status === 0) return { ok: false, reason: 'offline' };
          if (error instanceof HttpErrorResponse && error.status === 409 && errorCode(error) === 'SyncInProgress') return { ok: false, reason: 'busy' };
          return { ok: false, reason: 'failed' };
        }
      }
      // The row stays as "Sent" (its result opens from it) until the student deletes it.
      const userId = this.userId();
      if (userId !== null) {
        await this.save(userId, this.itemsSignal().map((i) => (i.instanceId === instanceId ? { ...i, state: 'synced' as const } : i)));
      }
      return { ok: true, worksheetId: item.worksheetId, rejected };
    } catch {
      return { ok: false, reason: 'failed' };
    } finally {
      this.setSyncing(instanceId, false);
    }
  }

  /** Slice 5: sends every finished session, one after another (on app start, Downloads and when the network returns). */
  async syncFinished(): Promise<{ sent: number; waiting: number }> {
    await this.load();
    let sent = 0;
    let waiting = 0;
    for (const item of this.itemsSignal().filter((i) => i.finished && i.state === 'inProgress')) {
      const result = await this.sync(item.instanceId);
      if (result.ok) sent++;
      else waiting++;
      if (!result.ok && result.reason === 'offline') break;
    }
    return { sent, waiting };
  }

  /** Slice 4: the local progress of a download (empty before the first offline open). */
  async readProgress(instanceId: number): Promise<OfflineProgress> {
    const userId = this.userId();
    const raw = userId === null ? null : await this.store.readText(this.progressPath(userId, instanceId));
    return raw ? { ...emptyOfflineProgress(), ...(JSON.parse(raw) as OfflineProgress) } : emptyOfflineProgress();
  }

  /**
   * Slice 4: changes the local progress. Writes run one after another (answers, drawings and finish can overlap).
   * `work: true` (an answer, a drawing, finishing) marks the download `inProgress`: it holds unsent work and cannot be
   * deleted until sync. Opening alone (the start time) does not.
   */
  updateProgress(instanceId: number, change: (progress: OfflineProgress) => void, options: { work: boolean }): Promise<OfflineProgress> {
    const run = this.progressQueue.then(async () => {
      const userId = this.userId();
      if (userId === null) throw new Error('No user');
      const progress = await this.readProgress(instanceId);
      change(progress);
      await this.store.writeText(this.progressPath(userId, instanceId), JSON.stringify(progress));
      if (options.work) await this.markWork(userId, instanceId, progress.finishedAt !== null);
      return progress;
    });
    this.progressQueue = run.catch(() => undefined);
    return run;
  }

  /** Slice 4: device URLs of the stored images, by storage key (`/img/...` without signature). */
  async localImageUrls(instanceId: number): Promise<Record<string, string>> {
    const userId = this.userId();
    const item = this.itemsSignal().find((i) => i.instanceId === instanceId);
    if (userId === null || !item) return {};
    const urls: Record<string, string> = {};
    for (const [key, file] of Object.entries(item.images)) {
      urls[key] = await this.store.displayUrl(`${this.itemPath(userId, instanceId)}/img/${file}`);
    }
    return urls;
  }

  private async markWork(userId: number, instanceId: number, finished: boolean): Promise<void> {
    const items = this.itemsSignal();
    const item = items.find((i) => i.instanceId === instanceId);
    if (!item || (item.state === 'inProgress' && !!item.finished === finished)) return;
    await this.save(userId, items.map((i) => (i.instanceId === instanceId ? { ...i, state: 'inProgress' as const, finished } : i)));
  }

  private progressPath(userId: number, instanceId: number): string {
    return `${this.itemPath(userId, instanceId)}/progress.json`;
  }

  private async save(userId: number, items: OfflineDownload[]): Promise<void> {
    await this.store.writeText(this.indexPath(userId), JSON.stringify(items));
    this.itemsSignal.set(items);
  }

  private setSyncing(instanceId: number, on: boolean): void {
    this.syncingSignal.update((current) => {
      const next = new Set(current);
      if (on) next.add(instanceId);
      else next.delete(instanceId);
      return next;
    });
  }

  /** `null` ends the download; a number sets its progress (0..1). */
  private setDownloading(worksheetId: number, progress: number | null): void {
    this.downloadingSignal.update((current) => {
      const next = new Map(current);
      if (progress === null) next.delete(worksheetId);
      else next.set(worksheetId, Math.min(1, Math.max(0, progress)));
      return next;
    });
  }

  private userId(): number | null {
    const id = this.auth.user()?.id ?? this.auth.getUserIdFromLocalStorage();
    return typeof id === 'number' && id > 0 ? id : null;
  }

  private indexPath(userId: number): string {
    return `${ROOT}/u${userId}/index.json`;
  }

  private itemPath(userId: number, instanceId: number): string {
    return `${ROOT}/u${userId}/${instanceId}`;
  }
}

function downloadFailure(error: unknown): 'notInProgress' | 'mockExam' | 'timedInProgress' | 'plan' | 'failed' {
  if (!(error instanceof HttpErrorResponse)) return 'failed';
  if (error.status === 403 || error.status === 429) return 'plan';
  const code = (error.error as { errorCode?: string } | null)?.errorCode;
  if (code === 'MockExamNotOffline') return 'mockExam';
  if (code === 'TimedSessionInProgress') return 'timedInProgress';
  if (code === 'NotInProgress') return 'notInProgress';
  return 'failed';
}

function extension(key: string, mime: string): string {
  const fromKey = /\.(png|jpe?g|webp|gif|svg)$/i.exec(key)?.[0];
  if (fromKey) return fromKey.toLowerCase();
  if (mime.includes('png')) return '.png';
  if (mime.includes('webp')) return '.webp';
  if (mime.includes('svg')) return '.svg';
  return '.jpg';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function errorCode(error: HttpErrorResponse): string | undefined {
  const body = error.error as { errorCode?: unknown } | null;
  return typeof body?.errorCode === 'string' ? body.errorCode : undefined;
}

function newSyncId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Older WebViews: RFC 4122 v4 from getRandomValues.
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
