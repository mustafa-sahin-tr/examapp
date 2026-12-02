import { Injectable, inject } from '@angular/core';
import { Observable, defer, from } from 'rxjs';
import { TestService, TestSolveSettings } from './test.service';
import { OfflineDownloadsService } from './offline-downloads.service';
import { TestInstance, TestSessionResult, TestStatus } from '../models/test-instance';
import { StudentAnswer } from '../models/student-answer';
import { SessionDrawingItem } from '../models/session-review';
import { OfflineProgress } from '../models/offline';
import { storageImageKey } from '../shared/utils/storage-image-url.util';

const SAVED: TestSessionResult = { success: true, message: '', objectId: 0, notFound: false, forbidden: false } as TestSessionResult;

/**
 * Issue #1378 (slice 4): the solve screen's data from the device. Provided on the `offline/:testInstanceId` route in place of
 * {@link TestService}: the session comes from the stored package (images swapped for the stored files, local answers
 * applied, the device timer from the first offline open), and answers, drawings and finishing are written to
 * `progress.json`; slice 5 sends them to the server. Everything else (`convert*` helpers) stays as in TestService.
 */
@Injectable()
export class OfflineTestService extends TestService {
  private readonly downloads = inject(OfflineDownloadsService);
  /** The package's solve settings; the choice display asks before the session loads, so it waits for the package. */
  private resolveSettings!: (settings: TestSolveSettings) => void;
  private readonly settings = new Promise<TestSolveSettings>((resolve) => (this.resolveSettings = resolve));

  override getCanvasTestWithAnswers(testInstanceId: number): Observable<TestInstance> {
    return defer(() => from(this.openSession(testInstanceId)));
  }

  override getTestSolveSettings(): Observable<TestSolveSettings> {
    return from(this.settings);
  }

  override saveAnswer(answer: StudentAnswer): Observable<TestSessionResult> {
    return defer(() =>
      from(
        this.downloads
          .updateProgress(
            answer.testInstanceId,
            (progress) => {
              progress.answers[answer.testQuestionId] = {
                selectedAnswerId: answer.selectedAnswerId || 0,
                ...(answer.answerPayload ? { answerPayload: answer.answerPayload } : {}),
                timeTaken: answer.timeTaken,
              };
            },
            { work: true },
          )
          .then(() => SAVED),
      ),
    );
  }

  override saveDrawings(testInstanceId: number, items: SessionDrawingItem[]): Observable<void> {
    return defer(() =>
      from(
        this.downloads
          .updateProgress(
            testInstanceId,
            (progress) => {
              for (const item of items) progress.drawings[item.instanceQuestionId] = item;
            },
            { work: true },
          )
          .then(() => undefined),
      ),
    );
  }

  override completeTest(testInstanceId: number, body?: { activeSeconds: number }): Observable<TestSessionResult> {
    return defer(() =>
      from(
        this.downloads
          .updateProgress(
            testInstanceId,
            (progress) => {
              progress.finishedAt ??= new Date().toISOString();
              progress.activeSeconds = body?.activeSeconds ?? progress.activeSeconds;
            },
            { work: true },
          )
          .then(() => SAVED),
      ),
    );
  }

  private async openSession(instanceId: number): Promise<TestInstance> {
    await this.downloads.load();
    const pkg = await this.downloads.readPackage(instanceId);
    if (!pkg) throw new Error(`Offline session ${instanceId} is not on this device`);
    this.resolveSettings(pkg.solveSettings as TestSolveSettings);

    let progress = await this.downloads.readProgress(instanceId);
    if (!progress.startedAt) {
      progress = await this.downloads.updateProgress(instanceId, (p) => (p.startedAt ??= new Date().toISOString()), { work: false });
    }

    const images = await this.downloads.localImageUrls(instanceId);
    const session = swapImageUrls(structuredClone(pkg.session), images) as unknown as TestInstance;
    applyProgress(session, progress);

    const limit = pkg.timeLimitSeconds ?? 0;
    session.maxDurationSeconds = limit;
    session.remainingSeconds = limit > 0 ? Math.max(0, limit - secondsSince(progress.startedAt)) : null;
    session.status = progress.finishedAt ? TestStatus.Completed : TestStatus.Started;
    return session;
  }
}

/** Replaces every signed image URL in the session with the stored file's device URL (same storage key). */
export function swapImageUrls<T>(value: T, images: Record<string, string>): T {
  if (typeof value === 'string') {
    const local = images[storageImageKey(value)];
    return (local ?? value) as T;
  }
  if (Array.isArray(value)) return value.map((v) => swapImageUrls(v, images)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = swapImageUrls(v, images);
    return out as T;
  }
  return value;
}

/** Puts the local answers on the session's question rows (the package has the answers saved before download). */
export function applyProgress(session: TestInstance, progress: OfflineProgress): void {
  for (const row of session.testInstanceQuestions ?? []) {
    const local = progress.answers[row.id];
    if (!local) continue;
    row.selectedAnswerId = local.selectedAnswerId;
    row.answerPayload = local.answerPayload;
    row.timeTaken = local.timeTaken;
  }
}

function secondsSince(iso: string | null): number {
  const start = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(start) ? Math.max(0, Math.floor((Date.now() - start) / 1000)) : 0;
}
