import { WorksheetKind } from './activity';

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
}

export const OFFLINE_MAX_DOWNLOADS = 20;
