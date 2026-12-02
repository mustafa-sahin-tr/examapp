import { WorksheetKind } from './activity';
import { SessionDrawingItem } from './session-review';

/** Issue #1378: package from `POST offline/worksheets/{id}` / `GET offline/sessions/{id}/package` (exam API). */
export interface OfflinePackage {
  formatVersion: number;
  instanceId: number;
  worksheetId: number;
  downloadedAt: string;
  timeLimitSeconds: number | null;
  solveSettings: { choiceDisplay: string; allowStudentSwitch: boolean };
  /** Same shape as `GET worksheet/test-canvas-instance/{id}`; no answer key. */
  session: OfflineSession;
  images: { url: string }[];
}

export interface OfflineSession {
  id: number;
  worksheetId: number;
  testName: string;
  kind: WorksheetKind;
  testInstanceQuestions: unknown[];
  [key: string]: unknown;
}

/**
 * A downloaded session on the device. `state`:
 * - `downloaded`: never opened offline (delete gives the plan use back);
 * - `inProgress`: has local answers not synced yet (cannot be deleted; slice 4/5);
 * - `synced`: everything is on the server (files can go).
 */
export type OfflineDownloadState = 'downloaded' | 'inProgress' | 'synced';

export interface OfflineDownload {
  instanceId: number;
  worksheetId: number;
  name: string;
  kind: WorksheetKind;
  subjectName: string | null;
  questionCount: number;
  timeLimitSeconds: number | null;
  sizeBytes: number;
  downloadedAt: string;
  state: OfflineDownloadState;
  /** Storage key (`/img/...` without signature) → file name under the item's `img/` folder. */
  images: Record<string, string>;
  /** Slice 4: finished on the device, waiting for sync. */
  finished?: boolean;
}

/** Issue #1378 (slice 4): what the student did offline, `progress.json` next to the package; slice 5 syncs it. */
export interface OfflineProgress {
  /** First offline open; the device timer counts from here (like the server's start time). */
  startedAt: string | null;
  /** By `TestInstanceQuestion.id`. A cleared answer stays as `selectedAnswerId: 0` without payload. */
  answers: Record<number, OfflineLocalAnswer>;
  /** By `TestInstanceQuestion.id`; the latest drawings of each question. */
  drawings: Record<number, SessionDrawingItem>;
  finishedAt: string | null;
  activeSeconds: number | null;
  /** Slice 5: the id of the send in flight; kept until it succeeds so a retry is the same request to the server. */
  syncId?: string | null;
}

export interface OfflineLocalAnswer {
  selectedAnswerId: number;
  answerPayload?: string;
  timeTaken: number;
}

export function emptyOfflineProgress(): OfflineProgress {
  return { startedAt: null, answers: {}, drawings: {}, finishedAt: null, activeSeconds: null };
}

export const OFFLINE_MAX_DOWNLOADS = 20;

/** Issue #1378: device route that solves a download — the activity player for activities, the test solver otherwise. */
export function offlineSolveRoute(item: Pick<OfflineDownload, 'instanceId' | 'kind'>): (string | number)[] {
  return [item.kind === WorksheetKind.Activity ? '/offline-activity' : '/offline', item.instanceId];
}
