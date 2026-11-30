import {
  Component,
  HostListener,
  TemplateRef,
  ViewChild,
  ViewContainerRef,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
  viewChildren,
  ChangeDetectionStrategy
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { TemplatePortal } from '@angular/cdk/portal';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDialog } from '@angular/material/dialog';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import {
  ReviewDialogData,
  ReviewDialogResult,
  TestSolveReviewDialogComponent,
} from './test-solve-review-dialog.component';
import { MatBottomSheet, MatBottomSheetModule, MatBottomSheetRef } from '@angular/material/bottom-sheet';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TEST_SOLVE_SCOPE, TestSolveCanvasComponentv2 } from './test-solve-canvas-enhanced.component';
import { TestService } from '../../services/test.service';
import { AuthService } from '../../services/auth.service';
import { QuestionReportService } from '../../services/question-report.service';
import { AnswerChoice } from '../../models/draws';
import { QuestionReportCreated } from '../../models/question-report';
import { QuestionReportDialogComponent, QuestionReportDialogData } from './question-report-dialog.component';
import { TestSolveScratchPadComponent } from './test-solve-scratch-pad.component';
import { PenColorPickerComponent } from '../../shared/components/pen-color-picker/pen-color-picker.component';
import { TestSolveQuestionInkComponent } from './test-solve-question-ink.component';
import { QuestionLiteViewComponent } from '../question-lite-view/question-lite-view.component';
import { CountdownComponent } from '../../shared/components/countdown/countdown.component';
import { QuestionCanvasViewComponentv5 } from '../../shared/components/question-canvas-view-v5/question-canvas-view-v5.component';
import { QuestionCanvasDragDropLabelingComponent } from '../../shared/components/question-canvas-dragdrop-labeling/question-canvas-dragdrop-labeling.component';
import { isMatrixChoiceType } from '../../models/matrix-choice';
import { isSlotFillType } from '../../models/slot-fill';
import { QuestionCanvasMatrixChoiceComponent } from '../../shared/components/question-canvas-matrix-choice/question-canvas-matrix-choice.component';
import { QuestionCanvasSlotFillComponent } from '../../shared/components/question-canvas-slot-fill/question-canvas-slot-fill.component';
import { isDragPlaceType } from '../../models/drag-place';
import { isMatchType } from '../../models/match';
import { isCrosswordType } from '../../models/crossword';
import { isWordSearchType } from '../../models/word-search';
import { isLogicGridType } from '../../models/logic-grid';
import { isRegionPaintType } from '../../models/region-paint';
import { isNumberLineType } from '../../models/number-line';
import { isBarChartType } from '../../models/bar-chart';
import { isGridDrawType } from '../../models/grid-draw';
import { isBalanceScaleType } from '../../models/balance-scale';
import { isClockSetType } from '../../models/clock-set';
import { isMazeTreeType } from '../../models/maze-tree';
import { isTextSelectType } from '../../models/text-select';
import { isOpenTextType } from '../../models/open-text';
import { QuestionCanvasOpenTextComponent } from '../../shared/components/question-canvas-open-text/question-canvas-open-text.component';
import { QuestionCanvasDragPlaceComponent } from '../../shared/components/question-canvas-drag-place/question-canvas-drag-place.component';
import { QuestionCanvasMatchComponent } from '../../shared/components/question-canvas-match/question-canvas-match.component';
import { QuestionCanvasLogicGridComponent } from '../../shared/components/question-canvas-logic-grid/question-canvas-logic-grid.component';
import { QuestionCanvasRegionPaintComponent } from '../../shared/components/question-canvas-region-paint/question-canvas-region-paint.component';
import { QuestionCanvasNumberLineComponent } from '../../shared/components/question-canvas-number-line/question-canvas-number-line.component';
import { QuestionCanvasBarChartComponent } from '../../shared/components/question-canvas-bar-chart/question-canvas-bar-chart.component';
import { QuestionCanvasGridDrawComponent } from '../../shared/components/question-canvas-grid-draw/question-canvas-grid-draw.component';
import { QuestionCanvasBalanceScaleComponent } from '../../shared/components/question-canvas-balance-scale/question-canvas-balance-scale.component';
import { QuestionCanvasClockSetComponent } from '../../shared/components/question-canvas-clock-set/question-canvas-clock-set.component';
import { QuestionCanvasWordSearchComponent } from '../../shared/components/question-canvas-word-search/question-canvas-word-search.component';
import { QuestionCanvasCrosswordComponent } from '../../shared/components/question-canvas-crossword/question-canvas-crossword.component';
import { QuestionCanvasMazeTreeComponent } from '../../shared/components/question-canvas-maze-tree/question-canvas-maze-tree.component';
import { QuestionCanvasTextSelectComponent } from '../../shared/components/question-canvas-text-select/question-canvas-text-select.component';
import { FLUSHABLE_PLAYER } from '../../shared/utils/flushable-player';
import { StorageImageRetryDirective } from '../../shared/directives/storage-image-retry.directive';
import { catchError, firstValueFrom, of } from 'rxjs';

/**
 * Sınav çözme ekranı (issue #72 yeniden tasarımı).
 *
 * - Masaüstü: soru sahnesi + her zaman görünür insight paneli (soru haritası, özet, hızlı araçlar).
 * - Mobil: insight paneli sayfa akışında DEĞİL; alt dock'taki "Harita" butonu aynı içeriği
 *   `MatBottomSheet` ile açar. Böylece soru geçişlerinde sayfa alttaki haritaya kaymaz.
 * - Tek birleşik dock (`solve-dock`): masaüstünde sticky alt bar, mobilde fixed alt tab bar.
 * - Tam ekran: aktif soru kartı `question-card--fullscreen` sınıfıyla viewport'u kaplar;
 *   içerik sığmazsa küçültülmez, kart içinde scroll olur. Kart içinden önceki/sonraki soruya geçilebilir.
 *   Kart, CDK Overlay ile `cdk-overlay-container`'a (body) portal edilir: uygulama kabuğundaki
 *   `mat-sidenav-content` kendi stacking context'ini (z-index: 1) oluşturduğundan, içerideki
 *   `position: fixed; z-index: 40` kart sidenav'ın (z-index: 4) altında kalıyordu.
 */
/** #841: şık kısayolları (A–E). */
const SHORTCUT_LETTERS = ['A', 'B', 'C', 'D', 'E'];

/**
 * #841: kısayol yazı alanında ve etkileşimli soru bileşenlerinin içinde (sayı doğrusu, bulmaca…) çalışmaz;
 * oklar ve harfler orada bileşenin kendisine aittir. Seçmeli soru görünümü (v5) istisnadır.
 */
function isShortcutBlockedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], .cdk-overlay-container')) {
    return true;
  }
  const body = target.closest('.question-card__body');
  return !!body && !target.closest('app-question-canvas-view-v5');
}

@Component({
  selector: 'app-test-solve-v3',
  standalone: true,
  templateUrl: 'test-solve-canvas-v3.component.html',
  styleUrls: ['test-solve-canvas-v3.component.scss'],
  imports: [
    CommonModule,
    TestSolveScratchPadComponent,
    TestSolveQuestionInkComponent,
    PenColorPickerComponent,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    MatBottomSheetModule,
    MatProgressBarModule,
    QuestionLiteViewComponent,
    CountdownComponent,
    QuestionCanvasViewComponentv5,
    QuestionCanvasDragDropLabelingComponent,
    QuestionCanvasMatrixChoiceComponent,
    QuestionCanvasSlotFillComponent,
    QuestionCanvasDragPlaceComponent,
    QuestionCanvasMatchComponent,
    QuestionCanvasMazeTreeComponent,
    QuestionCanvasCrosswordComponent,
    QuestionCanvasWordSearchComponent,
    QuestionCanvasLogicGridComponent,
    QuestionCanvasRegionPaintComponent,
    QuestionCanvasNumberLineComponent,
    QuestionCanvasBarChartComponent,
    QuestionCanvasGridDrawComponent,
    QuestionCanvasBalanceScaleComponent,
    QuestionCanvasClockSetComponent,
    QuestionCanvasTextSelectComponent,
    QuestionCanvasOpenTextComponent,
    TranslocoDirective,
    StorageImageRetryDirective,
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [provideTranslocoScope(TEST_SOLVE_SCOPE)],
})
export class TestSolveCanvasComponentv3 extends TestSolveCanvasComponentv2 {
  /** Issue #821: "Çık" onaylandı; rota koruması ikinci kez sormaz. */
  private leaveConfirmed = false;
  private static readonly MOBILE_VIEWPORT_QUERY =
    '(max-width: 640px), ((max-height: 500px) and (orientation: landscape))';
  /** Bu genişlikte yan panel yoktur; harita alttan açılır, araçlar yazılıdır (issue #779). SCSS'teki $bp-compact. */
  private static readonly COMPACT_VIEWPORT_QUERY = '(max-width: 1024px)';

  private readonly bottomSheet = inject(MatBottomSheet);
  private readonly questionReports = inject(QuestionReportService);
  /** Issue #781: sunucu bildirimi yalnız öğrenciye açar; önizleyen öğretmen düğmeyi görmez. */
  protected readonly canReportQuestion = inject(AuthService).hasRole('Student');
  /** Issue #782. */
  protected readonly scratchPadOpen = signal(false);
  /** Issue #1175: açıkken soru görselinin üstüne çizilir; şıklar görselin dışında olduğu için seçim etkilenmez. */
  protected readonly inkMode = signal(false);
  /**
   * Şık gösterimi: `InImage` iken soru şıklarıyla tek görsel, şıklar altta harf düğmesi; kalemle şıkkın üstü çizilir (şık eleme).
   * Varsayılan sunucu ayarından (`TestSolve:ChoiceDisplay`); `AllowStudentSwitch` açıksa öğrencinin cihazdaki seçimi önce gelir.
   * Ayar gelene kadar eski düzen (ayrı şık düğmeleri).
   */
  private readonly solveSettings = toSignal(
    inject(TestService).getTestSolveSettings().pipe(catchError(() => of(null))),
    { initialValue: null },
  );
  private readonly choicesInImagePreference = signal(readChoicesInImage());
  protected readonly canSwitchChoiceDisplay = computed(() => this.solveSettings()?.allowStudentSwitch ?? false);
  protected readonly choicesInImage = computed(() => {
    const settings = this.solveSettings();
    const preference = this.choicesInImagePreference();
    if (settings?.allowStudentSwitch && preference !== null) return preference;
    return settings?.choiceDisplay === 'InImage';
  });

  protected toggleChoicesInImage(): void {
    const next = !this.choicesInImage();
    this.choicesInImagePreference.set(next);
    try {
      localStorage.setItem(CHOICES_IN_IMAGE_KEY, next ? '1' : '0');
    } catch {
      // Gizli pencere / kapalı depolama: yalnız bu oturumda geçerli.
    }
  }
  private readonly inkLayers = viewChildren(TestSolveQuestionInkComponent);
  private readonly overlay = inject(Overlay);
  private readonly viewContainerRef = inject(ViewContainerRef);
  @ViewChild('mapSheetContent') private mapSheetContent?: TemplateRef<unknown>;
  @ViewChild('fullscreenCardTpl') private fullscreenCardTpl?: TemplateRef<unknown>;
  private mapSheetRef: MatBottomSheetRef<unknown> | null = null;
  private fullscreenOverlayRef: OverlayRef | null = null;

  private passageOnlyByQuestionIndex = new Map<number, boolean>();
  private mobileViewportQuery: MediaQueryList | null = null;
  private readonly mobileViewportQueryListener = (event: MediaQueryListEvent) => {
    this.isMobileViewport.set(event.matches);
    if (!event.matches && !this.isCompactViewport()) {
      this.closeMobileMapSheet();
    }
  };

  public isMobileViewport = signal(false);
  private compactViewportQuery: MediaQueryList | null = null;
  private readonly compactViewportQueryListener = (event: MediaQueryListEvent) => {
    this.isCompactViewport.set(event.matches);
    if (!event.matches && !this.isMobileViewport()) {
      this.closeMobileMapSheet();
    }
  };
  public isCompactViewport = signal(false);
  /** Yan panel yerine alttan açılan harita mı kullanılıyor (telefon ve tablet). */
  public readonly usesMapSheet = computed(() => this.isMobileViewport() || this.isCompactViewport());
  /** Mobil soru haritası bottom-sheet'i açık mı (dock butonunun aktif görünümü için). */
  public mobileMapSheetOpen = signal(false);
  /** Aktif soru kartı tam ekran overlay modunda mı. */
  public fullscreenOpen = signal(false);

  /** Overlay'de gösterilecek aktif soru; tam ekran kapalıyken null. */
  public readonly fullscreenQuestion = computed(() => {
    if (!this.fullscreenOpen()) return null;
    const index = this.currentIndex();
    return this.currentQuestions().find((q) => q.index === index) ?? null;
  });

  public readonly canFullscreenPrev = computed(() => this.currentIndex() > 0);
  public readonly canFullscreenNext = computed(
    () => this.currentIndex() < (this.testInstance?.testInstanceQuestions?.length ?? 0) - 1
  );

  constructor(route: ActivatedRoute, testService: TestService, router: Router, dialog: MatDialog) {
    super(route, testService, router, dialog);

    if (typeof window !== 'undefined') {
      this.mobileViewportQuery = window.matchMedia(TestSolveCanvasComponentv3.MOBILE_VIEWPORT_QUERY);
      this.isMobileViewport.set(this.mobileViewportQuery.matches);
      this.mobileViewportQuery.addEventListener('change', this.mobileViewportQueryListener);
      this.compactViewportQuery = window.matchMedia(TestSolveCanvasComponentv3.COMPACT_VIEWPORT_QUERY);
      this.isCompactViewport.set(this.compactViewportQuery.matches);
      this.compactViewportQuery.addEventListener('change', this.compactViewportQueryListener);
    }

    // Optik form uzun testte kendi içinde kayar: soru değişince etkin satır formun ortasına gelir (öğrenci kaydırmaz).
    // Yalnız formun kendisi kayar; scrollIntoView sayfayı da kaydırırdı.
    effect(() => {
      const index = this.currentIndex();
      const form = this.opticalForm()?.nativeElement;
      if (!form) return;
      setTimeout(() => {
        const row = form.children[index] as HTMLElement | undefined;
        if (!row || form.scrollHeight <= form.clientHeight) return;
        const top = row.offsetTop - (form.clientHeight - row.offsetHeight) / 2;
        form.scrollTo?.({ top: Math.max(0, top), behavior: 'smooth' });
      });
    });
  }

  /** Başlıktaki "Soruyu büyüt" düğmesi: soru görünümü küçük gösterdiğinde (v5 bildirir). */
  protected readonly questionZoomAvailable = signal(false);

  private readonly opticalForm = viewChild<ElementRef<HTMLElement>>('opticalForm');

  public override async loadTest(testId: number) {
    await super.loadTest(testId);
    this.closeMobileMapSheet();
    this.closeFullscreen();
    this.initializePassageFirstState();
  }

  private initializePassageFirstState() {
    this.passageOnlyByQuestionIndex.clear();

    const questions = this.testInstance?.testInstanceQuestions ?? [];
    questions.forEach((q, index) => {
      const hasPassage = !!q.question?.passage;
      const showPassageFirst = !!q.question?.showPassageFirst;
      this.passageOnlyByQuestionIndex.set(index, hasPassage && showPassageFirst);
    });
  }

  public isPassageFirstActive(questionIndex: number): boolean {
    const q = this.testInstance?.testInstanceQuestions?.[questionIndex]?.question;
    return !!q?.showPassageFirst && !!q?.passage;
  }

  public isShowingPassageOnly(questionIndex: number): boolean {
    if (!this.isPassageFirstActive(questionIndex)) return false;
    return this.passageOnlyByQuestionIndex.get(questionIndex) ?? false;
  }

  public showQuestion(questionIndex: number) {
    this.passageOnlyByQuestionIndex.set(questionIndex, false);
  }

  public showPassageOnly(questionIndex: number) {
    if (!this.isPassageFirstActive(questionIndex)) return;
    this.passageOnlyByQuestionIndex.set(questionIndex, true);
  }

  /** Issue #1175: kalem katmanı yalnız görselli çoktan seçmeli soruda (etkinlikler görsele dokunmayla çalışır). */
  protected inkAvailable(questionData: { index: number; question: { question: { isCanvasQuestion?: boolean; interactionType?: string | null } } }): boolean {
    return !!questionData.question.question.isCanvasQuestion
      && this.interactionKind(questionData.question.question.interactionType) === 'mcq'
      && !this.isShowingPassageOnly(questionData.index);
  }

  /** Dock'taki geri al / temizle etkin sorunun katmanına gider. */
  protected inkLayerFor(questionId: number): TestSolveQuestionInkComponent | null {
    return this.inkLayers().find((layer) => layer.questionId() === questionId) ?? null;
  }

  /**
   * Issue #574 (L3) / #575 / #576 / #582 / #583: etkileşim türü büyük/küçük harf duyarsız; bilinmeyen tür MCQ. `openText` yalnız
   * etkinlikte sunulur (testte puanı yanlış sayar); eski / kopya bir testte gelirse yine yazılabilir.
   */
  public interactionKind(
    type: string | null | undefined
  ): 'mcq' | 'dragDropLabeling' | 'matrixChoice' | 'slotFill' | 'dragPlace' | 'match' | 'textSelect' | 'openText' | 'mazeTree' | 'crossword' | 'wordSearch' | 'logicGrid' | 'regionPaint' | 'numberLine' | 'barChart' | 'gridDraw' | 'balanceScale' | 'clockSet' {
    const normalized = (type ?? '').toLowerCase();
    if (normalized === 'dragdroplabeling') return 'dragDropLabeling';
    if (isSlotFillType(type)) return 'slotFill';
    if (isDragPlaceType(type)) return 'dragPlace';
    if (isMatchType(type)) return 'match';
    if (isTextSelectType(type)) return 'textSelect';
    if (isOpenTextType(type)) return 'openText';
    if (isMazeTreeType(type)) return 'mazeTree';
    if (isCrosswordType(type)) return 'crossword';
    if (isWordSearchType(type)) return 'wordSearch';
    if (isLogicGridType(type)) return 'logicGrid';
    if (isRegionPaintType(type)) return 'regionPaint';
    if (isNumberLineType(type)) return 'numberLine';
    if (isBarChartType(type)) return 'barChart';
    if (isGridDrawType(type)) return 'gridDraw';
    if (isBalanceScaleType(type)) return 'balanceScale';
    if (isClockSetType(type)) return 'clockSet';
    return isMatrixChoiceType(type) ? 'matrixChoice' : 'mcq';
  }

  private readonly slotFillPlayers = viewChildren(QuestionCanvasSlotFillComponent);
  /** Issue #582: metin işaretleme oynatıcısı `@defer` içinde; sınıfla sorgulamak onu ilk pakete çekerdi. */
  private readonly flushablePlayers = viewChildren(FLUSHABLE_PLAYER);

  /**
   * Issue #575 / #582: bitirme / süre dolunca teslim öncesi cevap kutularındaki ve metin düzeltmelerindeki bekleyen değerler
   * kayda girer.
   */
  protected override flushInteractivePlayers(): void {
    this.slotFillPlayers().forEach((player) => player.flush());
    this.flushablePlayers().forEach((player) => player.flush());
  }

  // Explicitly re-expose on v3 for Angular template type-checking.
  public override saveDragDropAnswerForQuestion(answerPayloadJson: string, questionIndex: number) {
    super.saveDragDropAnswerForQuestion(answerPayloadJson, questionIndex);
  }

  // ---------------------------------------------------------------------------
  // Mobil soru haritası (bottom-sheet)
  // ---------------------------------------------------------------------------

  public openMobileMapSheet() {
    if (!this.mapSheetContent || this.mapSheetRef) return;

    this.mapSheetRef = this.bottomSheet.open(this.mapSheetContent, {
      panelClass: 'solve-map-sheet',
      restoreFocus: true,
      ariaLabel: this.tr('dock.mapTooltip'),
    });
    this.mobileMapSheetOpen.set(true);
    this.mapSheetRef.afterDismissed().subscribe(() => {
      this.mapSheetRef = null;
      this.mobileMapSheetOpen.set(false);
    });
  }

  public closeMobileMapSheet() {
    this.mapSheetRef?.dismiss();
  }

  public toggleMobileMapSheet() {
    if (this.mapSheetRef) {
      this.closeMobileMapSheet();
    } else {
      this.openMobileMapSheet();
    }
  }

  /**
   * Optik form: soru haritasının yerinde her soru için harf baloncukları; öğrenci kâğıttaki gibi işaretleyerek iner.
   * Yalnız çoktan seçmeli sorularda baloncuk var (örnek soru ve etkinlik satırı numarayla soruya götürür). Harf, şıkkın
   * kayıtlı etiketi tek harfse odur, değilse sıradan (A, B, …).
   */
  protected readonly opticalChoices = computed(() =>
    this.regions().map((region, index) => {
      const question = this.testInstance?.testInstanceQuestions?.[index]?.question;
      if (!question || question.isExample || this.interactionKind(question.interactionType) !== 'mcq') return [];
      // Kayıttaki şık sırası harf sırası olmayabilir (karıştırılmış şıklar): baloncuklar kâğıttaki gibi A, B, C, D.
      return (region?.answers ?? [])
        .map((answer, order) => {
          const label = (answer.label ?? '').trim();
          return { answer, letter: /^[A-Za-z]$/.test(label) ? label.toUpperCase() : String.fromCharCode(65 + order) };
        })
        .sort((a, b) => a.letter.localeCompare(b.letter));
    }),
  );

  /** Ekranda görünen soruların sırası: optik formda yalnız bunların satırı işaretlenebilir. */
  protected readonly opticalMarkable = computed(() => new Set(this.currentQuestions().map((q) => q.index)));

  /**
   * Formdan işaretleme; soru ekranından seçmekle aynı (otomatik ilerleme dahil). Ekranda olmayan bir sorunun satırı
   * işaretlenmez: öğrenci soruyu görmeden cevap veremesin. O satırın numarası soruya götürür.
   */
  protected markFromOpticalForm(questionIndex: number, answer: AnswerChoice): void {
    if (!this.opticalMarkable().has(questionIndex)) return;
    this.selectChoiceForQuestion(answer, questionIndex);
  }

  /** Haritadan soru seçimi — hem masaüstü panelde hem mobil sheet'te aynı şablon kullanılır. */
  public selectFromMap(questionIndex: number) {
    this.closeMobileMapSheet();
    void this.focusOnQuestion(questionIndex);
  }

  /** Ctrl+F (base class kısayolu): artık odak modu yerine mevcut soruyu tam ekran aç/kapat. */
  public override toggleFocusMode() {
    if (this.fullscreenOpen()) {
      this.closeFullscreen();
    } else {
      void this.openFullscreen(this.currentIndex());
    }
  }

  // ---------------------------------------------------------------------------
  // Tam ekran soru görünümü
  // ---------------------------------------------------------------------------

  public isFullscreenCard(questionIndex: number): boolean {
    return this.fullscreenOpen() && questionIndex === this.currentIndex();
  }

  public async openFullscreen(questionIndex: number) {
    if (questionIndex !== this.currentIndex()) {
      await this.focusOnQuestion(questionIndex);
    }
    this.fullscreenOpen.set(true);
    this.attachFullscreenOverlay();
    if (!this.fullscreenOverlayRef) {
      // Overlay açılamadıysa (ör. fullscreenCardTpl henüz çözülmemiş) state'i geri al;
      // aksi halde grid'deki kart gizlenir ve soru ekrandan tamamen kaybolur.
      this.fullscreenOpen.set(false);
    }
  }

  public closeFullscreen() {
    this.fullscreenOpen.set(false);
    this.detachFullscreenOverlay();
  }

  /**
   * Tam ekran kartı `cdk-overlay-container`'a portal eder. Embedded view bu komponentin
   * ViewContainerRef'i ile oluşturulduğundan change detection ve ViewChild sorguları
   * (canvasView vb.) kart grid'deymiş gibi çalışmaya devam eder.
   */
  private attachFullscreenOverlay() {
    if (this.fullscreenOverlayRef || !this.fullscreenCardTpl) return;

    this.fullscreenOverlayRef = this.overlay.create({
      positionStrategy: this.overlay.position().global().top('0').left('0'),
      width: '100%',
      height: '100%',
      hasBackdrop: false,
      // Kart kendi içinde scroll eder (overscroll-behavior: contain); sayfa scroll'una dokunma.
      scrollStrategy: this.overlay.scrollStrategies.noop(),
      panelClass: 'solve-fullscreen-pane',
    });
    this.fullscreenOverlayRef.attach(new TemplatePortal(this.fullscreenCardTpl, this.viewContainerRef));
  }

  private detachFullscreenOverlay() {
    this.fullscreenOverlayRef?.dispose();
    this.fullscreenOverlayRef = null;
  }

  public async fullscreenPrev() {
    if (!this.canFullscreenPrev()) return;
    if (this.questionsPerView() === 1) {
      await this.prevQuestion();
    } else {
      await this.focusOnQuestion(this.currentIndex() - 1);
    }
  }

  public async fullscreenNext() {
    if (!this.canFullscreenNext()) return;
    if (this.questionsPerView() === 1) {
      await this.nextQuestion();
    } else {
      await this.focusOnQuestion(this.currentIndex() + 1);
    }
  }

  /** Son soruda "Gözden geçir" gösterilir. */
  public readonly isOnLastQuestion = computed(
    () => !this.canGoNext() && (this.testInstance?.testInstanceQuestions?.length ?? 0) > 0,
  );

  /** #841: "Testi bitir" son soruda ya da boş soru kalmayınca birincil olur. */
  public readonly finishReady = computed(() => this.isOnLastQuestion() || this.remainingCount() === 0);

  /** Issue #779: bitirmeden önce boş ve işaretli soruları listeler; soruya gitmek test bitirmez. */
  public override confirmFinishTest(): void {
    if (this.finishing() || !this.testInstance) return;

    const questions = this.testInstance.testInstanceQuestions;
    const emptyIndexes = questions.flatMap((question, index) =>
      !question.question?.isExample && !this.isQuestionAnswered(question) ? [index] : [],
    );
    const bookmarkedIndexes = [...this.bookmarkedQuestions()].sort((a, b) => a - b);
    const data: ReviewDialogData = {
      emptyIndexes,
      bookmarkedIndexes,
      labels: {
        title: this.tr('review.title'),
        summary: this.tr('review.summary', {
          answered: this.answeredCount(),
          empty: emptyIndexes.length,
          bookmarked: bookmarkedIndexes.length,
        }),
        emptyHeading: this.tr('review.emptyHeading'),
        bookmarkedHeading: this.tr('review.bookmarkedHeading'),
        allAnswered: this.tr('review.allAnswered'),
        warning: this.tr('review.warning'),
        questionAria: (number) => this.tr('question.numberAria', { number }),
        finish: this.tr('finish.dialogConfirm'),
        keepSolving: this.tr('review.keepSolving'),
      },
    };

    this.dialog
      .open<TestSolveReviewDialogComponent, ReviewDialogData, ReviewDialogResult>(TestSolveReviewDialogComponent, {
        data,
        restoreFocus: true,
        maxWidth: 'min(560px, 96vw)',
        width: '560px',
      })
      .afterClosed()
      .subscribe((result) => {
        if (result === true) {
          void this.completeTest();
        } else if (result) {
          this.selectFromMap(result.goTo);
        }
      });
  }

  /** Issue #779: oturum sürer, cevaplar kayıtlıdır; süreli testte süre işlemeye devam eder. */
  /** Issue #781: onay mesajı yalnız kayıttan sonra; kayıt hatasını diyalog kendisi gösterir. */
  public reportQuestion(): void {
    const questionId = this.testInstance?.testInstanceQuestions[this.currentIndex()]?.question?.id;
    if (!questionId) return;

    this.closeMobileMapSheet();
    const testInstanceId = this.testInstance.id;
    const data: QuestionReportDialogData = {
      labels: {
        title: this.tr('report.title'),
        message: this.tr('report.message'),
        reasonLabel: this.tr('report.reasonLabel'),
        reason: (reason) => this.tr(`report.reason.${reason}`),
        noteLabel: this.tr('report.noteLabel'),
        send: this.tr('report.send'),
        cancel: this.tr('report.cancel'),
        error: this.tr('report.error'),
      },
      submit: (reason, note) => this.questionReports.create(questionId, { testInstanceId, reason, note }),
    };

    this.dialog
      .open<QuestionReportDialogComponent, QuestionReportDialogData, QuestionReportCreated>(
        QuestionReportDialogComponent,
        { data, width: '480px', maxWidth: '95vw' },
      )
      .afterClosed()
      .subscribe((result) => {
        if (result) {
          this.showToastMessage(this.tr(result.alreadyReported ? 'report.alreadyReported' : 'report.saved'), 'success');
        }
      });
  }

  public leaveAndContinueLater(): void {
    if (!this.testInstance) return;
    void this.confirmLeave().then((confirmed) => {
      if (!confirmed) return;
      this.leaveConfirmed = true;
      const worksheetId = this.testInstance?.worksheetId;
      void this.router.navigate(worksheetId ? ['/test', worksheetId] : ['/tests']);
    });
  }

  /**
   * Issue #821: rotadan her ayrılış (bildirim, menü, geri) "Çık, sonra devam et" penceresinden geçer. Akışın kendi
   * yönlendirmeleri (sonuç sayfası, etkinliğe yönlendirme, onaylanmış çıkış) ve yüklenemeyen oturum sormadan geçer.
   */
  public canLeave(): boolean | Promise<boolean> {
    if (this.leaveConfirmed || this.redirectedToResult || !this.testInstance || this.loadError()) return true;
    return this.confirmLeave();
  }

  /** Sekme kapanır / yenilenirken yalnız kaydı süren ya da başarısız cevap varsa tarayıcı uyarısı. */
  @HostListener('window:beforeunload', ['$event'])
  public onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.leaveConfirmed || this.redirectedToResult || !this.testInstance) return;
    const status = this.saveStatus();
    if (status === 'saving' || status === 'failed') {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  /** Pencereyi açar; onaylanırsa bekleyen cevapları kaydeder. Kayıt başarısızsa uyarır ve false döner (çıkılmaz). */
  private async confirmLeave(): Promise<boolean> {
    const timed = this.testInstance.maxDurationSeconds > 0;
    const data: ConfirmDialogData = {
      title: this.tr('leave.title'),
      message: this.tr(timed ? 'leave.messageTimed' : 'leave.message'),
      confirmText: this.tr('leave.confirm'),
      cancelText: this.tr('leave.cancel'),
      icon: 'logout',
      confirmColor: 'primary',
    };
    const confirmed = await firstValueFrom(
      this.dialog.open(ConfirmDialogComponent, { data, restoreFocus: true }).afterClosed(),
    );
    if (confirmed !== true) return false;

    this.closeMobileMapSheet();
    this.flushInteractivePlayers();
    const outcomes = await this.flushPendingAnswers();
    if (outcomes.includes('failed')) {
      this.showToastMessage(this.tr('leave.saveFailed'), 'error');
      return false;
    }
    return true;
  }

  /**
   * #841: tek soru görünümünde A–E şık seçer, ← → soru değiştirir (Ctrl/Cmd'li kısayollar temel sınıfta).
   * Yazı alanında, etkileşimli bir soru bileşeninin içinde, açık diyalog / karalama / tam ekranda çalışmaz.
   */
  @HostListener('document:keydown', ['$event'])
  public onSolveShortcut(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.questionsPerView() !== 1 || this.fullscreenOpen() || this.scratchPadOpen()) return;
    if (this.dialog.openDialogs.length || isShortcutBlockedTarget(event.target)) return;
    const active = this.currentQuestions()[0];
    if (!active) return;

    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      if (this.questionLoading()) return;
      const forward = event.key === 'ArrowRight';
      if (forward ? !this.canGoNext() : !this.canGoPrev()) return;
      event.preventDefault();
      void (forward ? this.nextQuestion() : this.prevQuestion());
      return;
    }

    const letter = event.key.length === 1 ? event.key.toUpperCase() : '';
    if (!SHORTCUT_LETTERS.includes(letter)) return;
    const answer = active.region?.answers?.find((a) => (a.tag || a.label || '').trim().toUpperCase().startsWith(letter));
    if (!answer) return;
    event.preventDefault();
    this.selectChoiceForQuestion(answer, active.index);
  }

  @HostListener('document:keydown.escape')
  public onEscape() {
    if (this.fullscreenOpen()) {
      this.closeFullscreen();
    }
  }

  public override ngOnDestroy(): void {
    if (this.mobileViewportQuery) {
      this.mobileViewportQuery.removeEventListener('change', this.mobileViewportQueryListener);
    }
    this.compactViewportQuery?.removeEventListener('change', this.compactViewportQueryListener);
    this.closeMobileMapSheet();
    this.detachFullscreenOverlay();

    super.ngOnDestroy();
  }
}

const CHOICES_IN_IMAGE_KEY = 'testSolve.choicesInImage';

/** Öğrencinin cihazdaki seçimi; seçmediyse null (sunucu ayarı geçerli). */
function readChoicesInImage(): boolean | null {
  try {
    const stored = localStorage.getItem(CHOICES_IN_IMAGE_KEY);
    return stored === null ? null : stored === '1';
  } catch {
    return null;
  }
}
