import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { OfflineTestService, swapImageUrls } from './offline-test.service';
import { OfflineDownloadsService } from './offline-downloads.service';
import { AuthService } from './auth.service';
import { OFFLINE_STORE, OfflineStore, base64Size } from '../platform/offline-store';
import { OfflineDownload, OfflinePackage } from '../models/offline';
import { WorksheetKind } from '../models/activity';
import { TestStatus } from '../models/test-instance';

class MemoryStore implements OfflineStore {
  readonly files = new Map<string, string>();
  async readText(path: string) { return this.files.get(path) ?? null; }
  async writeText(path: string, data: string) { this.files.set(path, data); }
  async writeBase64(path: string, base64: string) { this.files.set(path, base64); return base64Size(base64); }
  async remove(path: string) { for (const key of [...this.files.keys()]) if (key === path || key.startsWith(`${path}/`)) this.files.delete(key); }
  async displayUrl(path: string) { return `mem:${path}`; }
}

const DIR = 'offline/u5/41';
const pkg: OfflinePackage = {
  formatVersion: 1,
  instanceId: 41,
  worksheetId: 7,
  downloadedAt: '2026-12-02T10:00:00Z',
  timeLimitSeconds: 600,
  solveSettings: { choiceDisplay: 'InImage', allowStudentSwitch: false },
  session: {
    id: 41, worksheetId: 7, testName: 'Kesirler 1', kind: WorksheetKind.Test, status: TestStatus.Started, maxDurationSeconds: 0,
    testInstanceQuestions: [
      { id: 501, order: 1, selectedAnswerId: 0, timeTaken: 0, question: { imageUrl: '/img/q/a.png?sig=1', answers: [{ id: 9, imageUrl: '/img/q/c.png?sig=2' }] } },
      { id: 502, order: 2, selectedAnswerId: 0, timeTaken: 0, question: { imageUrl: 'https://cdn.example/other.png' } },
    ],
  },
  images: [{ url: '/img/q/a.png?sig=1' }, { url: '/img/q/c.png?sig=2' }],
};
const item: OfflineDownload = {
  instanceId: 41, worksheetId: 7, name: 'Kesirler 1', kind: WorksheetKind.Test, subjectName: null, questionCount: 2,
  timeLimitSeconds: 600, sizeBytes: 10, downloadedAt: pkg.downloadedAt, state: 'downloaded', images: { '/img/q/a.png': '0.png', '/img/q/c.png': '1.png' },
};

describe('OfflineTestService (#1378 slice 4)', () => {
  let service: OfflineTestService;
  let store: MemoryStore;
  let http: HttpTestingController;

  beforeEach(() => {
    store = new MemoryStore();
    store.files.set('offline/u5/index.json', JSON.stringify([item]));
    store.files.set(`${DIR}/package.json`, JSON.stringify(pkg));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        OfflineTestService,
        { provide: OFFLINE_STORE, useValue: store },
        { provide: AuthService, useValue: { user: signal({ id: 5 }), getUserIdFromLocalStorage: () => 5 } },
      ],
    });
    service = TestBed.inject(OfflineTestService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify(); // nothing goes to the network
    vi.useRealTimers();
  });

  const progress = () => JSON.parse(store.files.get(`${DIR}/progress.json`) ?? 'null');
  const listed = () => TestBed.inject(OfflineDownloadsService).items()[0];

  it('session_ComesFromThePackage_WithLocalImages_AndTheDeviceTimer', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-02T12:00:00Z'));
    const session = await firstValueFrom(service.getCanvasTestWithAnswers(41));

    expect(session.testInstanceQuestions[0].question.imageUrl).toBe(`mem:${DIR}/img/0.png`);
    expect((session.testInstanceQuestions[0].question as any).answers[0].imageUrl).toBe(`mem:${DIR}/img/1.png`);
    expect(session.testInstanceQuestions[1].question.imageUrl).toBe('https://cdn.example/other.png');
    expect(session.status).toBe(TestStatus.Started);
    expect(session.maxDurationSeconds).toBe(600);
    expect(session.remainingSeconds).toBe(600);
    expect(progress().startedAt).toBe('2026-12-02T12:00:00.000Z');
    expect(listed().state).toBe('downloaded'); // opening alone is no unsent work

    vi.setSystemTime(new Date('2026-12-02T12:04:00Z'));
    expect((await firstValueFrom(service.getCanvasTestWithAnswers(41))).remainingSeconds).toBe(360);
    expect(await firstValueFrom(service.getTestSolveSettings())).toEqual(pkg.solveSettings);
  });

  it('answers_AreStoredOnTheDevice_AndComeBackOnReopen', async () => {
    await firstValueFrom(service.getCanvasTestWithAnswers(41));
    await Promise.all([
      firstValueFrom(service.saveAnswer({ testInstanceId: 41, testQuestionId: 501, selectedAnswerId: 9, timeTaken: 12 })),
      firstValueFrom(service.saveAnswer({ testInstanceId: 41, testQuestionId: 502, selectedAnswerId: 0, answerPayload: '{"v":1}', timeTaken: 30 })),
    ]);

    expect(progress().answers).toEqual({
      501: { selectedAnswerId: 9, timeTaken: 12 },
      502: { selectedAnswerId: 0, answerPayload: '{"v":1}', timeTaken: 30 },
    });
    expect(listed().state).toBe('inProgress');

    const reopened = await firstValueFrom(service.getCanvasTestWithAnswers(41));
    expect(reopened.testInstanceQuestions[0].selectedAnswerId).toBe(9);
    expect(reopened.testInstanceQuestions[1].answerPayload).toBe('{"v":1}');
  });

  it('drawingsAndFinish_AreStored_AndAFinishedSessionOpensAsCompleted', async () => {
    await firstValueFrom(service.getCanvasTestWithAnswers(41));
    await firstValueFrom(service.saveDrawings(41, [{ instanceQuestionId: 501, ink: ['a'], strokes: [], text: null }]));
    const result = await firstValueFrom(service.completeTest(41, { activeSeconds: 95 }));

    expect(result.success).toBe(true);
    expect(progress().drawings[501].ink).toEqual(['a']);
    expect(progress().finishedAt).not.toBeNull();
    expect(progress().activeSeconds).toBe(95);
    expect(listed()).toEqual(expect.objectContaining({ state: 'inProgress', finished: true }));
    expect((await firstValueFrom(service.getCanvasTestWithAnswers(41))).status).toBe(TestStatus.Completed);
  });

  it('missingPackage_FailsTheLoad', async () => {
    await expect(firstValueFrom(service.getCanvasTestWithAnswers(99))).rejects.toThrow();
  });

  it('swapImageUrls_KeepsUnknownStrings', () => {
    expect(swapImageUrls({ a: ['/img/x.png?s=1', 'text'], n: 3 }, { '/img/x.png': 'local' })).toEqual({ a: ['local', 'text'], n: 3 });
  });
});
