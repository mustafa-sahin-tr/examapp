import type { Mock, MockedObject } from "vitest";
import { Component, EventEmitter, Input, Output, forwardRef, signal, ChangeDetectionStrategy } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { Observable, Subject, of, throwError } from 'rxjs';
import { MatButtonToggleChange } from '@angular/material/button-toggle';
import { MatSelect, MatSelectChange } from '@angular/material/select';
import { By } from '@angular/platform-browser';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialog } from '@angular/material/dialog';
import { Router, provideRouter } from '@angular/router';

import { LabelingComponent } from './labeling.component';
import { pageIdOf } from './labeling-pool';
import { LabelingPromptDialogComponent } from './labeling-prompt-dialog/labeling-prompt-dialog.component';
import { ImageSelectorComponent, TrainedPage } from '../image-selector/image-selector.component';
import { QuestionDetectorService } from '../../services/question-detector.service';
import { LabelingService } from '../../services/labeling.service';
import { GradesService } from '../../services/grades.service';
import { LabelingBookService } from '../../services/labeling-book.service';
import { BookImportService } from '../../services/book-import.service';
import { QuickAddService } from '../../services/quick-add.service';
import { AuthService } from '../../services/auth.service';
import { BookImportJobDetail, BookImportJobTest } from '../../models/book-import';
import { LabelingBook, LabelingBookPageInfo } from '../../models/labeling-book';
import { LabelingCropDuplicateDialogComponent } from './labeling-crop-duplicate-dialog/labeling-crop-duplicate-dialog.component';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { Grade } from '../../models/student';
import {
    DetectionSource,
    LabelingAiModel,
    LabelingPage,
    LabelingPromptState,
    LabelingResult,
    QuestionBankSharing,
} from '../../models/labeling';
import { translocoTestingModule } from '../../shared/testing/transloco-testing';
import labelingTr from '../../../../public/i18n/labeling/tr.json';
import bookImportsTr from '../../../../public/i18n/book-imports/tr.json';

interface StubAnswer {
    label: string;
    isCorrect: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
}
interface StubRegion {
    name: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    answers?: StubAnswer[];
    passageId?: string;
}

/** Gerçek tuval yerine; `@ViewChild(ImageSelectorComponent)` bu stub'ı DI token'ı üzerinden bulur. */
@Component({
    selector: 'app-image-selector',
    standalone: true,
    template: '',
    changeDetection: ChangeDetectionStrategy.Eager,
    providers: [{ provide: ImageSelectorComponent, useExisting: forwardRef(() => ImageSelectorStub) }],
})
class ImageSelectorStub {
    @Input()
    navigationLocked = false;
    @Input()
    advanceOnTrain = true;
    @Input()
    externalDetection = false;
    @Input()
    busyLabel: string | null = null;
    @Output()
    trained = new EventEmitter<TrainedPage>();
    @Output()
    pageReady = new EventEmitter<string>();
    @Output()
    manualSaved = new EventEmitter<string>();
    readonly detectionSource = signal<DetectionSource | null>(null);
    /** Kaydedilmemiş elle düzeltme var mı (gerçek bileşende kutular ile son uygulanan tespit farkı). */
    unsaved = false;
    readonly sendingToFix = signal(false);
    readonly pageLoading = signal(false);
    readonly inProgress = signal(false);
    readonly selectionMode = signal<string | null>(null);
    readonly selectionModeLocked = signal<string | null>(null);
    readonly answerCount = signal(4);
    readonly autoAlign = signal(false);
    readonly imageData = signal<string | null>(null);
    readonly pageLoadFailed = signal(false);
    readonly predictFailed = signal(false);
    readonly regions = signal<StubRegion[]>([]);
    readonly passages = signal<{ id: string; x: number; y: number; width: number; height: number; showPassageFirst?: boolean }[]>([]);
    setPassageForQuestion = vi.fn().mockName('setPassageForQuestion').mockImplementation((name: string, passageId: string) =>
        this.regions.update((all) => all.map((r) => (r.name === name ? { ...r, passageId } : r)))
    );
    /** Soru tipi (ad → tip); tanımsız = mcq. */
    interactionTypes: Record<string, string> = {};
    getInteractionType = vi.fn().mockName('getInteractionType').mockImplementation((name: string) => this.interactionTypes[name] ?? 'mcq');
    /** Issue #578: blok türü (ad → tür); tanımsız = mcq_question. */
    blockKinds: Record<string, string> = {};
    isMcqRegion = vi.fn().mockName('isMcqRegion').mockImplementation(
        (name: string) => (this.blockKinds[name] ?? 'mcq_question') === 'mcq_question' && (this.interactionTypes[name] ?? 'mcq') === 'mcq'
    );
    getBlockKind = vi.fn().mockName('getBlockKind').mockImplementation((name: string) => this.blockKinds[name] ?? 'mcq_question');
    setBlockKind = vi.fn().mockName('setBlockKind');
    setActivityComponent = vi.fn().mockName('setActivityComponent');
    /** Issue #579: yeni tespitte artar; taslaklar sıfırlanır. */
    readonly detectionRevision = signal(0);
    setActivityInteraction = vi.fn().mockName('setActivityInteraction');
    applyInteractionDraft = vi.fn().mockName('applyInteractionDraft').mockReturnValue('applied');
    ensureQuestionsValid = vi.fn().mockName('ensureQuestionsValid').mockReturnValue(true);
    loaded: File[] = [];
    /** Gerçek bileşen gibi: yükleme anında eski sayfa durumu silinir, görsel okunmuş sayılır. */
    loadFile = vi.fn().mockName('loadFile').mockImplementation((file: File) => {
        this.loaded.push(file);
        this.pageLoadFailed.set(false);
        this.predictFailed.set(false);
        this.regions.set([]);
        const data = `data:image/webp;base64,${btoa(file.name)}`;
        this.imageData.set(data);
        if (this.externalDetection) {
            // Gerçek bileşen: görsel okununca `pageReady` yayılır (tespit üst komponentin kararına kalır).
            queueMicrotask(() => this.pageReady.emit(data));
        }
    });
    private seq = 0;
    beginExternalDetection = vi.fn().mockName('beginExternalDetection').mockImplementation(() => ++this.seq);
    applyExternalPrediction = vi.fn().mockName('applyExternalPrediction');
    failExternalDetection = vi.fn().mockName('failExternalDetection');
    hasUnsavedEdits = vi.fn().mockName('hasUnsavedEdits').mockImplementation(() => this.unsaved);
    alignAllAnswers = vi.fn().mockName('alignAllAnswers');
    sendToFix = vi.fn().mockName('sendToFix');
    predict = vi.fn().mockName('predict');
    recomputeWarnings = vi.fn().mockName('recomputeWarnings');
    inspector: unknown = null;
    getActiveInspector = vi.fn().mockName('getActiveInspector').mockImplementation(() => this.inspector);
    selectNextQuestion = vi.fn().mockName('selectNextQuestion');
    selectPreviousQuestion = vi.fn().mockName('selectPreviousQuestion');
    removeAnswer = vi.fn().mockName('removeAnswer');
    setCorrectAnswer = vi.fn().mockName('setCorrectAnswer');
    alignAnswers = vi.fn().mockName('alignAnswers');
    selectAnswerMode = vi.fn().mockName('selectAnswerMode');
    removeQuestion = vi.fn().mockName('removeQuestion');
    lockSelectionMode = vi.fn().mockName('lockSelectionMode').mockImplementation((mode: string | null) => {
        this.selectionModeLocked.set(mode);
        this.selectionMode.set(mode);
    });
}

function image(name: string, content = name): File {
    const file = new File([content], name, { type: 'image/webp' });
    Object.defineProperty(file, 'webkitRelativePath', { value: `kitap/${name}` });
    return file;
}

/** Elle çözülen hash: dosya adına göre bekletilebilir. */
function controllableHash(pendingNames: string[] = []) {
    const resolvers = new Map<string, (id: string) => void>();
    const hash = (file: File) => pendingNames.includes(file.name)
        ? new Promise<string>((resolve) => resolvers.set(file.name, resolve))
        : Promise.resolve(`id-${file.name}`);
    return { hash, release: (name: string) => resolvers.get(name)?.(`id-${name}`) };
}

/**
 * Sürmekte olan gerçek tarayıcı async'leri (dosya okuma + SHA-256). Sayfa açılışı `void` ile başlar ve `predict`'ten
 * önce iki kez hash'lenir; tam koşunun yükü altında bunlar sabit sayıda turda bitmeyebilir (flaky predict testi).
 */
const pendingNative = new Set<Promise<unknown>>();

function trackNative<T>(promise: Promise<T>): Promise<T> {
    pendingNative.add(promise);
    const done = () => pendingNative.delete(promise);
    promise.then(done, done);
    return promise;
}

/** Tüm bekleyen mikro görevler + gerçek async (dosya okuma, crypto.subtle) tamamlansın. */
async function settle(fixture: ComponentFixture<LabelingComponent>): Promise<void> {
    for (let round = 0; round < 10; round++) {
        await Promise.allSettled([...pendingNative]);
        for (let i = 0; i < 20; i++) {
            await new Promise((resolve) => setTimeout(resolve, 0));
        }
        if (pendingNative.size === 0) {
            break;
        }
    }
    fixture.detectChanges();
}

describe('LabelingComponent', () => {
    let fixture: ComponentFixture<LabelingComponent>;
    let component: LabelingComponent;
    let detector: MockedObject<QuestionDetectorService>;
    let labelingApi: MockedObject<LabelingService>;
    let gradesApi: MockedObject<GradesService>;
    const GRADES: Grade[] = [{ id: 4, name: '4. Sınıf' }, { id: 5, name: '5. Sınıf' }];
    /** `setup` öncesi değiştirilebilir: sınıf listesi yanıtı. */
    let gradesResponse: Observable<Grade[]>;
    let booksApi: MockedObject<LabelingBookService>;
    /** `setup` öncesi değiştirilebilir: kitap listesi yanıtı (varsayılan boş → kitap seçimi gizli). */
    let booksResponse: Observable<LabelingBook[]>;
    let bookImportsApi: MockedObject<BookImportService>;
    let quickAddApi: MockedObject<QuickAddService>;
    /** `setup` öncesi değiştirilebilir: açılış adresi (#1023 düzeltme modu sorgu parametreleri). */
    let routeUrl: string;
    /** `setup` içinde mock'lar kurulduktan sonra, bileşen oluşmadan önce çağrılır. */
    let beforeCreate: (() => void) | null;
    /** `setup` öncesi değiştirilebilir: oturumun realm rolleri (varsayılan içerik ekibi; #1060 öğretmen düzeltmesi). */
    let roles: string[];

    function selector(): ImageSelectorStub {
        return fixture.debugElement.query((de) => de.componentInstance instanceof ImageSelectorStub)
            .componentInstance as ImageSelectorStub;
    }

    async function pickFolder(files: File[]): Promise<void> {
        const input = document.createElement('input');
        Object.defineProperty(input, 'files', { value: files });
        await component.onFolderSelected({ target: input } as unknown as Event);
        await settle(fixture);
    }

    async function setup(labeledIds: string[] = [], fail = false, aiModels: LabelingAiModel[] = []): Promise<void> {
        detector = {
            getLabeledPages: vi.fn().mockName("QuestionDetectorService.getLabeledPages")
        } as unknown as MockedObject<QuestionDetectorService>;
        detector.getLabeledPages.mockReturnValue(fail ? throwError(() => new Error('down')) : of({ pageIds: labeledIds }));
        labelingApi = {
            getAiModels: vi.fn().mockName("LabelingService.getAiModels"),
            getPage: vi.fn().mockName("LabelingService.getPage"),
            aiDetect: vi.fn().mockName("LabelingService.aiDetect"),
            saveManual: vi.fn().mockName("LabelingService.saveManual"),
            saveToBank: vi.fn().mockName("LabelingService.saveToBank"),
            activityStructure: vi.fn().mockName("LabelingService.activityStructure")
        } as unknown as MockedObject<LabelingService>;
        labelingApi.getAiModels.mockReturnValue(of(aiModels));
        gradesApi = {
            getGrades: vi.fn().mockName("GradesService.getGrades")
        } as unknown as MockedObject<GradesService>;
        gradesApi.getGrades.mockReturnValue(gradesResponse);
        booksApi = {
            list: vi.fn().mockName("LabelingBookService.list"),
            getPage: vi.fn().mockName("LabelingBookService.getPage")
        } as unknown as MockedObject<LabelingBookService>;
        booksApi.list.mockReturnValue(booksResponse);
        booksApi.getPage.mockReturnValue(throwError(() => ({ status: 404 })));
        // Varsayılan: sayfanın kaydı yok (404 → null).
        labelingApi.getPage.mockReturnValue(throwError(() => ({ status: 404 })));
        bookImportsApi = {
            get: vi.fn().mockName('BookImportService.get'),
            pageImage: vi.fn().mockName('BookImportService.pageImage'),
            replacePage: vi.fn().mockName('BookImportService.replacePage'),
            pageDrafts: vi.fn().mockName('BookImportService.pageDrafts').mockReturnValue(of([])),
            // #1429: varsayılan taslaklardan kurulamadı → eski yol (kayıtlı tespit).
            pageLayout: vi.fn().mockName('BookImportService.pageLayout').mockReturnValue(of({ success: false, predictions: [] })),
        } as unknown as MockedObject<BookImportService>;
        quickAddApi = {
            get: vi.fn().mockName('QuickAddService.get'),
            photo: vi.fn().mockName('QuickAddService.photo'),
            replacePage: vi.fn().mockName('QuickAddService.replacePage'),
            pageDrafts: vi.fn().mockName('QuickAddService.pageDrafts').mockReturnValue(of([])),
        } as unknown as MockedObject<QuickAddService>;
        beforeCreate?.();
        TestBed.configureTestingModule({
            imports: [LabelingComponent, translocoTestingModule({ langs: { 'labeling/tr': labelingTr, 'book-imports/tr': bookImportsTr } })],
            providers: [
                provideNoopAnimations(),
                provideRouter([]),
                { provide: BookImportService, useValue: bookImportsApi },
                { provide: QuickAddService, useValue: quickAddApi },
                { provide: QuestionDetectorService, useValue: detector },
                { provide: LabelingBookService, useValue: booksApi },
                { provide: LabelingService, useValue: labelingApi },
                { provide: GradesService, useValue: gradesApi },
                { provide: AuthService, useValue: { hasRealmRole: (role: string) => roles.includes(role) } },
            ],
        });
        TestBed.overrideComponent(LabelingComponent, {
            remove: { imports: [ImageSelectorComponent] },
            add: { imports: [ImageSelectorStub] },
        });
        if (routeUrl !== '/') {
            await TestBed.inject(Router).navigateByUrl(routeUrl);
        }
        fixture = TestBed.createComponent(LabelingComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        await settle(fixture);
    }

    beforeEach(() => {
        roles = ['QuestionTrainer'];
        pendingNative.clear();
        const digest = crypto.subtle.digest.bind(crypto.subtle);
        vi.spyOn(crypto.subtle, 'digest').mockImplementation((algorithm: AlgorithmIdentifier, data: BufferSource) =>
            trackNative(digest(algorithm, data)));
        const arrayBuffer = Blob.prototype.arrayBuffer;
        vi.spyOn(Blob.prototype, 'arrayBuffer').mockImplementation(function (this: Blob) {
            return trackNative(arrayBuffer.call(this));
        });
        localStorage.removeItem('labeling.answerCount');
        localStorage.removeItem('labeling.source');
        localStorage.removeItem('labeling.aiModel');
        localStorage.removeItem('labeling.gradeId');
        localStorage.removeItem('labeling.bookId');
        localStorage.removeItem('labeling.bankSharing');
        localStorage.removeItem('labeling.recentFolders');
        gradesResponse = of(GRADES);
        booksResponse = of([]);
        routeUrl = '/';
        beforeCreate = null;
    });

    afterEach(() => {
        vi.mocked(crypto.subtle.digest).mockRestore();
        vi.mocked(Blob.prototype.arrayBuffer).mockRestore();
    });

    it('init_LoadsLabeledPagesAndPassesTrainingInputsToSelector', async () => {
        await setup();

        expect(detector.getLabeledPages).toHaveBeenCalled();
        const stub = selector();
        expect(stub.navigationLocked).toBe(true);
        expect(stub.advanceOnTrain).toBe(false);
    });

    it('folderPick_KeepsOnlyImagesAndLoadsFirstPageByName', async () => {
        await setup();
        const json = new File(['{}'], 'question-coordinates.json', { type: 'application/json' });

        await pickFolder([image('p2.webp'), json, image('p1.webp')]);

        expect(component.totalImages()).toBe(2);
        expect(selector().loaded.length).toBe(1);
        expect(component.currentPath()).toBe('kitap/p1.webp');
        // açık sayfa + arka planda bulunan aday: biri havuzda değil, biri önceden seçilmiş
        expect(component.remaining()).toBe(1);
    });

    it('noFolder_NoRecents_ShowsThreeSteps (#867)', async () => {
        await setup();

        const steps = fixture.nativeElement.querySelectorAll('[data-testid="labeling-steps"] li');
        expect(steps.length).toBe(3);
        expect(fixture.nativeElement.querySelector('[data-testid="labeling-recent"]')).toBeNull();
    });

    it('folderPick_RemembersFolderAndPage_ThenListsItWithResume (#867)', async () => {
        const done = image('page_112.webp');
        await setup([await pageIdOf(done)]);

        await pickFolder([done, image('page_113.webp'), image('page_114.webp')]);

        const stored = JSON.parse(localStorage.getItem('labeling.recentFolders')!);
        expect(stored[0]).toMatchObject({ name: 'kitap', total: 3, position: 2, page: 113 });

        // Sayfa yeniden açılınca (klasör seçilmeden) son klasör "Devam et · s. 113" ile listelenir.
        fixture.destroy();
        fixture = TestBed.createComponent(LabelingComponent);
        fixture.detectChanges();
        await settle(fixture);
        const row = fixture.nativeElement.querySelector('[data-testid="labeling-recent-row"]') as HTMLElement;
        expect(row.textContent).toContain('kitap');
        expect(row.textContent).toContain('2 / 3');
        expect(row.querySelector('[data-testid="labeling-resume"]')?.textContent).toContain(
            labelingTr.recent.resume.replace('{{page}}', '113'));
        expect(fixture.nativeElement.querySelector('[data-testid="labeling-steps"]')).toBeNull();
    });

    it('folderPick_AllLabeled_RemembersFolderAsDone (#867)', async () => {
        const a = image('a.webp');
        await setup([await pageIdOf(a)]);

        await pickFolder([a]);

        const stored = JSON.parse(localStorage.getItem('labeling.recentFolders')!);
        expect(stored[0]).toMatchObject({ name: 'kitap', total: 1, position: 1 });
    });

    it('folderPick_SkipsAlreadyLabeledPages', async () => {
        const labeledFile = image('done.webp');
        await setup([await pageIdOf(labeledFile)]);

        await pickFolder([labeledFile, image('todo.webp')]);

        expect(selector().loaded.map((f) => f.name)).toEqual(['todo.webp']);
        expect(component.skippedLabeled()).toBe(1);
    });

    it('folderPick_AllLabeled_ShowsAllDone', async () => {
        const a = image('a.webp');
        await setup([await pageIdOf(a)]);

        await pickFolder([a]);

        expect(component.finished()).toBe(true);
        expect(selector().loadFile).not.toHaveBeenCalled();
        expect(fixture.nativeElement.textContent).toContain(labelingTr.allDone);
    });

    it('skip_LoadsAnotherPageWithoutTrainingAndNeverRepeats', async () => {
        await setup();
        await pickFolder([image('a.webp'), image('b.webp')]);

        component.skip();
        await settle(fixture);

        const names = selector().loaded.map((f) => f.name);
        expect(names.length).toBe(2);
        expect(new Set(names).size).toBe(2);
        expect(component.passedThisSession()).toBe(1);
        expect(selector().sendToFix).not.toHaveBeenCalled();

        component.skip();
        await settle(fixture);
        expect(component.finished()).toBe(true);
    });

    it('train_SendsCompletePageThenOnTrainedCountsAndAdvances', async () => {
        await setup();
        await pickFolder([image('a.webp'), image('b.webp')]);
        const firstId = component.current()!.pageId;

        component.train();
        expect(selector().sendToFix).toHaveBeenCalledTimes(1);
        expect(selector().sendToFix).toHaveBeenCalledWith(true);

        selector().trained.emit({ pageId: firstId, emptyPage: false, added: 3 });
        await settle(fixture);

        expect(component.trainedThisSession()).toBe(1);
        expect(selector().loaded.length).toBe(2);
        expect(component.current()!.pageId).not.toBe(firstId);
    });

    it('train_WhileSending_Ignored', async () => {
        await setup();
        await pickFolder([image('a.webp')]);
        selector().sendingToFix.set(true);
        fixture.detectChanges();

        component.train();
        component.skip();

        expect(selector().sendToFix).not.toHaveBeenCalled();
        expect(component.passedThisSession()).toBe(0);
    });

    it('labeledPagesError_ShowsRetryAndRetryStartsPicking', async () => {
        await setup([], true);
        expect(component.labeledError()).toBe(true);
        expect(fixture.nativeElement.textContent).toContain(labelingTr.retry);

        await pickFolder([image('a.webp')]);
        expect(selector().loadFile).not.toHaveBeenCalled();

        detector.getLabeledPages.mockReturnValue(of({ pageIds: [] }));
        await component.retryLabeledPages();
        await settle(fixture);

        expect(component.labeledError()).toBe(false);
        expect(selector().loaded.length).toBe(1);
    });

    it('setAnswerCount_UpdatesSelectorAndPersists', async () => {
        await setup();

        component.setAnswerCount(5);
        fixture.detectChanges(); // effect tuvale aktarır

        expect(selector().answerCount()).toBe(5);
        expect(selector().recomputeWarnings).toHaveBeenCalled();
        expect(localStorage.getItem('labeling.answerCount')).toBe('5');
    });

    it('keyN_SkipsWhenNotTyping', async () => {
        await setup();
        await pickFolder([image('a.webp'), image('b.webp')]);

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n' }));
        await settle(fixture);

        expect(component.passedThisSession()).toBe(1);
    });

    // --- Kod incelemesi düzeltmeleri ---

    it('folderReselect_WhilePrefetchPending_OldCandidateDoesNotLeak', async () => {
        await setup();
        const control = controllableHash(['a2.webp']);
        component.hashFile = control.hash;
        await pickFolder([image('a1.webp'), image('a2.webp')]); // a1 açık, a2'nin hash'i bekliyor

        await pickFolder([image('b1.webp')]);
        control.release('a2.webp');
        await settle(fixture);

        expect(component.current()?.file.name).toBe('b1.webp');
        component.skip();
        await settle(fixture);
        expect(selector().loaded.map((f) => f.name)).toEqual(['a1.webp', 'b1.webp']);
        expect(component.finished()).toBe(true);
    });

    it('remaining_DoesNotDropWhilePrefetchHashInFlight', async () => {
        await setup();
        const control = controllableHash(['a2.webp', 'a3.webp']);
        component.hashFile = control.hash;

        await pickFolder([image('a1.webp'), image('a2.webp'), image('a3.webp')]);

        expect(component.remaining()).toBe(2);
    });

    it('folderChange_WhileTrainingPending_ResponseDoesNotCountInNewSession', async () => {
        await setup();
        component.hashFile = controllableHash().hash;
        await pickFolder([image('a1.webp')]);
        component.train();

        await pickFolder([image('b1.webp'), image('b2.webp')]);
        const shownBefore = selector().loaded.length;
        selector().trained.emit({ pageId: 'id-a1.webp', emptyPage: false, added: 1 });
        await settle(fixture);

        expect(component.trainedThisSession()).toBe(0);
        expect(selector().loaded.length).toBe(shownBefore);

        // id yine de kümeye yazıldı: aynı dosya tekrar seçilirse atlanır.
        await pickFolder([image('a1.webp')]);
        expect(component.skippedLabeled()).toBe(1);
        expect(component.finished()).toBe(true);
    });

    it('pageLoadFailure_CanTrainFalseAndHintShown', async () => {
        await setup();
        await pickFolder([image('a.webp')]);
        expect(component.canTrain()).toBe(true);

        selector().pageLoadFailed.set(true);
        selector().imageData.set(null);
        fixture.detectChanges();

        expect(component.canTrain()).toBe(false);
        component.train();
        expect(selector().sendToFix).not.toHaveBeenCalled();
        expect(fixture.nativeElement.textContent).toContain(labelingTr.pageLoadFailedHint);
        expect(component.canSkip()).toBe(true);
    });

    it('predictFailure_EmptyRegions_CanTrainFalseUntilBoxesDrawn', async () => {
        await setup();
        await pickFolder([image('a.webp')]);

        selector().predictFailed.set(true);
        fixture.detectChanges();

        expect(component.canTrain()).toBe(false);
        expect(fixture.nativeElement.textContent).toContain(labelingTr.predictFailedHint);

        selector().regions.set([{ name: 'Soru 1' }]);
        fixture.detectChanges();
        expect(component.canTrain()).toBe(true);
    });

    it('onTrained_ServerPageIdMismatch_NotCountedNoAdvanceShowsError', async () => {
        await setup();
        const snackBar = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);
        await pickFolder([image('a.webp'), image('b.webp')]);
        const candidate = component.current()!;

        component.train();
        selector().trained.emit({ pageId: 'ffffffffffffffff', emptyPage: true, added: 0 });
        await settle(fixture);

        expect(component.trainedThisSession()).toBe(0);
        expect(component.current()).toBe(candidate);
        expect(selector().loaded.length).toBe(1);
        expect(snackBar).toHaveBeenCalledWith(labelingTr.pageIdMismatch, labelingTr.ok, expect.any(Object));
    });

    it('align_OneShotAlignmentAndAutoAlignStaysOff', async () => {
        await setup();
        await pickFolder([image('a.webp')]);
        selector().autoAlign.set(true);
        component.setAnswerCount(3); // effect yeniden çalışır
        fixture.detectChanges();
        // Sayfa açılışındaki varsayılan YOLO tespiti (predict) sayılmaz; yalnız hizalama sırasında çağrı aranır.
        selector().predict.mockClear();

        component.align();

        expect(selector().alignAllAnswers).toHaveBeenCalledTimes(1);
        expect(selector().predict).not.toHaveBeenCalled();
        expect(selector().autoAlign()).toBe(false);
    });

    describe('inspector', () => {
        function inspectorEl(): HTMLElement | null {
            return fixture.nativeElement.querySelector('.lb-inspector');
        }

        async function openPageWithQuestion(
            answerLabels: string[],
            blockKind = 'mcq_question',
            activityComponent: string | null = null
        ): Promise<void> {
            await setup();
            await pickFolder([image('a.webp')]);
            selector().regions.set([{ name: 'q1' }, { name: 'q2' }]);
            selector().inspector = {
                index: 1,
                no: 2,
                name: 'q2',
                blockKind,
                activityComponent,
                answers: answerLabels.map((label, i) => ({ id: i + 1, label, isCorrect: i === 1 })),
            };
            fixture.detectChanges();
        }

        describe('blok türü (#578)', () => {
            function selectValue(css: string): unknown {
                return fixture.debugElement.query(By.css(css)).injector.get(MatSelect).value;
            }

            it('kindSelect_ShowsCurrentKindAndForwardsChange', async () => {
                await openPageWithQuestion(['A', 'B', 'C', 'D']);
                const el = inspectorEl()!;
                expect(selectValue('.lb-kind-select')).toBe('mcq_question');
                // Soru: şıklar görünür, bileşen seçimi yok.
                expect(el.querySelectorAll('.lb-choice').length).toBe(4);
                expect(el.querySelector('.lb-component-select')).toBeNull();

                component.insSetKind('info_box');

                expect(selector().setBlockKind).toHaveBeenCalledWith(1, 'info_box');
            });

            it('nonQuestionKind_HidesAnswersAndShowsHint', async () => {
                await openPageWithQuestion([], 'noise');
                const el = inspectorEl()!;
                expect(el.querySelector('.lb-choice')).toBeNull();
                expect(el.querySelector('.lb-activity-label')).toBeNull();
                expect(el.querySelector('.lb-kind__hint')?.textContent).toContain(labelingTr.inspector.kind.hint.noise);
            });

            it('activityKind_ShowsComponentSelectAndForwardsChange', async () => {
                await openPageWithQuestion([], 'activity', 'A');
                const el = inspectorEl()!;
                expect(el.querySelector('.lb-component-select')).not.toBeNull();
                expect(selectValue('.lb-component-select')).toBe('A');

                component.insSetComponent('C');

                expect(selector().setActivityComponent).toHaveBeenCalledWith(1, 'C');
            });

            it('legend_VisibleOnlyForClaudeSourceOrClaudeBasedManual', async () => {
                await openPageWithQuestion(['A']);
                const legend = () => fixture.nativeElement.querySelector('.lb-legend') as HTMLElement | null;
                expect(legend()).toBeNull();

                selector().detectionSource.set({ kind: 'Ai', modelName: 'claude-a' });
                fixture.detectChanges();
                expect(legend()!.querySelectorAll('.lb-legend__item').length).toBe(5);
                expect(legend()!.textContent).toContain(labelingTr.inspector.kind.types.info_box);

                selector().detectionSource.set({ kind: 'Model' });
                fixture.detectChanges();
                expect(legend()).toBeNull();

                selector().detectionSource.set({ kind: 'Manual', base: { source: 'Ai', modelName: 'claude-a' } });
                fixture.detectChanges();
                expect(legend()).not.toBeNull();
            });

            it('whileSending_KindChangeIgnored', async () => {
                await openPageWithQuestion(['A'], 'activity');
                selector().sendingToFix.set(true);

                component.insSetKind('mcq_question');
                component.insSetComponent('A');

                expect(selector().setBlockKind).not.toHaveBeenCalled();
                expect(selector().setActivityComponent).not.toHaveBeenCalled();
            });
        });

        it('showsSelectedQuestionAnswersAndCountMismatch', async () => {
            await openPageWithQuestion(['A', 'B', 'C']);
            const el = inspectorEl()!;
            expect(el.querySelector('.lb-badge')?.textContent).toContain('S2');
            expect(el.querySelectorAll('.lb-choice').length).toBe(3);
            expect(el.querySelector('.lb-count--warn')?.textContent).toContain('3/4');
            // Tuvalde seçilen şık (isCorrect) müfettişte seçili görünür.
            const selected = el.querySelectorAll('.lb-choice.is-selected');
            expect(selected.length).toBe(1);
            expect(selected[0].textContent).toContain('B');
        });

        it('actionsTargetSelectedQuestion', async () => {
            await openPageWithQuestion(['A', 'B', 'C', 'D']);
            expect(inspectorEl()!.querySelector('.lb-count--warn')).toBeNull();
            component.insSelectAnswer(3);
            component.insRemoveAnswer(2);
            component.insAlignAnswers();
            component.insDrawAnswer();
            component.insRemoveQuestion();
            component.insSelectNext();
            expect(selector().setCorrectAnswer).toHaveBeenCalledWith(1, 3, 1);
            expect(selector().removeAnswer).toHaveBeenCalledWith(1, 2);
            expect(selector().alignAnswers).toHaveBeenCalledWith(1, true);
            expect(selector().selectAnswerMode).toHaveBeenCalledWith(1);
            expect(selector().removeQuestion).toHaveBeenCalledWith(1);
            expect(selector().selectNextQuestion).toHaveBeenCalled();
        });

        it('whileSending_EditsIgnored', async () => {
            await openPageWithQuestion(['A', 'B', 'C', 'D']);
            selector().sendingToFix.set(true);
            component.insRemoveQuestion();
            component.insRemoveAnswer(0);
            expect(selector().removeQuestion).not.toHaveBeenCalled();
            expect(selector().removeAnswer).not.toHaveBeenCalled();
        });

        it('toggleHidesPanel', async () => {
            await openPageWithQuestion(['A']);
            component.toggleInspector();
            fixture.detectChanges();
            expect(inspectorEl()).toBeNull();
        });
    });

    describe('kaynak akışı (Manuel / Model / Claude)', () => {
        const model: LabelingAiModel = {
            id: 'claude-a',
            displayName: 'Claude A',
            inputUsdPerMTok: 3,
            outputUsdPerMTok: 15,
            isDefault: true,
        };
        const other: LabelingAiModel = { ...model, id: 'claude-b', displayName: 'Claude B', isDefault: false };

        function prediction(x: number) {
            return { success: true, predictions: [{ class_id: 0, x, y: 2, width: 3, height: 4, subpredictions: [] }] };
        }

        function manualResult(x: number): LabelingResult {
            return {
                source: 'Manual',
                modelName: '',
                predictions: prediction(x),
                baseSource: 'Model',
                baseModelName: null,
                inputTokens: null,
                outputTokens: null,
                estimatedCostUsd: null,
                promptVersion: null,
                createdByName: 'Eğitmen',
                createdAt: '2026-10-22T00:00:00Z',
                updatedAt: '2026-10-22T00:00:00Z',
            };
        }

        function aiResult(modelName: string): LabelingResult {
            return { ...manualResult(7), source: 'Ai', modelName, baseSource: null };
        }

        function pageWith(results: LabelingResult[]): LabelingPage {
            return { imageSha256: 'f'.repeat(64), width: 100, height: 100, results };
        }

        function aiResponse(modelName: string, origin: 'live' | 'cached' = 'live') {
            return { origin, imageSha256: 'f'.repeat(64), result: aiResult(modelName) };
        }

        /** Snackbar eylemi test tarafından tetiklenir. */
        function controllableSnackBar(): Subject<void> {
            const action = new Subject<void>();
            vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue({ onAction: () => action.asObservable() } as never);
            return action;
        }

        function toggle(value: string, groupValue: string | null): MatButtonToggleChange {
            return { value, source: { buttonToggleGroup: { value: groupValue } } } as unknown as MatButtonToggleChange;
        }

        it('onPageReady_ManualRecordExists_AppliesManualAndSkipsYoloAndClaude', async () => {
            await setup([], false, [model]);
            labelingApi.getPage.mockReturnValue(of(pageWith([manualResult(1)])));
            labelingApi.aiDetect.mockReturnValue(of(aiResponse('claude-a')));

            await pickFolder([image('a.webp')]);

            expect(selector().applyExternalPrediction).toHaveBeenCalledWith(expect.any(Number), prediction(1), { kind: 'Manual', base: { source: 'Model', modelName: null, promptVersion: null } });
            expect(selector().predict).not.toHaveBeenCalled();
            expect(labelingApi.aiDetect).not.toHaveBeenCalled();
        });

        it('onPageReady_NoRecord_PreferredModel_RunsYoloPredict', async () => {
            await setup([], false, [model]);

            await pickFolder([image('a.webp')]);

            expect(selector().predict).toHaveBeenCalledTimes(1);
            expect(labelingApi.aiDetect).not.toHaveBeenCalled();
            expect(selector().applyExternalPrediction).not.toHaveBeenCalled();
        });

        it('onPageReady_NoRecord_PreferredAi_RunsClaudeWithoutForce', async () => {
            localStorage.setItem('labeling.source', 'Ai');
            await setup([], false, [model]);
            labelingApi.aiDetect.mockReturnValue(of(aiResponse('claude-a')));

            await pickFolder([image('a.webp')]);

            expect(labelingApi.aiDetect).toHaveBeenCalledTimes(1);

            expect(labelingApi.aiDetect).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-a', force: false, bookLayout: false }));
            expect(selector().applyExternalPrediction).toHaveBeenCalledWith(expect.any(Number), prediction(7), { kind: 'Ai', modelName: 'claude-a', promptVersion: null });
            expect(selector().predict).not.toHaveBeenCalled();
        });

        it('onPageReady_PreferredAiFails_ShowsServerMessageAndFallsBackToYolo', async () => {
            localStorage.setItem('labeling.source', 'Ai');
            await setup([], false, [model]);
            labelingApi.aiDetect.mockReturnValue(throwError(() => ({ error: { message: 'Claude kullanılamıyor' } })));
            const snackBar = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);
            vi.spyOn(console, 'error').mockReturnValue(undefined);

            await pickFolder([image('a.webp')]);

            expect(selector().failExternalDetection).toHaveBeenCalled();
            expect(selector().predict).toHaveBeenCalledTimes(1);
            expect(snackBar).toHaveBeenCalledWith('Claude kullanılamıyor', expect.any(String), expect.any(Object));
        });

        it('onSourceToggle_NoUnsavedEdits_AppliesImmediatelyAndRestoresGroupValue', async () => {
            await setup([], false, [model]);
            await pickFolder([image('a.webp')]);
            selector().detectionSource.set({ kind: 'Manual', base: null });
            selector().predict.mockClear();

            const change = toggle('Model', 'Manual');
            component.onSourceToggle(change);

            expect(selector().predict).toHaveBeenCalledTimes(1);
            expect(localStorage.getItem('labeling.source')).toBe('Model');
            // Grup, gösterilen kaynağı yansıtır (seçim onaya bağlı değil).
            expect(change.source.buttonToggleGroup.value).toBe('Manual');
        });

        it('onSourceToggle_UnsavedEdits_WaitsForConfirmThenAppliesAndSavesPreference', async () => {
            await setup([], false, [model]);
            await pickFolder([image('a.webp')]);
            selector().detectionSource.set({ kind: 'Model' });
            selector().unsaved = true;
            labelingApi.aiDetect.mockReturnValue(of(aiResponse('claude-a')));
            const action = controllableSnackBar();

            component.onSourceToggle(toggle('Ai', 'Model'));

            expect(labelingApi.aiDetect).not.toHaveBeenCalled();
            expect(localStorage.getItem('labeling.source')).toBeNull();

            action.next();
            await settle(fixture);

            expect(labelingApi.aiDetect).toHaveBeenCalledTimes(1);
            expect(localStorage.getItem('labeling.source')).toBe('Ai');
        });

        it('confirmDiscard_PageChangedBeforeConfirm_ActionIgnored', async () => {
            await setup([], false, [model]);
            await pickFolder([image('a.webp'), image('b.webp')]);
            selector().detectionSource.set({ kind: 'Model' });
            selector().unsaved = true;
            labelingApi.aiDetect.mockReturnValue(of(aiResponse('claude-a')));
            const action = controllableSnackBar();
            const dismiss = vi.spyOn(TestBed.inject(MatSnackBar), 'dismiss').mockReturnValue(undefined);
            component.onSourceToggle(toggle('Ai', 'Model'));

            component.skip();
            await settle(fixture);
            expect(dismiss).toHaveBeenCalled();

            action.next();
            await settle(fixture);

            expect(labelingApi.aiDetect).not.toHaveBeenCalled();
            expect(localStorage.getItem('labeling.source')).toBeNull();
        });

        it('setAiModel_UnsavedEdits_RevertsSelectAndAppliesOnConfirm', async () => {
            await setup([], false, [model, other]);
            await pickFolder([image('a.webp')]);
            selector().detectionSource.set({ kind: 'Ai', modelName: 'claude-a' });
            selector().unsaved = true;
            labelingApi.aiDetect.mockReturnValue(of(aiResponse('claude-b')));
            const action = controllableSnackBar();
            const event = { value: 'claude-b', source: { value: 'claude-a' } } as unknown as MatSelectChange;

            component.setAiModel(event);

            expect(event.source.value).toBe('claude-a');
            expect(component.aiModelId()).toBe('claude-a');
            expect(labelingApi.aiDetect).not.toHaveBeenCalled();

            action.next();
            await settle(fixture);

            expect(component.aiModelId()).toBe('claude-b');
            expect(labelingApi.aiDetect).toHaveBeenCalledTimes(1);
            expect(labelingApi.aiDetect).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-b', force: false }));
            expect(localStorage.getItem('labeling.aiModel')).toBe('claude-b');
        });

        it('setAiModel_NoUnsavedEdits_ReRunsClaudeWhenClaudeShown', async () => {
            await setup([], false, [model, other]);
            await pickFolder([image('a.webp')]);
            selector().detectionSource.set({ kind: 'Ai', modelName: 'claude-a' });
            labelingApi.aiDetect.mockReturnValue(of(aiResponse('claude-b')));

            component.setAiModel({ value: 'claude-b', source: { value: 'claude-a' } } as unknown as MatSelectChange);
            await settle(fixture);

            expect(component.aiModelId()).toBe('claude-b');
            expect(labelingApi.aiDetect).toHaveBeenCalledTimes(1);
            expect(labelingApi.aiDetect).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-b', force: false }));
        });

        it('askClaudeAgain_Confirmed_RunsForcedClaudeCall', async () => {
            await setup([], false, [model]);
            await pickFolder([image('a.webp')]);
            labelingApi.aiDetect.mockReturnValue(of(aiResponse('claude-a')));
            const action = controllableSnackBar();

            component.askClaudeAgain();
            expect(labelingApi.aiDetect).not.toHaveBeenCalled();

            action.next();
            await settle(fixture);

            expect(labelingApi.aiDetect).toHaveBeenCalledTimes(1);

            expect(labelingApi.aiDetect).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-a', force: true }));
        });

        it('askClaudeAgain_PageChangedBeforeConfirm_NoPaidCall', async () => {
            await setup([], false, [model]);
            await pickFolder([image('a.webp'), image('b.webp')]);
            labelingApi.aiDetect.mockReturnValue(of(aiResponse('claude-a')));
            const action = controllableSnackBar();

            component.askClaudeAgain();
            component.skip();
            await settle(fixture);
            action.next();
            await settle(fixture);

            expect(labelingApi.aiDetect).not.toHaveBeenCalled();
        });

        it('staleClaudeResponse_AfterPageChange_IsIgnored', async () => {
            await setup([], false, [model]);
            await pickFolder([image('a.webp'), image('b.webp')]);
            const late = new Subject<ReturnType<typeof aiResponse>>();
            labelingApi.aiDetect.mockReturnValue(late.asObservable());
            const action = controllableSnackBar();
            component.askClaudeAgain();
            action.next();
            await settle(fixture);
            expect(component.aiBusy()).toBe(true);

            component.skip();
            await settle(fixture);
            late.next(aiResponse('claude-a'));
            late.complete();
            await settle(fixture);

            expect(selector().applyExternalPrediction).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ kind: 'Ai' }));
            expect(component.aiBusy()).toBe(false);
        });

        it('onPageReady_LateRecordAfterPageChange_IsIgnored', async () => {
            await setup([], false, [model]);
            const lateA = new Subject<LabelingPage>();
            const pageB = pageWith([manualResult(2)]);
            labelingApi.getPage.mockReturnValueOnce(lateA.asObservable()).mockReturnValueOnce(of(pageB));

            await pickFolder([image('a.webp'), image('b.webp')]);
            component.skip();
            await settle(fixture);
            // A'nın kaydı B açıkken geç gelir: uygulanmamalı.
            lateA.next(pageWith([manualResult(1)]));
            lateA.complete();
            await settle(fixture);

            expect(selector().applyExternalPrediction).toHaveBeenCalledTimes(1);
            expect(selector().applyExternalPrediction).toHaveBeenCalledWith(expect.any(Number), prediction(2), expect.anything());
        });

        it('claudeResult_CarriesPromptVersionIntoDetectionSource', async () => {
            await setup([], false, [model]);
            await pickFolder([image('a.webp')]);
            labelingApi.aiDetect.mockReturnValue(of({ ...aiResponse('claude-a'), result: { ...aiResult('claude-a'), promptVersion: 3 } }));

            // Özel yöntem: onay diyaloğu olmadan doğrudan Claude çağrısı (sayfa + model zaten seçili).
            await component['runClaude'](false, false);
            await settle(fixture);

            expect(selector().applyExternalPrediction).toHaveBeenCalledWith(expect.any(Number), prediction(7), expect.objectContaining({ kind: 'Ai', modelName: 'claude-a', promptVersion: 3 }));
        });

        describe('Claude prompt diyaloğu (openPromptDialog)', () => {
            const promptState: LabelingPromptState = {
                active: {
                    version: 2,
                    questionInstruction: 'q {width}x{height}',
                    optionInstruction: 'o {width}x{height}',
                    questionPadding: 6,
                    optionPadding: 4,
                    expandQuestionToOptions: true,
                    createdByName: 'Eğitmen',
                    createdAt: '2026-10-22T00:00:00Z',
                },
                defaults: {
                    version: 0,
                    questionInstruction: 'dq',
                    optionInstruction: 'do',
                    questionPadding: 6,
                    optionPadding: 4,
                    expandQuestionToOptions: true,
                    createdByName: null,
                    createdAt: null,
                },
                history: [],
            };

            /** MatDialog.open → afterClosed(result); dönen değer çağrı sayısı için spy olarak tutulur. */
            function dialogClosesWith(result: LabelingPromptState | undefined) {
                const dialog = TestBed.inject(MatDialog);
                return vi.spyOn(dialog, 'open').mockReturnValue({ afterClosed: () => of(result) } as never);
            }

            it('openPromptDialog_OpensDialogWithoutAutoFocus', async () => {
                await setup([], false, [model]);
                const open = dialogClosesWith(undefined);

                component.openPromptDialog();

                expect(open).toHaveBeenCalledTimes(1);

                expect(open).toHaveBeenCalledWith(LabelingPromptDialogComponent, expect.objectContaining({ autoFocus: false }));
            });

            it('openPromptDialog_Cancelled_NoSnackbarAndNoClaudeCall', async () => {
                await setup([], false, [model]);
                await pickFolder([image('a.webp')]);
                selector().detectionSource.set({ kind: 'Ai', modelName: 'claude-a' });
                dialogClosesWith(undefined);
                const snackBar = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);

                component.openPromptDialog();
                await settle(fixture);

                expect(snackBar).not.toHaveBeenCalled();
                expect(labelingApi.aiDetect).not.toHaveBeenCalled();
            });

            it('openPromptDialog_SavedWithoutClaudeResult_ShowsSnackbarWithoutAction', async () => {
                await setup([], false, [model]);
                await pickFolder([image('a.webp')]);
                selector().detectionSource.set({ kind: 'Manual' });
                dialogClosesWith(promptState);
                const snackBar = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue({
                    onAction: () => new Subject<void>().asObservable(),
                } as never);

                component.openPromptDialog();
                await settle(fixture);

                expect(snackBar).toHaveBeenCalledTimes(1);
                expect(labelingApi.aiDetect).not.toHaveBeenCalled();
            });

            it('openPromptDialog_SavedWhileClaudeShown_ActionReAsksClaudeWithoutForce', async () => {
                await setup([], false, [model]);
                await pickFolder([image('a.webp')]);
                selector().detectionSource.set({ kind: 'Ai', modelName: 'claude-a', promptVersion: 1 });
                labelingApi.aiDetect.mockReturnValue(of(aiResponse('claude-a')));
                dialogClosesWith(promptState);
                const action = controllableSnackBar();

                component.openPromptDialog();
                expect(labelingApi.aiDetect).not.toHaveBeenCalled();

                action.next();
                await settle(fixture);

                // Yeni sürüm ile yeniden soruş: önbellek yok sayılmaz (force=false), yalnız mevcut sayfa için çağrılır.
                expect(labelingApi.aiDetect).toHaveBeenCalledTimes(1);

                // Yeni sürüm ile yeniden soruş: önbellek yok sayılmaz (force=false), yalnız mevcut sayfa için çağrılır.
                expect(labelingApi.aiDetect).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-a', force: false }));
            });

            it('openPromptDialog_SavedWhileClaudeShown_PageChangedBeforeAction_NoClaudeCall', async () => {
                await setup([], false, [model]);
                await pickFolder([image('a.webp'), image('b.webp')]);
                selector().detectionSource.set({ kind: 'Ai', modelName: 'claude-a' });
                labelingApi.aiDetect.mockReturnValue(of(aiResponse('claude-a')));
                dialogClosesWith(promptState);
                const action = controllableSnackBar();

                component.openPromptDialog();
                component.skip();
                await settle(fixture);
                action.next();
                await settle(fixture);

                expect(labelingApi.aiDetect).not.toHaveBeenCalled();
            });
        });
    });
    describe('soru bankası (#470)', () => {
        const savedBank = { savedAt: '2026-10-22T09:00:00Z', savedByName: 'Eğitmen', questionCount: 1 };
        const pageWithBank: LabelingPage = {
            imageSha256: 'abc', width: 320, height: 200, results: [],
            bank: { savedAt: '2026-10-22T08:00:00Z', savedByName: 'Önceki', questionCount: 2 },
        };

        function region(name: string, correct: number, x = 10.4, y = 9.6): StubRegion {
            return {
                name, x, y, width: 100, height: 80,
                answers: [0, 1, 2].map((i) => ({
                    label: String.fromCharCode(65 + i), isCorrect: i === correct, x: 12 + i * 25, y: 12, width: 20, height: 20,
                })),
            };
        }

        /** Sayfayı açar (isteğe bağlı mevcut bank kaydıyla) ve tuvalde verilen soruları hazır bırakır. */
        async function openPageWith(regions: StubRegion[], page: LabelingPage | null = null, gradeId: string | null = '5'): Promise<void> {
            if (gradeId != null) {
                localStorage.setItem('labeling.gradeId', gradeId);
            }
            await setup();
            if (page) {
                labelingApi.getPage.mockReturnValue(of(page));
            }
            await pickFolder([image('p1.webp')]);
            selector().regions.set(regions);
            fixture.detectChanges();
        }

        /** Snackbar'daki "Yine de kaydet" eylemi; `next()` ile tetiklenir. */
        function snackbarWithAction(): Subject<void> {
            const action = new Subject<void>();
            vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue({ onAction: () => action.asObservable() } as never);
            return action;
        }

        it('saveToBank_McqRegions_PostsRoundedBoxesWithCorrectIndexAndForceFalse', async () => {
            await openPageWith([region('S1', 1)]);
            labelingApi.saveToBank.mockReturnValue(of({ imageSha256: 'abc', bank: savedBank }));

            component.saveToBank();

            expect(labelingApi.saveToBank).toHaveBeenCalledTimes(1);
            const request = vi.mocked(labelingApi.saveToBank).mock.lastCall![0];
            expect(request.force).toBe(false);
            // Issue #826: öğretmenin varsayılanı Yalnız ben.
            expect(request.sharing).toBe(QuestionBankSharing.Private);
            expect(request.imageBase64).toMatch(/^data:image\/webp;base64,/);
            expect(request.questions).toEqual([
                {
                    x: 10, y: 10, width: 100, height: 80, correctOptionIndex: 1,
                    options: [
                        { x: 12, y: 12, width: 20, height: 20 },
                        { x: 37, y: 12, width: 20, height: 20 },
                        { x: 62, y: 12, width: 20, height: 20 },
                    ],
                },
            ]);
            expect(selector().ensureQuestionsValid).toHaveBeenCalledWith({ requireCorrectAnswer: true, skipInteractive: true });
            expect(component.bankRecord()?.questionCount).toBe(1);
            expect(component.bankSaving()).toBe(false);
        });

        it('saveToBank_PassageLinkedToAQuestion_IsSentWithItsQuestionIndex', async () => {
            await openPageWith([region('S1', 1), { ...region('S2', 0, 10, 200), passageId: 'p1' }]);
            selector().passages.set([{ id: 'p1', x: 5.2, y: 150, width: 120, height: 40.4 }]);
            labelingApi.saveToBank.mockReturnValue(of({ imageSha256: 'abc', bank: savedBank }));

            component.saveToBank();

            const request = vi.mocked(labelingApi.saveToBank).mock.lastCall![0];
            expect(request.passages).toEqual([{ x: 5, y: 150, width: 120, height: 40, questionIndexes: [1] }]);
        });

        it('saveToBank_ChosenSharing_IsSentAndRemembered', async () => {
            await openPageWith([region('S1', 1)]);
            labelingApi.saveToBank.mockReturnValue(of({ imageSha256: 'abc', bank: savedBank }));

            component.setSharing({ value: QuestionBankSharing.Everyone } as unknown as MatSelectChange);
            component.saveToBank();

            expect(vi.mocked(labelingApi.saveToBank).mock.lastCall![0].sharing).toBe(QuestionBankSharing.Everyone);
            expect(localStorage.getItem('labeling.bankSharing')).toBe('2');
        });

        it('saveToBank_Success_SendsPageToTraining', async () => {
            await openPageWith([region('S1', 0)]);
            labelingApi.saveToBank.mockReturnValue(of({ imageSha256: 'abc', bank: savedBank }));
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);

            component.saveToBank();

            expect(selector().sendToFix).toHaveBeenCalledTimes(1);

            expect(selector().sendToFix).toHaveBeenCalledWith(true);
            // Birleşik mesaj eğitim bitince gösterilir.
            expect(snack).not.toHaveBeenCalledWith(expect.stringMatching(/./), labelingTr.ok, expect.any(Object));
        });

        it('saveToBank_ThenTrained_ShowsCombinedMessageAndAdvances', async () => {
            localStorage.setItem('labeling.gradeId', '5');
            await setup();
            await pickFolder([image('p1.webp'), image('p2.webp')]);
            const first = component.current()!;
            selector().regions.set([region('S1', 0)]);
            fixture.detectChanges();
            labelingApi.saveToBank.mockReturnValue(of({ imageSha256: 'abc', bank: { ...savedBank, questionCount: 2 } }));
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);

            component.saveToBank();
            selector().trained.emit({ pageId: first.pageId, emptyPage: false, added: 2 });
            await settle(fixture);

            expect(snack).toHaveBeenCalledWith(labelingTr.bank.savedAndTrained.replace('{{count}}', '2'), labelingTr.ok, expect.any(Object));
            expect(component.trainedThisSession()).toBe(1);
            expect(component.current()).not.toBe(first);
            expect(selector().loaded.length).toBe(2);
        });

        it('train_WithoutBankSave_DoesNotShowBankMessage', async () => {
            await setup();
            await pickFolder([image('p1.webp'), image('p2.webp')]);
            const first = component.current()!;
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);

            component.train();
            selector().trained.emit({ pageId: first.pageId, emptyPage: false, added: 1 });
            await settle(fixture);

            expect(snack).not.toHaveBeenCalledWith(expect.stringMatching(/bank|banka/i), expect.anything(), expect.anything());
        });

        it('saveToBank_Failure_DoesNotSendToTraining', async () => {
            await openPageWith([region('S1', 0)]);
            labelingApi.saveToBank.mockReturnValue(throwError(() => ({ status: 500 })));
            vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);

            component.saveToBank();

            expect(selector().sendToFix).not.toHaveBeenCalled();
        });

        it('saveToBank_InProgress_DisablesTrain', async () => {
            await openPageWith([region('S1', 0)]);
            const pending = new Subject<never>();
            labelingApi.saveToBank.mockReturnValue(pending.asObservable());

            component.saveToBank();

            expect(component.bankSaving()).toBe(true);
            expect(component.canTrain()).toBe(false);
            component.train();
            expect(selector().sendToFix).not.toHaveBeenCalled();
        });

        it('saveToBank_DragDropOnly_ShowsNoMcqAndSendsNothing', async () => {
            await openPageWith([region('S1', 0)]);
            selector().interactionTypes['S1'] = 'dragDropLabeling';
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);

            component.saveToBank();

            expect(labelingApi.saveToBank).not.toHaveBeenCalled();
            expect(snack).toHaveBeenCalledWith(labelingTr.bank.noMcq, labelingTr.ok, expect.any(Object));
        });

        it('saveToBank_NonQuestionBlocks_SendsOnlyMcqQuestions', async () => {
            // Issue #578: etkinlik, anlatım, cevap anahtarı ve gürültü bloğu bankaya gitmez.
            await openPageWith([region('S1', 1), region('S2', 0, 10, 120), region('S3', 0, 10, 240), region('S4', 0, 10, 360), region('S5', 2, 10, 480)]);
            selector().blockKinds = { S2: 'activity', S3: 'info_box', S4: 'answer_key', S5: 'noise' };
            labelingApi.saveToBank.mockReturnValue(of({ imageSha256: 'abc', bank: savedBank }));

            component.saveToBank();

            const request = vi.mocked(labelingApi.saveToBank).mock.lastCall![0];
            expect(request.questions.length).toBe(1);
            expect(request.questions[0].correctOptionIndex).toBe(1);
        });

        it('saveToBank_OnlyNonQuestionBlocks_ShowsNoMcqAndSendsNothing', async () => {
            await openPageWith([region('S1', 0)]);
            selector().blockKinds = { S1: 'info_box' };
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);

            component.saveToBank();

            expect(labelingApi.saveToBank).not.toHaveBeenCalled();
            expect(snack).toHaveBeenCalledWith(labelingTr.bank.noMcq, labelingTr.ok, expect.any(Object));
        });

        it('saveToBank_InvalidQuestions_SendsNothing', async () => {
            await openPageWith([region('S1', 0)]);
            selector().ensureQuestionsValid.mockReturnValue(false);

            component.saveToBank();

            expect(selector().ensureQuestionsValid).toHaveBeenCalledWith({ requireCorrectAnswer: true, skipInteractive: true });
            expect(labelingApi.saveToBank).not.toHaveBeenCalled();
        });

        // Issue #545 (Material 20): MatButton ikonu ayrı slota alıyor; @else kökünde ikon + metin birlikte durunca
        // ikon slota düşmüyordu (NG8011). İkon tek başına @else'te, etiket dışarıda.
        function bankButton(): HTMLButtonElement {
            return fixture.nativeElement.querySelector('button.lb-bank') as HTMLButtonElement;
        }

        it('bankButton_Idle_ProjectsIconIntoMaterialIconSlot', async () => {
            await openPageWith([region('S1', 0)]);

            const button = bankButton();
            expect(button.querySelector('mat-icon')?.textContent?.trim()).toBe('library_add');
            expect(button.querySelector('.mdc-button__label mat-icon')).toBeNull();
            expect(button.querySelector('.mdc-button__label')?.textContent?.trim()).toBe(labelingTr.bank.save);
            expect(button.querySelector('mat-spinner')).toBeNull();
        });

        it('bankButton_Saving_ShowsSpinnerAndSavingLabel', async () => {
            await openPageWith([region('S1', 0)]);
            labelingApi.saveToBank.mockReturnValue(new Subject<never>().asObservable());

            component.saveToBank();
            fixture.detectChanges();

            const button = bankButton();
            expect(button.querySelector('mat-spinner')).not.toBeNull();
            expect(button.querySelector('mat-icon')).toBeNull();
            expect(button.textContent).toContain(labelingTr.bank.saving);
            expect(button.getAttribute('aria-busy')).toBe('true');
        });

        it('canSaveToBank_NoQuestionsOnCanvas_IsFalseAndSendsNothing', async () => {
            await openPageWith([]);

            expect(component.canSaveToBank()).toBe(false);
            component.saveToBank();
            expect(labelingApi.saveToBank).not.toHaveBeenCalled();
        });

        describe('sınıf seçimi (#565)', () => {
            function gradeSelect(): HTMLElement {
                return fixture.nativeElement.querySelector('.lb-grade mat-select') as HTMLElement;
            }

            it('grades_Loaded_RendersOptionsInToolbarSelect', async () => {
                await openPageWith([region('S1', 0)], null, null);

                expect(gradesApi.getGrades).toHaveBeenCalledTimes(1);
                expect(component.grades()).toEqual(GRADES);
                expect(fixture.nativeElement.querySelector('.lb-toolbar').textContent).toContain(labelingTr.grade.label);
                gradeSelect().click();
                fixture.detectChanges();
                await fixture.whenStable();
                // CDK 21+: panel tetikleyicinin yanında native popover; document üzerinden aranır.
                const options = Array.from(document.querySelectorAll('mat-option')).map((o) => o.textContent?.trim());
                expect(options).toEqual(['4. Sınıf', '5. Sınıf']);
            });

            it('bankButton_NoGrade_DisabledWithHint_EnabledAfterSelection', async () => {
                await openPageWith([region('S1', 0)], null, null);

                expect(component.gradeId()).toBeNull();
                expect(component.canSaveToBank()).toBe(false);
                expect(bankButton().getAttribute('aria-disabled')).toBe('true');
                component.saveToBank();
                expect(labelingApi.saveToBank).not.toHaveBeenCalled();

                component.setGrade({ value: 4 } as MatSelectChange);
                fixture.detectChanges();

                expect(component.canSaveToBank()).toBe(true);
                expect(bankButton().getAttribute('aria-disabled')).not.toBe('true');
                expect(localStorage.getItem('labeling.gradeId')).toBe('4');
            });

            it('saveToBank_SelectedGrade_RequestCarriesGradeId', async () => {
                await openPageWith([region('S1', 0)], null, null);
                component.setGrade({ value: 4 } as MatSelectChange);
                labelingApi.saveToBank.mockReturnValue(of({ imageSha256: 'abc', bank: savedBank }));

                component.saveToBank();

                expect(vi.mocked(labelingApi.saveToBank).mock.lastCall![0].gradeId).toBe(4);
            });

            it('init_StoredGradeInList_IsRestored', async () => {
                await openPageWith([region('S1', 0)], null, '5');

                expect(component.gradeId()).toBe(5);
                expect(component.canSaveToBank()).toBe(true);
            });

            it('init_StoredGradeNotInList_IsIgnored', async () => {
                await openPageWith([region('S1', 0)], null, '99');

                expect(component.gradeId()).toBeNull();
                expect(component.canSaveToBank()).toBe(false);
            });

            it('init_GradesFail_NoGradeAndBankDisabled', async () => {
                gradesResponse = throwError(() => ({ status: 500 }));
                await openPageWith([region('S1', 0)], null, '5');

                expect(component.gradesError()).toBe(true);
                expect(component.gradeId()).toBeNull();
                expect(component.canSaveToBank()).toBe(false);
            });
        });

        it('saveToBank_ExistingRecord_AsksConfirmThenSendsForceTrue', async () => {
            await openPageWith([region('S1', 0)], pageWithBank);
            expect(component.bankRecord()?.questionCount).toBe(2);
            const action = snackbarWithAction();
            labelingApi.saveToBank.mockReturnValue(of({ imageSha256: 'abc', bank: savedBank }));

            component.saveToBank();
            expect(labelingApi.saveToBank).not.toHaveBeenCalled();

            action.next();
            expect(labelingApi.saveToBank).toHaveBeenCalledTimes(1);
            expect(vi.mocked(labelingApi.saveToBank).mock.lastCall![0].force).toBe(true);
            expect(selector().sendToFix).toHaveBeenCalledTimes(1);
            expect(selector().sendToFix).toHaveBeenCalledWith(true);
        });

        it('saveToBank_409WithExisting_ShowsRecordAndAsksAgainBeforeForce', async () => {
            await openPageWith([region('S1', 0)]);
            const existing = { savedAt: '2026-10-22T07:00:00Z', savedByName: 'Diğer', questionCount: 3 };
            labelingApi.saveToBank.mockReturnValue(throwError(() => ({ status: 409, error: { message: 'x', errorCode: 'LabelingPageAlreadyInBank', existing } })));
            const action = snackbarWithAction();

            component.saveToBank();

            expect(labelingApi.saveToBank).toHaveBeenCalledTimes(1);
            expect(component.bankRecord()?.questionCount).toBe(3);
            expect(component.bankSaving()).toBe(false);

            labelingApi.saveToBank.mockReturnValue(of({ imageSha256: 'abc', bank: savedBank }));
            action.next();
            expect(labelingApi.saveToBank).toHaveBeenCalledTimes(2);
            expect(vi.mocked(labelingApi.saveToBank).mock.lastCall![0].force).toBe(true);
        });

        it('saveToBank_Forbidden_ShowsForbiddenMessageAndKeepsNoRecord', async () => {
            await openPageWith([region('S1', 0)]);
            labelingApi.saveToBank.mockReturnValue(throwError(() => ({ status: 403, error: {} })));
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);

            component.saveToBank();

            expect(snack).toHaveBeenCalledWith(labelingTr.bank.forbidden, labelingTr.ok, expect.any(Object));
            expect(component.bankRecord()).toBeNull();
            expect(component.bankSaving()).toBe(false);
        });

        it('saveToBank_ServerErrorWithMessage_ShowsServerMessage', async () => {
            await openPageWith([region('S1', 0)]);
            labelingApi.saveToBank.mockReturnValue(throwError(() => ({ status: 500, error: { message: 'sunucu metni' } })));
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);

            component.saveToBank();

            expect(snack).toHaveBeenCalledWith('sunucu metni', labelingTr.ok, expect.any(Object));
            expect(component.bankRecord()).toBeNull();
        });

        it('saveToBank_GradeRequired400_ShowsLocalizedServerMessage', async () => {
            await openPageWith([region('S1', 0)]);
            labelingApi.saveToBank.mockReturnValue(throwError(() => ({ status: 400, error: { message: 'Sayfanın sınıfı seçilmeli.' } })));
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);

            component.saveToBank();

            expect(snack).toHaveBeenCalledWith('Sayfanın sınıfı seçilmeli.', labelingTr.ok, expect.any(Object));
            expect(selector().sendToFix).not.toHaveBeenCalled();
            expect(component.bankSaving()).toBe(false);
        });

        it('saveToBank_ServerErrorWithoutBody_ShowsGenericFailure', async () => {
            await openPageWith([region('S1', 0)]);
            labelingApi.saveToBank.mockReturnValue(throwError(() => ({ status: 500 })));
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue(undefined as never);

            component.saveToBank();

            expect(snack).toHaveBeenCalledWith(labelingTr.bank.failed, labelingTr.ok, expect.any(Object));
        });

        describe('kaynak kitap (#577)', () => {
            const BOOK: LabelingBook = {
                id: 7, name: 'TT MatLab', canonicalBookId: null, canonicalBookName: null, notes: null,
                offsets: [{ fileFrom: 1, fileTo: 100, offset: -1 }], answerKeyRanges: [{ fileFrom: 200, fileTo: 210 }], toc: [],
            };
            const PAGE_INFO: LabelingBookPageInfo = {
                filePage: 40, printedPage: 39, isAnswerKey: false,
                toc: {
                    fileFrom: 30, fileTo: 50, printedFrom: 29, printedTo: 49, gradeId: 4, subjectId: 3, topicId: 11, subTopicId: null,
                    gradeName: '4. Sınıf', subjectName: 'Fen Bilimleri', topicName: 'Maddenin Hâlleri', subTopicName: null,
                },
            };

            /** Kitap listesi + (isteğe bağlı) kayıtlı kitap seçimiyle `page_040.webp` sayfasını açar. */
            async function openBookPage(regions: StubRegion[], storedBookId: string | null = '7', gradeId: string | null = '5'): Promise<void> {
                if (storedBookId != null) {
                    localStorage.setItem('labeling.bookId', storedBookId);
                }
                if (gradeId != null) {
                    localStorage.setItem('labeling.gradeId', gradeId);
                }
                booksResponse = of([BOOK]);
                await setup();
                booksApi.getPage.mockReturnValue(of(PAGE_INFO));
                await pickFolder([image('page_040.webp')]);
                selector().regions.set(regions);
                fixture.detectChanges();
                await settle(fixture);
            }

            it('bookSelected_PageInfoWithToc_SetsGradeDefaultAndShowsPrintedAndTocChip', async () => {
                await openBookPage([region('S1', 0)]);

                expect(component.bookId()).toBe(7);
                expect(component.filePage()).toBe(40);
                expect(booksApi.getPage).toHaveBeenCalledWith(7, 40);
                // Kayıtlı sınıf 5'ti; içindekiler 4 diyor → varsayılan 4 (localStorage'a yazılmaz).
                expect(component.gradeId()).toBe(4);
                expect(localStorage.getItem('labeling.gradeId')).toBe('5');
                expect(component.tocLabel()).toBe('Fen Bilimleri › Maddenin Hâlleri');
                const el = fixture.nativeElement as HTMLElement;
                expect(el.querySelector('.lb-book__page')?.textContent?.trim()).toBe('s. 39 (dosya 40)');
                expect(el.querySelector('.lb-book__toc')?.textContent).toContain('Fen Bilimleri › Maddenin Hâlleri');
                expect(el.querySelector('.lb-book__answer-key')).toBeNull();
            });

            it('bookSelected_UserChangesGradeAfterDefault_KeepsUserChoice_WarnsAndStrikesToc', async () => {
                await openBookPage([region('S1', 0)]);
                expect(component.tocGradeMismatch()).toBe(false);

                component.setGrade({ value: 5 } as MatSelectChange);
                fixture.detectChanges();

                expect(component.gradeId()).toBe(5);
                expect(component.tocGradeMismatch()).toBe(true);
                const el = fixture.nativeElement as HTMLElement;
                expect(el.querySelector('.lb-book__toc')?.classList.contains('lb-pill--off')).toBe(true);
                expect(el.querySelector('.lb-book__mismatch')?.textContent).toContain(labelingTr.book.tocGradeMismatch);
            });

            it('tocGrade_DoesNotLeakToNextPageWithoutToc_RestoresManualGrade', async () => {
                localStorage.setItem('labeling.bookId', '7');
                localStorage.setItem('labeling.gradeId', '5');
                booksResponse = of([BOOK]);
                await setup();
                booksApi.getPage.mockImplementation((_id: number, filePage: number) =>
                    of(filePage === 40 ? PAGE_INFO : { filePage, printedPage: filePage - 1, isAnswerKey: false, toc: null }));
                await pickFolder([image('page_040.webp'), image('page_041.webp')]);
                expect(component.gradeId()).toBe(4);

                component.skip();
                await settle(fixture);

                expect(component.filePage()).toBe(41);
                expect(component.gradeId()).toBe(5);
                expect(component.tocGradeMismatch()).toBe(false);
            });

            it('tocStale_ShowsWarningNoChip_KeepsManualGrade', async () => {
                localStorage.setItem('labeling.bookId', '7');
                localStorage.setItem('labeling.gradeId', '5');
                booksResponse = of([BOOK]);
                await setup();
                booksApi.getPage.mockReturnValue(of({ filePage: 40, printedPage: 39, isAnswerKey: false, toc: null, tocStale: true }));
                await pickFolder([image('page_040.webp')]);
                await settle(fixture);

                const el = fixture.nativeElement as HTMLElement;
                expect(el.querySelector('.lb-book__stale')?.textContent).toContain(labelingTr.book.tocStale);
                expect(el.querySelector('.lb-book__toc')).toBeNull();
                expect(component.gradeId()).toBe(5);
            });

            it('bookSelected_AnswerKeyPage_ShowsBadge', async () => {
                booksResponse = of([BOOK]);
                localStorage.setItem('labeling.bookId', '7');
                await setup();
                booksApi.getPage.mockReturnValue(of({ filePage: 205, printedPage: null, isAnswerKey: true, toc: null }));
                await pickFolder([image('page_205.webp')]);
                await settle(fixture);

                const el = fixture.nativeElement as HTMLElement;
                expect(el.querySelector('.lb-book__answer-key')).not.toBeNull();
                expect(el.querySelector('.lb-book__page')?.textContent).toContain('dosya 205');
            });

            it('storedBookNotInList_NoBookSelected_NoPageLookup', async () => {
                await openBookPage([region('S1', 0)], '99');

                expect(component.bookId()).toBeNull();
                expect(booksApi.getPage).not.toHaveBeenCalled();
                expect(component.gradeId()).toBe(5);
            });

            it('booksListFails_SelectorHidden_BankSaveWithoutBook', async () => {
                booksResponse = throwError(() => ({ status: 403 }));
                localStorage.setItem('labeling.gradeId', '5');
                await setup();
                await pickFolder([image('page_040.webp')]);
                selector().regions.set([region('S1', 0)]);
                fixture.detectChanges();
                labelingApi.saveToBank.mockReturnValue(of({ imageSha256: 'abc', bank: savedBank }));

                component.saveToBank();

                expect((fixture.nativeElement as HTMLElement).querySelector('.lb-book')).toBeNull();
                const request = vi.mocked(labelingApi.saveToBank).mock.lastCall![0];
                expect('bookId' in request).toBe(false);
                expect('filePage' in request).toBe(false);
            });

            it('saveToBank_BookSelected_RequestCarriesBookIdFilePageAndTrimmedLabels', async () => {
                await openBookPage([region('S1', 0), region('S2', 1)]);
                labelingApi.saveToBank.mockReturnValue(of({ imageSha256: 'abc', bank: savedBank }));
                component.setQuestionLabel('S1', 'activityLabel', { value: '  Etkinlik 9 ' } as unknown as EventTarget);
                component.setQuestionLabel('S1', 'itemLabel', { value: '3' } as unknown as EventTarget);

                component.saveToBank();

                const request = vi.mocked(labelingApi.saveToBank).mock.lastCall![0];
                expect(request.bookId).toBe(7);
                expect(request.filePage).toBe(40);
                expect(request.gradeId).toBe(4);
                expect(request.questions[0].activityLabel).toBe('Etkinlik 9');
                expect(request.questions[0].itemLabel).toBe('3');
                expect('activityLabel' in request.questions[1]).toBe(false);
                expect('itemLabel' in request.questions[1]).toBe(false);
            });

            it('setQuestionLabel_LongerThanLimit_IsTruncatedTo50', async () => {
                await openBookPage([region('S1', 0)]);

                component.setQuestionLabel('S1', 'itemLabel', { value: 'x'.repeat(80) } as unknown as EventTarget);

                expect(component.labelsOf('S1').itemLabel.length).toBe(50);
            });

            it('pageChange_ClearsQuestionLabels', async () => {
                await openBookPage([region('S1', 0)]);
                component.setQuestionLabel('S1', 'itemLabel', { value: '3' } as unknown as EventTarget);

                component.skip();
                await settle(fixture);

                expect(component.labelsOf('S1').itemLabel).toBe('');
            });

            it('saveToBank_FileNameWithoutNumber_SendsNoBookSource', async () => {
                booksResponse = of([BOOK]);
                localStorage.setItem('labeling.bookId', '7');
                localStorage.setItem('labeling.gradeId', '5');
                await setup();
                await pickFolder([image('kapak.webp')]);
                selector().regions.set([region('S1', 0)]);
                fixture.detectChanges();
                labelingApi.saveToBank.mockReturnValue(of({ imageSha256: 'abc', bank: savedBank }));

                component.saveToBank();

                expect(component.filePage()).toBeNull();
                expect(booksApi.getPage).not.toHaveBeenCalled();
                expect((fixture.nativeElement as HTMLElement).querySelector('.lb-book__info')?.textContent)
                    .toContain(labelingTr.book.noPageNumber);
                const request = vi.mocked(labelingApi.saveToBank).mock.lastCall![0];
                expect(request.bookId).toBeUndefined();
                expect(request.filePage).toBeUndefined();
            });

            describe('cevap anahtarı sayfası (409 LabelingAnswerKeyPage)', () => {
                const conflict = () => throwError(() => ({
                    status: 409, error: { message: 'Sayfa cevap anahtarında.', errorCode: 'LabelingAnswerKeyPage' },
                }));

                it('conflict_ConfirmWithServerMessage_ForceResubmits', async () => {
                    await openBookPage([region('S1', 0)]);
                    labelingApi.saveToBank.mockReturnValueOnce(conflict())
                        .mockReturnValueOnce(of({ imageSha256: 'abc', bank: savedBank }));
                    const open = vi.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({ afterClosed: () => of(true) } as never);

                    component.saveToBank();

                    expect(open).toHaveBeenCalledWith(ConfirmDialogComponent, expect.objectContaining({
                        data: expect.objectContaining({ message: 'Sayfa cevap anahtarında.', confirmText: labelingTr.bank.answerKey.force }),
                    }));
                    expect(labelingApi.saveToBank).toHaveBeenCalledTimes(2);
                    expect(vi.mocked(labelingApi.saveToBank).mock.lastCall![0].force).toBe(true);
                    expect(component.bankRecord()?.questionCount).toBe(1);
                });

                it('conflict_Declined_NothingSent', async () => {
                    await openBookPage([region('S1', 0)]);
                    labelingApi.saveToBank.mockReturnValue(conflict());
                    vi.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({ afterClosed: () => of(false) } as never);

                    component.saveToBank();

                    expect(labelingApi.saveToBank).toHaveBeenCalledTimes(1);
                    expect(selector().sendToFix).not.toHaveBeenCalled();
                    expect(component.bankRecord()).toBeNull();
                });
            });

            describe('aynı kırpma (409 LabelingCropAlreadyInBank)', () => {
                const existing = [
                    { questionIndex: 0, questionId: 501, bookName: 'TT MatLab', filePage: 40, printedPage: 39, activityLabel: null, itemLabel: '3' },
                ];
                const conflict = () => throwError(() => ({
                    status: 409, error: { message: 'x', errorCode: 'LabelingCropAlreadyInBank', existing },
                }));

                function dialogResult(result: boolean | undefined) {
                    return vi.spyOn(TestBed.inject(MatDialog), 'open')
                        .mockReturnValue({ afterClosed: () => of(result) } as never);
                }

                it('conflict_OpensDialogWithExistingRecords_ForceResubmits', async () => {
                    await openBookPage([region('S1', 0)]);
                    labelingApi.saveToBank.mockReturnValueOnce(conflict())
                        .mockReturnValueOnce(of({ imageSha256: 'abc', bank: savedBank }));
                    const open = dialogResult(true);

                    component.saveToBank();

                    expect(open).toHaveBeenCalledWith(LabelingCropDuplicateDialogComponent, expect.objectContaining({ data: { existing } }));
                    expect(labelingApi.saveToBank).toHaveBeenCalledTimes(2);
                    const retry = vi.mocked(labelingApi.saveToBank).mock.lastCall![0];
                    expect(retry.force).toBe(true);
                    expect(retry.bookId).toBe(7);
                    // Sayfa-düzeyi kayıt kartı kırpma çakışmasında yazılmaz.
                    expect(component.bankRecord()?.questionCount).toBe(1);
                });

                it('conflict_DialogCancelled_DoesNotResubmitOrTrain', async () => {
                    await openBookPage([region('S1', 0)]);
                    labelingApi.saveToBank.mockReturnValue(conflict());
                    dialogResult(false);

                    component.saveToBank();

                    expect(labelingApi.saveToBank).toHaveBeenCalledTimes(1);
                    expect(selector().sendToFix).not.toHaveBeenCalled();
                    expect(component.bankRecord()).toBeNull();
                    expect(component.bankSaving()).toBe(false);
                });
            });
        });
    });


    // Issue #581: taslak yapı (#579) artık soru tuvalinde çıkarılır; işaretleme ekranı blok türünü tutar, taslak istemez.
    describe('etkinlik blokları (#579 → #581)', () => {
        const model: LabelingAiModel = {
            id: 'claude-a',
            displayName: 'Claude A',
            inputUsdPerMTok: 3,
            outputUsdPerMTok: 15,
            isDefault: true,
        };

        interface Block {
            name: string;
            kind?: string;
            type?: string;
        }

        const MIXED: Block[] = [
            { name: 'Soru 1' },
            { name: 'Soru 2', kind: 'activity', type: 'matrixChoice' },
            { name: 'Soru 3', kind: 'activity', type: 'slotFill' },
            { name: 'Soru 4', kind: 'activity', type: 'dragPlace' },
            { name: 'Soru 5', kind: 'activity' },
        ];

        let structure: Mock<LabelingService['activityStructure']>;
        beforeEach(() => {
            structure = vi.fn().mockName('LabelingService.activityStructure');
        });

        async function openPage(blocks: Block[] = MIXED, source: DetectionSource = { kind: 'Ai', modelName: 'claude-a' }) {
            await setup([], false, [model]);
            (labelingApi as unknown as { activityStructure: unknown }).activityStructure = structure;
            await pickFolder([image('a.webp')]);
            const stub = selector();
            stub.blockKinds = {};
            stub.interactionTypes = {};
            blocks.forEach((b) => {
                if (b.kind) stub.blockKinds[b.name] = b.kind;
                if (b.type) stub.interactionTypes[b.name] = b.type;
            });
            stub.detectionSource.set(source);
            stub.regions.set(blocks.map((b, i) => ({ name: b.name, x: 10, y: i * 100, width: 200, height: 80 })));
            stub.detectionRevision.update((n) => n + 1);
            TestBed.tick();
            await settle(fixture);
        }

        function inspect(name: string, interactionType: string, activityComponent = 'A') {
            selector().inspector = { index: 1, no: 2, name, blockKind: 'activity', activityComponent, interactionType, answers: [] };
            fixture.detectChanges();
        }

        it('claudePage_TypedActivities_NoActivityStructureRequest', async () => {
            await openPage();

            expect(structure).not.toHaveBeenCalled();
        });

        it('inspector_TypedActivity_NoDraftCard', async () => {
            await openPage();

            inspect('Soru 2', 'matrixChoice');

            expect(fixture.nativeElement.querySelector('.lb-structure')).toBeNull();
            expect(structure).not.toHaveBeenCalled();
        });

        it('insSetInteraction_ForwardsToSelector', async () => {
            await openPage();
            selector().inspector = { index: 3, no: 4, name: 'Soru 4', blockKind: 'activity', activityComponent: 'C', interactionType: 'dragPlace', answers: [] };

            component.insSetInteraction('match');

            expect(selector().setActivityInteraction).toHaveBeenCalledWith(3, 'match');
            expect(structure).not.toHaveBeenCalled();
        });

        it('componentC_ShowsTypeSelectWithDragPlaceAndMatch', async () => {
            await openPage();

            inspect('Soru 4', 'dragPlace', 'C');

            const select = fixture.debugElement.query(By.css('.lb-interaction-select'));
            expect(select).not.toBeNull();
            expect(select.injector.get(MatSelect).value).toBe('dragPlace');

            inspect('Soru 2', 'matrixChoice', 'A');
            expect(fixture.debugElement.query(By.css('.lb-interaction-select'))).toBeNull();
        });

        describe('etkinlik talimatı kaydı (prompt diyaloğu)', () => {
            function dialogClosesWith(result: unknown) {
                vi.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({ afterClosed: () => of(result) } as never);
            }

            it('activityPromptSaved_SnackbarOnly_NoReExtract', async () => {
                await openPage();
                dialogClosesWith({
                    kind: 'activity',
                    interactionType: 'dragPlace',
                    prompt: { version: 3, instruction: 'x', createdByName: 'Eğitmen', createdAt: '2026-10-27T00:00:00Z' },
                });
                const snackBar = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue({ onAction: () => new Subject<void>() } as never);

                component.openPromptDialog();

                expect(snackBar).toHaveBeenCalledWith(expect.stringContaining('v3'), labelingTr.ok, expect.any(Object));
                expect(structure).not.toHaveBeenCalled();
                expect(labelingApi.aiDetect).not.toHaveBeenCalled();
            });

            it('promptUnchanged_SnackbarWithoutReExtractOffer', async () => {
                await openPage();
                dialogClosesWith({ kind: 'unchanged', version: 2 });
                const snackBar = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue({ onAction: () => new Subject<void>() } as never);

                component.openPromptDialog();

                expect(snackBar).toHaveBeenCalledWith(expect.stringContaining('v2'), labelingTr.ok, expect.any(Object));
                expect(labelingApi.aiDetect).not.toHaveBeenCalled();
            });
        });
    });

    describe('kitap aktarımı düzeltmesi (#1023)', () => {
        const test = { id: 3, unit: 1, testNo: 2, title: 'Kesirler' } as BookImportJobTest;
        const job = { id: 'j1', bookName: 'Puan BTS', bookId: 7, tests: [test] } as unknown as BookImportJobDetail;

        function mcq(name: string, correct: number): StubRegion {
            return {
                name, x: 10.4, y: 20, width: 300, height: 200,
                answers: [0, 1, 2, 3].map((i) => ({
                    label: String.fromCharCode(65 + i), isCorrect: i === correct, x: 12 + i * 60, y: 150, width: 50, height: 30,
                })),
            };
        }

        /** Mock'lar `setup` içinde kurulur: yanıtlar bileşen oluşmadan önce verilir. */
        async function setupWith(responses: () => void, aiModels: LabelingAiModel[] = [], labeledFails = false): Promise<void> {
            beforeCreate = responses;
            await setup([], labeledFails, aiModels);
        }

        function pageResponses(): void {
            bookImportsApi.get.mockReturnValue(of(job));
            bookImportsApi.pageImage.mockReturnValue(of(new Blob(['webp'], { type: 'image/webp' })));
        }

        it('fix_OpensTheImportPageInsteadOfAFolder', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            await setupWith(pageResponses);

            expect(bookImportsApi.pageImage).toHaveBeenCalledWith('j1', 12);
            expect(selector().loaded.map((f) => f.name)).toEqual(['page_012.webp']);
            expect(component.filePage()).toBe(12);
            expect(component.bookId()).toBe(7);
            const el = fixture.nativeElement as HTMLElement;
            expect(el.querySelector('[data-testid="labeling-fix"]')?.textContent).toContain('Puan BTS · 1-02 · Kesirler · sayfa 12');
            expect(el.querySelector('.lb-stats')).toBeNull();
            expect(el.querySelector('.lb-train')).toBeNull();
            expect(localStorage.getItem('labeling.bookId')).toBeNull();
            // Düzeltmede değişmeyen alanlar araç çubuğunda değil (dosya adı, sınıf, paylaşım, kitap seçici).
            const toolbar = el.querySelector('.lb-toolbar')!;
            expect(toolbar.querySelector('.lb-file')).toBeNull();
            expect(toolbar.querySelector('.lb-grade')).toBeNull();
            expect(toolbar.querySelector('.lb-book')).toBeNull();
            expect(el.querySelector('.lb-fix__test')?.textContent?.trim()).toBe('1-02 · Kesirler');
        });

        // Issue #1176: testin cevap anahtarı sayfası şeritte küçük görsel; tıklayınca büyür.
        it('fix_ShowsTheAnswerKeyPageAndEnlargesItOnClick', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            const keyed = { ...job, tests: [{ ...test, keyPages: [41] }] };
            await setupWith(() => {
                bookImportsApi.get.mockReturnValue(of(keyed));
                bookImportsApi.pageImage.mockReturnValue(of(new Blob(['webp'], { type: 'image/webp' })));
            });
            fixture.detectChanges();
            await fixture.whenStable();

            expect(bookImportsApi.pageImage).toHaveBeenCalledWith('j1', 41, false);
            const el = fixture.nativeElement as HTMLElement;
            const thumb = el.querySelector<HTMLButtonElement>('[data-testid="labeling-key-page"]')!;
            expect(thumb.textContent).toContain('s. 41');
            expect(thumb.disabled).toBe(false);

            thumb.click();
            fixture.detectChanges();
            const dialog = el.querySelector<HTMLDialogElement>('dialog.lkp-zoom')!;
            expect(dialog.open).toBe(true);
            expect(dialog.querySelector('img.lkp-zoom__image')).not.toBeNull();
            dialog.close();
        });

        // Issue #1260: temizlenmiş kitapta düzeltilen sayfanın orijinali şeritte; temizlenmemişte yok.
        it('fix_ShowsTheOriginalPageOnlyWhenThePagesWereCleaned', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            await setupWith(() => {
                bookImportsApi.get.mockReturnValue(of({ ...job, hasOriginalPages: true }));
                bookImportsApi.pageImage.mockReturnValue(of(new Blob(['webp'], { type: 'image/webp' })));
            });
            fixture.detectChanges();
            await fixture.whenStable();

            expect(bookImportsApi.pageImage).toHaveBeenCalledWith('j1', 12, true);
            const el = fixture.nativeElement as HTMLElement;
            expect(el.querySelector('[data-testid="labeling-original-page"]')).not.toBeNull();
        });

        it('fix_WithoutAKeyPageShowsNoThumbnail', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            await setupWith(pageResponses);

            expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="labeling-key-page"]')).toBeNull();
            expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="labeling-original-page"]')).toBeNull();
        });

        // Issue #1173: tuvaldeki kutular taslaklarla eşlenir: numara Madde'ye, doğru şık işaretli; işaretli şık korunur.
        it('fix_PrefillsNumbersAndCorrectOptionsFromTheDrafts', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            await setupWith(() => {
                pageResponses();
                bookImportsApi.pageDrafts.mockReturnValue(of([
                    { questionId: 1, number: 5, x: 10, y: 20, width: 300, height: 200, correctOptionIndex: 2,
                      passage: { id: 9, x: 10, y: 0, width: 300, height: 15 } },
                    { questionId: 2, number: 7, x: 14, y: 410, width: 290, height: 190, correctOptionIndex: 0,
                      passage: { id: 9, x: 10, y: 0, width: 300, height: 15 } },
                    { questionId: 3, number: 8, x: null, y: null, width: null, height: null, correctOptionIndex: 1 },
                ]));
                labelingApi.getPage.mockReturnValue(of({
                    imageSha256: 'f'.repeat(64), width: 100, height: 100,
                    results: [{ source: 'Manual', predictions: { success: true, predictions: [] } }],
                } as unknown as LabelingPage));
            });
            await fixture.whenStable();

            expect(bookImportsApi.pageDrafts).toHaveBeenCalledWith('j1', 3, 12);
            // Tespit uygulanınca: kutular taslaklarla eşlenir. İkincisinde eski elle kayıttan B işaretli; incelemede A seçilmiş,
            // taslağın cevabı kazanır. Üçüncüsü hiçbir taslakla örtüşmez.
            selector().regions.set([mcq('q1', -1), { ...mcq('q2', 1), y: 400 }, { ...mcq('q3', -1), y: 800 }]);
            selector().applyExternalPrediction.mockClear();
            (component as unknown as { prefillFromDrafts(): void }).prefillFromDrafts();

            expect(component.labelsOf('q1').itemLabel).toBe('5');
            expect(component.labelsOf('q2').itemLabel).toBe('7');
            expect(component.labelsOf('q3').itemLabel).toBe('');
            expect(selector().setCorrectAnswer).toHaveBeenCalledTimes(2);
            expect(selector().setCorrectAnswer).toHaveBeenCalledWith(0, 2, 1);
            expect(selector().setCorrectAnswer).toHaveBeenCalledWith(1, 0, 1);
            // Taslakların ortak pasajı bir kez tuvale gelir ve iki soruya bağlanır (yeniden kayıtta kaybolmasın).
            expect(selector().passages().map((p) => [p.id, p.y, p.height])).toEqual([['d9', 0, 15]]);
            expect(selector().regions().map((r) => r.passageId)).toEqual(['d9', 'd9', undefined]);

            // Zaten taslaktaki şık işaretliyse dokunulmaz.
            selector().setCorrectAnswer.mockClear();
            selector().regions.set([mcq('q1', 2)]);
            (component as unknown as { prefillFromDrafts(): void }).prefillFromDrafts();
            expect(selector().setCorrectAnswer).not.toHaveBeenCalled();
        });

        it('fix_Save_ReplacesThePageDraftsWithoutRequiringAnswersAndGoesBack', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            await setupWith(() => {
                pageResponses();
                bookImportsApi.replacePage.mockReturnValue(of({ saved: 2, duplicates: 0, removed: 1, answerless: 1 }));
            });
            const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
            selector().regions.set([mcq('q1', -1), { ...mcq('q2', 1), passageId: 'p1' }]);
            // Soruya bağlanan pasaj gider; bağsız pasaj gitmez.
            selector().passages.set([
                { id: 'p1', x: 10.4, y: 5.6, width: 300, height: 40 },
                { id: 'p2', x: 0, y: 0, width: 50, height: 50 },
            ]);
            fixture.detectChanges();

            (fixture.nativeElement.querySelector('[data-testid="labeling-fix-save"]') as HTMLButtonElement).click();

            expect(selector().ensureQuestionsValid).toHaveBeenCalledWith({ requireCorrectAnswer: false, skipInteractive: true });
            const [jobId, testId, filePage, questions, , passages] = bookImportsApi.replacePage.mock.calls[0];
            expect([jobId, testId, filePage]).toEqual(['j1', 3, 12]);
            expect(questions.map((q) => [q.x, q.correctOptionIndex, q.options.length])).toEqual([[10, -1, 4], [10, 1, 4]]);
            expect(passages).toEqual([{ x: 10, y: 6, width: 300, height: 40, questionIndexes: [1] }]);
            expect(labelingApi.saveToBank).not.toHaveBeenCalled();
            expect(navigate).toHaveBeenCalledWith(['/book-imports', 'j1']);
        });

        // Issue #1054: hızlı ekleme fotoğrafı kendi uçlarından açılır ve kaydedilir, kitapsızdır.
        it('fix_QuickAdd_UsesQuickAddEndpointsAndGoesBackToTheJob', async () => {
            routeUrl = '/?bookImport=q1&test=3&page=1&kind=QuickAdd';
            await setupWith(() => {
                quickAddApi.get.mockReturnValue(of({ ...job, id: 'q1', kind: 'QuickAdd', bookId: null, bookName: 'Hızlı ekleme', tests: [{ ...job.tests[0], title: 'Fotoğraf 1' }] }));
                quickAddApi.photo.mockReturnValue(of(new Blob(['jpeg'], { type: 'image/jpeg' })));
                quickAddApi.replacePage.mockReturnValue(of({ saved: 1, duplicates: 0, removed: 1, answerless: 0 }));
            });
            const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

            expect(quickAddApi.photo).toHaveBeenCalledWith('q1', 1);
            expect(bookImportsApi.get).not.toHaveBeenCalled();
            expect(component.bookId()).toBeNull();
            expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="labeling-fix"]')?.textContent).toContain('Hızlı ekleme düzeltmesi: Fotoğraf 1');
            expect((fixture.nativeElement as HTMLElement).querySelector('.lb-fix a')?.getAttribute('href')).toBe('/quick-add/q1');

            selector().regions.set([mcq('q1', 1)]);
            fixture.detectChanges();
            (fixture.nativeElement.querySelector('[data-testid="labeling-fix-save"]') as HTMLButtonElement).click();

            expect(quickAddApi.replacePage.mock.calls[0].slice(0, 3)).toEqual(['q1', 3, 1]);
            expect(bookImportsApi.replacePage).not.toHaveBeenCalled();
            expect(navigate).toHaveBeenCalledWith(['/quick-add', 'q1']);
        });

        // Issue #1060: öğretmen yalnız hızlı ekleme düzeltmesi için gelir; klasör, eğitim, prompt ve paylaşım gizli.
        it('fix_QuickAdd_Teacher_ShowsOnlyTheFix', async () => {
            roles = ['Teacher'];
            routeUrl = '/?bookImport=q1&test=3&page=1&kind=QuickAdd';
            await setupWith(() => {
                quickAddApi.get.mockReturnValue(of({ ...job, id: 'q1', kind: 'QuickAdd', bookId: null, bookName: 'Hızlı ekleme', tests: [{ ...job.tests[0], title: 'Fotoğraf 1' }] }));
                quickAddApi.photo.mockReturnValue(of(new Blob(['jpeg'], { type: 'image/jpeg' })));
            }, [{ id: 'claude', displayName: 'Claude', isDefault: true } as LabelingAiModel]);

            const el = fixture.nativeElement as HTMLElement;
            expect(detector.getLabeledPages).not.toHaveBeenCalled();
            expect(el.querySelector('.lb-title')?.textContent).toContain(labelingTr.teacherTitle);
            expect(el.querySelector('.lb-top__actions')).toBeNull();
            expect(el.querySelector('[data-testid="labeling-fix-save"]')).not.toBeNull();
            expect(el.textContent).not.toContain(labelingTr.source.prompt);
            expect(el.textContent).not.toContain(labelingTr.sharing.label);
            expect(el.querySelector('.lb-train')).toBeNull();
        });

        // #1427: incelemenin bu sayfa için verdiği uyarılar (soru numarasıyla) ve testin geneline ait olanlar şeridin altında.
        it('fix_ShowsTheReviewWarningsOfTheOpenPage', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            const flagged = {
                ...test, fileFrom: 11, fileTo: 14,
                reviewFlags: [
                    { code: 'optionCut', pages: [12], numbers: [2], found: null, expected: null, byPage: { '12': [2] } },
                    { code: 'missingNumbers', pages: [12, 14], numbers: [5, 9], found: null, expected: null, byPage: { '12': [5], '14': [9] } },
                    { code: 'countMismatch', pages: [], numbers: null, found: 9, expected: 10 },
                ],
            } as BookImportJobTest;
            await setupWith(() => {
                bookImportsApi.get.mockReturnValue(of({ ...job, tests: [flagged] }));
                bookImportsApi.pageImage.mockReturnValue(of(new Blob(['webp'], { type: 'image/webp' })));
            });

            const text = (fixture.nativeElement as HTMLElement).querySelector('[data-testid="labeling-fix-flags"]')?.textContent
                ?.replace(/\s+/g, ' ') ?? '';
            expect(text).toContain(labelingTr.fix.flagsTitle);
            expect(text).toContain('2: ' + bookImportsTr.reviewFlagsShort.optionCut);
            expect(text).toContain('5: ' + bookImportsTr.reviewFlagsShort.missingNumbers);
            expect(text).toContain('9 soru bulundu, anahtarda 10');
            expect(text).not.toContain('9: ');
            expect(component.fixFlags()?.items.map((i) => i.number)).toEqual([2, 5]);
        });

        // #1129: testin bütün sayfaları tuvalde; "yalnız işaretli sayfalar" açıkken yalnız işaretlilerde gezilir.
        it('fix_WalksTheTestPages_OnlyFlaggedByDefault_AndSaveMovesToTheNext', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            const paged = {
                ...test, fileFrom: 11, fileTo: 14,
                reviewFlags: [{ code: 'extraQuestions', pages: [12, 14], numbers: [5], found: null, expected: null }],
            } as BookImportJobTest;
            await setupWith(() => {
                bookImportsApi.get.mockReturnValue(of({ ...job, tests: [paged] }));
                bookImportsApi.pageImage.mockReturnValue(of(new Blob(['webp'], { type: 'image/webp' })));
                bookImportsApi.replacePage.mockReturnValue(of({ saved: 1, duplicates: 0, removed: 1, answerless: 0 }));
            });
            const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

            expect(component.fixNav()).toMatchObject({ pages: [12, 14], position: 1, prev: null, next: 14, flagged: true });
            expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="labeling-fix-nav"]')?.textContent).toContain('Sayfa 1 / 2');
            component.fixOnlyFlagged.set(false);
            expect(component.fixNav()).toMatchObject({ pages: [11, 12, 13, 14], position: 2, prev: 11, next: 13 });
            component.fixOnlyFlagged.set(true);
            fixture.detectChanges();

            // #1263: filtre açıkken de testin bütün sayfaları düğme olarak görünür; işaretsiz sayfa doğrudan açılır.
            const pageButtons = Array.from(
                (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('[data-testid="labeling-fix-pages"] button'));
            expect(pageButtons.map((b) => b.getAttribute('aria-label'))).toEqual(
                ['Sayfa 11', 'Sayfa 12 · işaretli', 'Sayfa 13', 'Sayfa 14 · işaretli']);
            expect(pageButtons[1].getAttribute('aria-current')).toBe('page');
            pageButtons[2].click();
            expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { page: 13 } }));
            navigate.mockClear();

            selector().regions.set([mcq('q1', 1)]);
            fixture.detectChanges();
            (fixture.nativeElement.querySelector('[data-testid="labeling-fix-save"]') as HTMLButtonElement).click();

            expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { page: 14 }, queryParamsHandling: 'merge' }));
            expect(navigate).not.toHaveBeenCalledWith(['/book-imports', 'j1']);
        });

        // #1273: testin son sorunlu sayfası kaydedilince sıradaki kontrol gerekli teste geçilir (bildirimle); kalmadıysa dönülür.
        it('fix_SaveOnTheLastFlaggedPage_MovesToTheNextFlaggedTest_ThenBack', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            const flags = (pages: number[]) => [{ code: 'extraQuestions', pages, numbers: [5], found: null, expected: null }];
            const current = { ...test, status: 'NeedsReview', order: 1, worksheetId: 1, fileFrom: 12, fileTo: 12, reviewFlags: flags([12]) } as BookImportJobTest;
            const other = { ...test, id: 4, testNo: 3, title: 'Ondalık', status: 'NeedsReview', order: 2, worksheetId: 2, fileFrom: 13, fileTo: 15,
                reviewFlags: flags([14]) } as BookImportJobTest;
            await setupWith(() => {
                bookImportsApi.get.mockReturnValue(of({ ...job, tests: [current, other] }));
                bookImportsApi.pageImage.mockReturnValue(of(new Blob(['webp'], { type: 'image/webp' })));
                bookImportsApi.replacePage.mockReturnValue(of({ saved: 1, duplicates: 0, removed: 1, answerless: 0 }));
            });
            const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open');
            // Kayıttan sonra iş yeniden okunur: bu testin işareti kalktı.
            bookImportsApi.get.mockReturnValue(of({ ...job, tests: [{ ...current, status: 'Done', reviewFlags: [] }, other] }));

            selector().regions.set([mcq('q1', 1)]);
            fixture.detectChanges();
            (fixture.nativeElement.querySelector('[data-testid="labeling-fix-save"]') as HTMLButtonElement).click();

            expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { test: 4, page: 14 } }));
            expect(snack.mock.calls.at(-1)![0]).toContain('Sıradaki sorunlu teste geçiliyor: 1-03 · Ondalık');

            navigate.mockClear();
            bookImportsApi.get.mockReturnValue(of({ ...job, tests: [{ ...current, status: 'Done', reviewFlags: [] }, { ...other, status: 'Approved' }] }));
            (fixture.nativeElement.querySelector('[data-testid="labeling-fix-save"]') as HTMLButtonElement).click();
            expect(navigate).toHaveBeenCalledWith(['/book-imports', 'j1']);
            expect(snack.mock.calls.at(-1)![0]).toContain('Sorunlu test kalmadı');
        });

        // Düzeltilen testin bakılmamış (işaretsiz) sayfası, sıradaki teste geçmeden önce açılır.
        it('fix_SaveOpensTheTestsUnseenPageBeforeTheNextTest', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            const flags = (pages: number[]) => [{ code: 'extraQuestions', pages, numbers: [5], found: null, expected: null }];
            const current = { ...test, status: 'NeedsReview', order: 1, worksheetId: 1, fileFrom: 11, fileTo: 12, reviewFlags: flags([12]) } as BookImportJobTest;
            const other = { ...test, id: 4, testNo: 3, title: 'Ondalık', status: 'NeedsReview', order: 2, worksheetId: 2, fileFrom: 13, fileTo: 15,
                reviewFlags: flags([14]) } as BookImportJobTest;
            await setupWith(() => {
                bookImportsApi.get.mockReturnValue(of({ ...job, tests: [current, other] }));
                bookImportsApi.pageImage.mockReturnValue(of(new Blob(['webp'], { type: 'image/webp' })));
                bookImportsApi.replacePage.mockReturnValue(of({ saved: 1, duplicates: 0, removed: 1, answerless: 0 }));
            });
            const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open');
            bookImportsApi.get.mockReturnValue(of({ ...job, tests: [{ ...current, status: 'Done', reviewFlags: [] }, other] }));

            selector().regions.set([mcq('q1', 1)]);
            fixture.detectChanges();
            (fixture.nativeElement.querySelector('[data-testid="labeling-fix-save"]') as HTMLButtonElement).click();

            expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { page: 11 } }));
            expect(navigate).not.toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { test: 4, page: 14 } }));
            expect(snack.mock.calls.at(-1)![0]).toContain('bakmadığınız sayfası açılıyor (s. 11)');
        });

        // İşaretli sayfa kalmayan testte "Bu haliyle tamam" kalan sayfaları gezmeden sıradaki sorunlu teste geçer; işaretli
        // sayfası olan testte görünmez.
        it('fix_AcceptAsIs_SkipsTheUnseenPages_WhenNoFlagIsLeft', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            const flags = (pages: number[]) => [{ code: 'extraQuestions', pages, numbers: [5], found: null, expected: null }];
            const current = { ...test, status: 'Done', order: 1, worksheetId: 1, fileFrom: 11, fileTo: 13, reviewFlags: [] } as BookImportJobTest;
            const other = { ...test, id: 4, testNo: 3, title: 'Ondalık', status: 'NeedsReview', order: 2, worksheetId: 2, fileFrom: 14, fileTo: 15,
                reviewFlags: flags([14]) } as BookImportJobTest;
            await setupWith(() => {
                bookImportsApi.get.mockReturnValue(of({ ...job, tests: [current, other] }));
                bookImportsApi.pageImage.mockReturnValue(of(new Blob(['webp'], { type: 'image/webp' })));
            });
            const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open');

            const accept = fixture.nativeElement.querySelector('[data-testid="labeling-fix-accept"]') as HTMLButtonElement;
            expect(accept.textContent).toContain('Bu haliyle tamam');
            accept.click();

            expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { test: 4, page: 14 } }));
            expect(navigate).not.toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { page: 11 } }));
            expect(snack.mock.calls.at(-1)![0]).toContain('Test bu haliyle bırakıldı.');
            expect(bookImportsApi.replacePage).not.toHaveBeenCalled();
        });

        it('fix_AcceptAsIs_HiddenWhileTheTestHasAFlaggedPage', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            const current = { ...test, status: 'NeedsReview', order: 1, worksheetId: 1, fileFrom: 11, fileTo: 12,
                reviewFlags: [{ code: 'extraQuestions', pages: [12], numbers: [5], found: null, expected: null }] } as BookImportJobTest;
            await setupWith(() => {
                bookImportsApi.get.mockReturnValue(of({ ...job, tests: [current] }));
                bookImportsApi.pageImage.mockReturnValue(of(new Blob(['webp'], { type: 'image/webp' })));
            });

            expect(fixture.nativeElement.querySelector('[data-testid="labeling-fix-accept"]')).toBeNull();
        });

        // #1129: aktarım sayfası Claude ile tespit edilmişti; düzeltmede YOLO yerine Claude (kayıtlı sonuç önbellekten).
        it('fix_DetectsWithClaudeEvenWhenModelIsPreferred', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            const claude: LabelingAiModel = { id: 'claude-a', displayName: 'Claude A', inputUsdPerMTok: 3, outputUsdPerMTok: 15, isDefault: true };
            await setupWith(() => {
                pageResponses();
                labelingApi.aiDetect.mockReturnValue(throwError(() => ({ error: {} })));
            }, [claude]);

            expect(component.preferredSource()).toBe('Model');
            expect(labelingApi.aiDetect).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-a', force: false, bookLayout: true }));
        });

        // #1429: tuval sayfanın kayıtlı taslaklarıyla açılır (ek turlar, kenar düzeltmeleri); Claude'a gidilmez. Gürültü gibi
        // taslak olmayan bloklar aktarımın kayıtlı tespitinden gelir.
        it('fix_OpensTheCanvasFromTheSavedDrafts_WithoutAskingClaude', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            const claude: LabelingAiModel = { id: 'claude-a', displayName: 'Claude A', inputUsdPerMTok: 3, outputUsdPerMTok: 15, isDefault: true };
            const option = (x: number) => ({ class_id: 0, x, y: 60, width: 30, height: 20, subpredictions: [] });
            const draftQuestion = { class_id: 0, x: 10, y: 10, width: 200, height: 80, kind: 'mcq_question' as const,
                subpredictions: [option(10), option(50), option(90), option(130)] };
            const noise = { class_id: 0, x: 0, y: 0, width: 300, height: 8, kind: 'noise' as const, subpredictions: [] };
            const oldQuestion = { class_id: 0, x: 400, y: 400, width: 50, height: 50, kind: 'mcq_question' as const, subpredictions: [] };
            await setupWith(() => {
                pageResponses();
                bookImportsApi.pageLayout.mockReturnValue(of({ success: true, predictions: [draftQuestion] }));
                labelingApi.getPage.mockReturnValue(of({
                    imageSha256: 'f'.repeat(64), width: 100, height: 100,
                    results: [{
                        source: 'Ai', modelName: 'claude-a', predictions: { success: true, predictions: [oldQuestion, noise] },
                        baseSource: null, baseModelName: null, inputTokens: 1, outputTokens: 1, estimatedCostUsd: 0.001,
                        promptVersion: 0, createdByName: 'Book import', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
                    } as LabelingResult],
                }));
            }, [claude]);

            expect(bookImportsApi.pageLayout).toHaveBeenCalledWith('j1', 3, 12);
            expect(labelingApi.aiDetect).not.toHaveBeenCalled();
            expect(selector().applyExternalPrediction).toHaveBeenCalledWith(
                expect.any(Number),
                { success: true, predictions: [draftQuestion, noise] },
                { kind: 'Ai', modelName: 'claude-a', promptVersion: 0, fromDrafts: true });
            selector().detectionSource.set({ kind: 'Ai', modelName: 'claude-a', fromDrafts: true });
            fixture.detectChanges();
            expect((fixture.nativeElement as HTMLElement).textContent).toContain(labelingTr.source.drafts);
        });

        it('fix_HidesTheLabeledPagesError', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            await setupWith(pageResponses, [], true);

            expect(component.labeledError()).toBe(true);
            expect((fixture.nativeElement as HTMLElement).textContent).not.toContain(labelingTr.labeledError);
        });

        it('fix_EmptyPage_AsksBeforeDeletingTheDrafts', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            await setupWith(() => {
                pageResponses();
                bookImportsApi.replacePage.mockReturnValue(of({ saved: 0, duplicates: 0, removed: 2, answerless: 0 }));
            });
            vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
            const open = vi.spyOn(TestBed.inject(MatDialog), 'open').mockReturnValue({ afterClosed: () => of(true) } as never);

            component.replaceDrafts();

            expect(open).toHaveBeenCalledWith(ConfirmDialogComponent, expect.anything());
            expect(bookImportsApi.replacePage).toHaveBeenCalledWith('j1', 3, 12, [], [], []);
        });

        // Issue #1293: tuvalde kalan etkinlik kutuları da gider; şık çizilmiş etkinlik sessizce düşmez, soruya çevirmek önerilir.
        it('fix_Save_SendsActivityBoxesAndWarnsAboutAnActivityWithOptions', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            await setupWith(() => {
                pageResponses();
                bookImportsApi.replacePage.mockReturnValue(of({ saved: 1, duplicates: 0, removed: 2, answerless: 0 }));
            });
            vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
            const action = new Subject<void>();
            const snack = vi.spyOn(TestBed.inject(MatSnackBar), 'open').mockReturnValue({ onAction: () => action.asObservable() } as never);
            const table = { ...mcq('act', 2), y: 400 };
            selector().blockKinds = { act: 'activity' };
            selector().regions.set([mcq('q1', 0), table]);

            component.replaceDrafts();

            expect(snack.mock.calls[0][0]).toContain('Soru yapın');
            expect(bookImportsApi.replacePage).not.toHaveBeenCalled();
            action.next();
            expect(selector().setBlockKind).toHaveBeenCalledWith(1, 'mcq_question');

            // Şıksız etkinlik kutusu etkinlik olarak kalır ve kutusu gönderilir.
            snack.mockReturnValue(undefined as never);
            selector().regions.set([mcq('q1', 0), { ...table, answers: [] }]);
            component.replaceDrafts();
            const [, , , questions, activities] = bookImportsApi.replacePage.mock.calls[0];
            expect(questions.length).toBe(1);
            expect(activities).toEqual([{ x: 10, y: 400, width: table.width, height: table.height }]);
        });

        it('fix_UnknownTest_ShowsTheLoadError', async () => {
            routeUrl = '/?bookImport=j1&test=3&page=12';
            await setupWith(() => bookImportsApi.get.mockReturnValue(of({ ...job, tests: [] })));

            expect(component.fixError()).toBe(true);
            expect(component.current()).toBeNull();
            expect(bookImportsApi.pageImage).not.toHaveBeenCalled();
        });
    });
});
