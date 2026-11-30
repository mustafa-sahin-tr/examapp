import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SidenavService } from '../../services/sidenav.service';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectChange, MatSelectModule } from '@angular/material/select';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { EMPTY, Observable, forkJoin, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { SectionHeaderComponent } from '../../shared/components/section-header/section-header.component';
import { PaginationComponent } from '../../shared/components/pagination/pagination.component';
import { QuestionCanvasViewComponentv5 } from '../../shared/components/question-canvas-view-v5/question-canvas-view-v5.component';
import { QuestionLiteViewComponent } from '../question-lite-view/question-lite-view.component';
import { TestSolveScratchPadComponent } from '../test-solve/test-solve-scratch-pad.component';
import { TestSolveQuestionInkComponent } from '../test-solve/test-solve-question-ink.component';
import { TEST_SOLVE_SCOPE } from '../test-solve/test-solve-canvas-enhanced.component';
import { ScratchScope } from '../test-solve/test-solve-scratch-store';
import { createChoiceDisplay } from '../test-solve/choice-display';
import { PenColorPickerComponent } from '../../shared/components/pen-color-picker/pen-color-picker.component';
import {
  DailyProgressStepsComponent,
  DailyStepAriaLabelFn,
  DailyStepResult,
} from '../../shared/components/daily-progress-steps/daily-progress-steps.component';
import { BadgeService } from '../../services/badge.service';
import { DailyStreakInfo, dailyStreakFrom } from '../../shared/utils/daily-streak.util';
import { currentUserId } from '../../shared/utils/current-user-id.util';
import { createStorageImageResolver } from '../../shared/utils/storage-image-refresh.util';
import { StorageImageRetryDirective } from '../../shared/directives/storage-image-retry.directive';
import { PracticeService } from '../../services/practice.service';
import { StudentService } from '../../services/student.service';
import { SubjectService } from '../../services/subject.service';
import { AnswerChoice, QuestionRegion } from '../../models/draws';
import {
  DailySet,
  DailyStartScope,
  PracticeAnswerResult,
  PracticeSession,
  PracticeSessionReview,
  PracticeSessionStartRequest,
  PracticeSessionReviewQuestion,
} from '../../models/practice';
import { Question } from '../../models/question';
import { Subject } from '../../models/subject';
import { Paged } from '../../models/test-instance';
import { Topic } from '../../models/topic';

/** Sayfanin Transloco scope'u: `public/i18n/practice/<lang>.json` (issue #183). */
const SCOPE = 'practice';

/**
 * Sayfa fazları:
 * - setup:    kapsam seçimi (ders / konu) — hiçbiri seçilmezse varsayılan kapsam (kendi sınıfı + tüm dersler);
 *             aynı ekranda "Geçmiş Oturumlar" listesi
 * - question: bekleyen soru gösteriliyor; "Pas Geç" / "Cevabı Gönder"
 * - feedback: doğru/yanlış/pas geri bildirimi; "Sonraki Soru"
 * - empty:    kapsamda soru yok ya da havuz tükendi; "Kapsamı Değiştir"
 * - ended:    oturum özeti
 * - review:   geçmiş bir oturumun soru soru incelemesi (salt okunur)
 * - daily:    günün soruları modu (`?daily=1`, issue #99) açılışı: set yükleniyor / hata / havuz boş.
 *             Daily modunda kurulum atlanır; soru/geri bildirim/bitiş fazları ortaktır.
 */
type PracticePhase = 'setup' | 'question' | 'feedback' | 'empty' | 'ended' | 'review' | 'daily';

interface SubjectTopics {
  subject: Subject;
  topics: Topic[];
}

type ReviewStatusKind = 'correct' | 'wrong' | 'skipped' | 'pending';

/**
 * İnceleme ekranında tek sorunun görüntülenmeye hazır hâli. `worksheet-detail`'in
 * `regions` / `selectedChoices` / `correctChoices` üçlüsünün soru başına toplanmış karşılığı:
 * canvas sorular `region` + seçili/doğru `AnswerChoice`, metin soruları `question` (lite view).
 */
interface ReviewEntry {
  row: PracticeSessionReviewQuestion;
  kind: ReviewStatusKind;
  /** Lite view için; doğru şık `correctAnswer` olarak eşlenmiştir (Pending'de yok). */
  question: Question;
  /** Yalnız canvas sorularda dolu. */
  region: QuestionRegion | null;
  selectedChoice: AnswerChoice | undefined;
  correctChoice: AnswerChoice | undefined;
}

const SESSION_QUERY_PARAM = 'session';
/** Issue #849: A–E / 1–5 tuşunun şık sırası; şık tuşu değilse -1. */
function choiceKeyIndex(key: string): number {
  if (/^[1-5]$/.test(key)) return Number(key) - 1;
  const letter = key.toLowerCase();
  return /^[a-e]$/.test(letter) ? letter.charCodeAt(0) - 97 : -1;
}

/** Günün soruları modu (issue #99): `/practice?daily=1`. */
const DAILY_QUERY_PARAM = 'daily';
/** Issue #933: çalışma sayfasından açılan oturum `/practice?session=..&page=<id>`; bitişte sayfaya dönülür. */
const STUDY_PAGE_QUERY_PARAM = 'page';
const HISTORY_PAGE_SIZE = 10;
const EMPTY_HISTORY: Paged<PracticeSession> = { items: [], totalCount: 0, pageNumber: 1, pageSize: HISTORY_PAGE_SIZE };

/**
 * "Soru Çöz" pratik akışı (issue #63). Soru gösterimi sınav çözme ekranıyla aynı bileşenleri
 * kullanır: canvas sorular `app-question-canvas-view-v5`, metin soruları `app-question-lite-view`.
 * Backend havuzu yalnız tek doğru cevaplı (CorrectAnswerId != null) sorulardan oluştuğu için
 * sürükle-bırak etkileşimi burada ele alınmaz.
 */
@Component({
  selector: 'app-practice-solve',
  standalone: true,
  imports: [
    DatePipe,
    NgTemplateOutlet,
    RouterLink,
    MatButtonModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    SectionHeaderComponent,
    PaginationComponent,
    QuestionCanvasViewComponentv5,
    QuestionLiteViewComponent,
    TestSolveScratchPadComponent,
    TestSolveQuestionInkComponent,
    PenColorPickerComponent,
    DailyProgressStepsComponent,
    TranslocoDirective,
    StorageImageRetryDirective,
  ],
  providers: [provideTranslocoScope(SCOPE, TEST_SOLVE_SCOPE)],
  templateUrl: './practice-solve.component.html',
  styleUrls: ['./practice-solve.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKeydown($event)' },
})
export class PracticeSolveComponent implements OnInit {
  private readonly practiceService = inject(PracticeService);
  private readonly transloco = inject(TranslocoService);
  private readonly studentService = inject(StudentService);
  private readonly subjectService = inject(SubjectService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly badgeService = inject(BadgeService);
  private readonly sidenav = inject(SidenavService);

  // ── Faz / genel durum ───────────────────────────────────────────────────────
  readonly phase = signal<PracticePhase>('setup');
  /** Oturum çağrısı (başlat / sonraki / cevapla / bitir) sürüyor. */
  readonly busy = signal(false);
  /** Oturum çağrısı hatası; "Tekrar dene" `retryAction` ile son işlemi yineler. */
  readonly error = signal<string | null>(null);
  /** #508: `?session=` derin linki açılamadı (bitmiş ya da bulunamayan oturum); kurulumda bilgi kutusu. */
  readonly sessionLinkNotice = signal<'ended' | 'notFound' | null>(null);
  private retryAction: (() => void) | null = null;

  // ── Kurulum ekranı ──────────────────────────────────────────────────────────
  readonly setupLoading = signal(true);
  readonly setupError = signal<string | null>(null);
  readonly gradeId = signal<number | null>(null);
  readonly subjects = signal<Subject[]>([]);
  readonly selectedSubjectIds = signal<number[]>([]);
  readonly selectedTopicIds = signal<number[]>([]);
  readonly topicsLoading = signal(false);
  private readonly topicsBySubject = signal<Map<number, Topic[]>>(new Map());
  /** #521: bağlantının kapsamı; kurulum açılınca bir kez uygulanır. Günlük setten geçişte kurulum boş açılır (bkz. ngOnInit). */
  private linkScope: DailyStartScope | null = null;
  private pendingTopicId: number | null = null;

  readonly selectedSubjects = computed(() => {
    const ids = new Set(this.selectedSubjectIds());
    return this.subjects().filter((s) => ids.has(s.id));
  });

  /** Seçili derslerin konuları, ders başlığıyla gruplanmış (mat-optgroup). */
  readonly topicGroups = computed<SubjectTopics[]>(() => {
    const byId = this.topicsBySubject();
    return this.selectedSubjects()
      .map((subject) => ({ subject, topics: byId.get(subject.id) ?? [] }))
      .filter((g) => g.topics.length > 0);
  });

  readonly selectedTopics = computed(() => {
    const ids = new Set(this.selectedTopicIds());
    return this.topicGroups().flatMap((g) => g.topics.filter((t) => ids.has(t.id)));
  });

  readonly hasScope = computed(() => this.selectedSubjectIds().length > 0 || this.selectedTopicIds().length > 0);

  // ── Geçmiş oturumlar (kurulum ekranında) ────────────────────────────────────
  /** Issue #529: tekrar zamanı gelen soru sayısı. */
  readonly dueReviewCount = signal(0);
  /** Issue #534: bitiş metni tekrardan farklıdır: oturumda yeni sorular da vardır. */
  readonly mixedReviewSession = signal(false);
  /** Issue #933: oturum bu çalışma sayfasının sorularından açıldı. */
  readonly studyPageId = signal<number | null>(null);
  /** Issue #532: bu oturumda kaydedilen sorular. */
  private readonly savedIds = signal<ReadonlySet<number>>(new Set());
  readonly saveBusy = signal(false);
  readonly saveError = signal(false);
  readonly isSaved = computed(() => {
    const id = this.question()?.id;
    return id !== undefined && this.savedIds().has(id);
  });
  readonly historyLoading = signal(false);
  readonly historyError = signal<string | null>(null);
  readonly historyPaged = signal<Paged<PracticeSession>>(EMPTY_HISTORY);
  readonly historyPage = signal(1);
  readonly historyPageSize = HISTORY_PAGE_SIZE;
  readonly historyItems = computed(() => this.historyPaged().items);
  readonly historyTotal = computed(() => this.historyPaged().totalCount);

  private readonly subjectNameById = computed(() => new Map(this.subjects().map((s) => [s.id, s.name])));
  private readonly topicNameById = computed(() => {
    const names = new Map<number, string>();
    for (const topics of this.topicsBySubject().values()) for (const t of topics) names.set(t.id, t.name);
    return names;
  });

  // ── İnceleme (geçmiş oturum detayı) ─────────────────────────────────────────
  readonly reviewLoading = signal(false);
  readonly reviewError = signal<string | null>(null);
  readonly review = signal<PracticeSessionReview | null>(null);
  /** İncelemede gösterilen sorunun `reviewEntries` içindeki sırası. */
  readonly reviewIndex = signal(0);
  private reviewSessionId: number | null = null;

  readonly reviewSession = computed(() => this.review()?.session ?? null);
  readonly reviewQuestions = computed(() => this.review()?.questions ?? []);
  readonly reviewWrongCount = computed(() => {
    const s = this.reviewSession();
    return s ? Math.max(0, s.answeredCount - s.correctCount - s.skippedCount) : 0;
  });

  /**
   * Her inceleme satırı için canvas bölgesi + seçili/doğru şık bir kez kurulur
   * (`worksheet-detail.loadResultsForInstance` deseni). Pending satırda sunucu doğru şıkkı
   * gizlediğinden `correctChoice`/`correctAnswer` boş kalır; bu kasıtlıdır.
   */
  readonly reviewEntries = computed<ReviewEntry[]>(() =>
    this.reviewQuestions().map((row) => this.toReviewEntry(row))
  );
  readonly reviewEntry = computed<ReviewEntry | null>(() => this.reviewEntries()[this.reviewIndex()] ?? null);
  readonly reviewHasPrev = computed(() => this.reviewIndex() > 0);
  readonly reviewHasNext = computed(() => this.reviewIndex() < this.reviewEntries().length - 1);

  // ── Oturum / soru ───────────────────────────────────────────────────────────
  readonly session = signal<PracticeSession | null>(null);
  readonly question = signal<Question | null>(null);
  readonly region = signal<QuestionRegion | null>(null);
  readonly selectedAnswerId = signal<number | null>(null);
  readonly selectedChoice = signal<AnswerChoice | undefined>(undefined);
  readonly result = signal<PracticeAnswerResult | null>(null);

  /**
   * Test çözme ekranındaki karalama alanı ve soru üstüne kalem (#1175) pratik / günün sorularında da var. Kayıtlar
   * oturum kapsamında yalnız bu cihazda tutulur (sunucuya gitmez; 30 günde temizlenir).
   */
  readonly scratchPadOpen = signal(false);
  readonly inkMode = signal(false);
  readonly scratchScope = computed<ScratchScope | null>(() => {
    const id = this.session()?.id;
    return id ? `practice-${id}` : null;
  });
  protected readonly ink = viewChild(TestSolveQuestionInkComponent);
  /** "Şıklar görselde" (şıklar soruyla tek görsel, seçim harf düğmeleriyle): test çözmeyle aynı ayar ve cihaz seçimi. */
  protected readonly choiceDisplay = createChoiceDisplay();

  /**
   * issue #365 (S3): görsel yüklenemezse (imzalı URL'nin süresi doldu) oturumun salt okunur review'u yeniden çekilir ve
   * aynı görselin taze imzalı URL'siyle bir kez yeniden denenir. `next` değil `review`: cevaplanmış soruda `next` yeni
   * soru seçerdi (yan etki); review bekleyen sorunun doğru şıkkını zaten gizler.
   */
  readonly stageImageRefresh = createStorageImageResolver(
    () => {
      const id = this.session()?.id;
      return id != null ? this.practiceService.getSessionReview(id) : EMPTY;
    },
    // Soru değişince (cevap sonrası sonraki soru) 30 sn'lik önbellekteki eski review yeni sorunun görselini içermez.
    { cacheKey: () => `${this.session()?.id}:${this.question()?.id}` }
  );
  /** Geçmiş oturum inceleme ekranı için aynısı (incelenen oturumun review'u). */
  readonly reviewImageRefresh = createStorageImageResolver(
    () => {
      const id = this.review()?.session.id;
      return id != null ? this.practiceService.getSessionReview(id) : EMPTY;
    },
    { cacheKey: () => this.review()?.session.id }
  );
  readonly answeredCount = signal(0);
  readonly correctCount = signal(0);
  readonly skippedCount = signal(0);
  readonly showPassageOnly = signal(false);
  private questionShownAt = 0;

  readonly isCanvasQuestion = computed(() => !!this.question()?.isCanvasQuestion);
  readonly isPassageFirstActive = computed(() => {
    const q = this.question();
    return !!q?.showPassageFirst && !!q?.passage;
  });
  readonly canSubmit = computed(() => this.phase() === 'question' && this.selectedAnswerId() != null && !this.busy());
  readonly wrongCount = computed(() => Math.max(0, this.answeredCount() - this.correctCount() - this.skippedCount()));
  readonly accuracy = computed(() => {
    const graded = this.answeredCount() - this.skippedCount();
    return graded > 0 ? Math.round((this.correctCount() / graded) * 100) : 0;
  });
  /** Issue #849: soru ya da geri bildirim gösteriliyor — sekmeler ve büyük başlık gizli, tek satır başlık. */
  readonly inSession = computed(() => this.phase() === 'question' || this.phase() === 'feedback');
  /** Ekrandaki sorunun sırası (pas geçilenler dahil); geri bildirimde cevaplanan soru sayılmıştır. */
  readonly questionNumber = computed(() => this.answeredCount() + (this.phase() === 'feedback' ? 0 : 1));
  readonly sessionScope = computed(() => {
    const session = this.session();
    if (!session) return '';
    return this.studyPageId() !== null ? this.text('studyPage.scope') : this.scopeLabel(session);
  });
  private readonly syncSectionTabs = effect(() => this.sidenav.sectionTabsHidden.set(this.inSession()));
  /** Canvas görünümü: cevap sonrası v5 doğru/yanlış boyamasını `result` modunda yapar. */
  readonly canvasMode = computed<'exam' | 'result'>(() => (this.phase() === 'feedback' ? 'result' : 'exam'));

  readonly feedbackKind = computed<'correct' | 'wrong' | 'skipped' | null>(() => {
    const r = this.result();
    if (!r || this.phase() !== 'feedback') return null;
    if (r.skipped) return 'skipped';
    return r.isCorrect ? 'correct' : 'wrong';
  });

  // ── Günün soruları (daily modu, issue #99) ──────────────────────────────────
  readonly dailyMode = signal(false);
  readonly daily = signal<DailySet | null>(null);
  /** Set getiriliyor / oturum açılıyor (faz `daily`). */
  readonly dailyLoading = signal(false);
  readonly dailyLoadError = signal<string | null>(null);
  /** Cevaplanmış adımların sonucu, çözülme sırasıyla. */
  readonly dailyResults = signal<DailyStepResult[]>([]);
  /** Gün içinde tekrar açıldı ve önceden cevaplanmış soru var: "kaldığın yerden" notu. */
  readonly dailyResumed = signal(false);
  /** Set zaten tamamlanmışken açıldı: çözme ekranı yerine "zaten tamamladın" bitişi. */
  readonly dailyAlreadyDone = signal(false);
  readonly dailyStreak = signal<DailyStreakInfo | null>(null);

  readonly dailyTotal = computed(() => Math.max(0, this.daily()?.total ?? 0));
  readonly dailyDate = computed(() => this.daily()?.date ?? null);
  /** Şu an çözülen adım (0 tabanlı); geri bildirimde ve bitişte yok. */
  readonly dailyCurrentIndex = computed(() => {
    const done = this.dailyResults().length;
    return this.phase() === 'question' && done < this.dailyTotal() ? done : null;
  });
  /** "Soru n / N" sayacındaki n. */
  readonly dailyStepNumber = computed(() => {
    const done = this.dailyResults().length;
    const n = this.phase() === 'question' ? done + 1 : done;
    return Math.min(Math.max(n, 1), Math.max(this.dailyTotal(), 1));
  });
  /** Bitiş ekranındaki "Cevapları incele" için oturum id'si (tamamlanmış sette GET daily'den gelir). */
  readonly dailySessionId = computed(() => this.session()?.id ?? this.daily()?.sessionId ?? null);
  /** Kaydedilmiş kapsamın etiketi (#66, daily şeridindeki chip); rastgele sette null. */
  readonly dailyScopeLabel = computed(() => {
    const scope = this.daily()?.scope;
    if (!scope) return null;
    return [scope.subjectName, scope.topicName, scope.subTopicName].filter((n): n is string => !!n).join(' · ') || null;
  });
  readonly dailyFilledFromGeneral = computed(() => !!this.daily()?.scope?.filledFromGeneral);
  readonly dailyStepAriaLabel: DailyStepAriaLabelFn = (n, state) =>
    this.text('daily.stepAria', { n, status: this.text(`daily.status.${state}`) });

  private readonly endedTitle = viewChild<ElementRef<HTMLElement>>('endedTitle');

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.sidenav.sectionTabsHidden.set(false));
    if (this.route.snapshot.queryParamMap.get(DAILY_QUERY_PARAM) === '1') {
      this.dailyMode.set(true);
      this.loadDaily();
      return;
    }

    this.linkScope = this.scopeFromQuery();
    const studyPage = Number(this.route.snapshot.queryParamMap.get(STUDY_PAGE_QUERY_PARAM));
    if (Number.isInteger(studyPage) && studyPage > 0) this.studyPageId.set(studyPage);
    this.loadSetupData();
    this.loadHistory(1);
    this.loadDueReview();

    const sessionParam = Number(this.route.snapshot.queryParamMap.get(SESSION_QUERY_PARAM));
    if (Number.isInteger(sessionParam) && sessionParam > 0) {
      this.resumeSession(sessionParam, true);
    }
  }

  // ── Kurulum ─────────────────────────────────────────────────────────────────

  loadSetupData(): void {
    this.setupLoading.set(true);
    this.setupError.set(null);

    this.studentService
      .getProfile()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (profile) => {
          const gradeId = profile.gradeId > 0 ? profile.gradeId : null;
          this.gradeId.set(gradeId);
          if (!gradeId) {
            this.subjects.set([]);
            this.setupLoading.set(false);
            return;
          }
          this.subjectService
            .getCoreSubjectsByGrade(gradeId)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
              next: (subjects) => {
                this.subjects.set(subjects);
                this.setupLoading.set(false);
                this.applyScopeFromQuery();
              },
              error: (err: unknown) => {
                this.setupError.set(this.messageOf(err, this.text('setup.loadError')));
                this.setupLoading.set(false);
              },
            });
        },
        error: (err: unknown) => {
          this.setupError.set(this.messageOf(err, this.text('setup.profileError')));
          this.setupLoading.set(false);
        },
      });
  }

  /**
   * #521: "Bu konuda pratik yap" bağlantısı (`?subjectId=..&topicId=..`) kurulumu önceden doldurur. Öğrencinin sınıfında
   * olmayan ders ya da konu seçilmez (konu, sınıf değiştirmeden önceki performanstan gelebilir).
   */
  private applyScopeFromQuery(): void {
    const scope = this.linkScope;
    this.linkScope = null;
    if (!scope || !this.subjects().some((s) => s.id === scope.subjectId)) return;
    this.pendingTopicId = scope.topicId ?? null;
    this.setSelectedSubjects([scope.subjectId]);
  }

  onSubjectsChange(event: MatSelectChange): void {
    this.setSelectedSubjects((event.value as number[]) ?? []);
  }

  removeSubject(subjectId: number): void {
    this.setSelectedSubjects(this.selectedSubjectIds().filter((id) => id !== subjectId));
  }

  onTopicsChange(event: MatSelectChange): void {
    this.selectedTopicIds.set((event.value as number[]) ?? []);
  }

  removeTopic(topicId: number): void {
    this.selectedTopicIds.set(this.selectedTopicIds().filter((id) => id !== topicId));
  }

  private setSelectedSubjects(ids: number[]): void {
    this.selectedSubjectIds.set(ids);

    // Kaldırılan derslerin konularını seçimden düşür.
    const allowedTopicIds = new Set(
      ids.flatMap((subjectId) => (this.topicsBySubject().get(subjectId) ?? []).map((t) => t.id))
    );
    this.selectedTopicIds.update((current) => current.filter((id) => allowedTopicIds.has(id)));

    const gradeId = this.gradeId();
    const missing = ids.filter((subjectId) => !this.topicsBySubject().has(subjectId));
    if (!gradeId || missing.length === 0) return;

    this.topicsLoading.set(true);
    const requests = missing.map((subjectId) =>
      this.subjectService.getTopicsBySubjectAndGrade(subjectId, gradeId).pipe(
        map((topics) => ({ subjectId, topics })),
        catchError(() => of({ subjectId, topics: [] as Topic[] }))
      )
    );
    forkJoin(requests)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((results) => {
        this.topicsBySubject.update((current) => {
          const next = new Map(current);
          for (const r of results) next.set(r.subjectId, r.topics);
          return next;
        });
        const pendingTopicId = this.pendingTopicId;
        this.pendingTopicId = null;
        // Öğrenci konular yüklenirken dersi kaldırdıysa konu seçilmez: görünmeyen bir filtre kalırdı.
        const selected = new Set(this.selectedSubjectIds());
        if (pendingTopicId != null && results.some((r) => selected.has(r.subjectId) && r.topics.some((t) => t.id === pendingTopicId))) {
          this.selectedTopicIds.set([pendingTopicId]);
        }
        this.topicsLoading.set(false);
      });
  }

  // ── Geçmiş oturumlar ────────────────────────────────────────────────────────

  loadHistory(page: number = this.historyPage()): void {
    this.historyLoading.set(true);
    this.historyError.set(null);
    this.historyPage.set(page);

    this.practiceService
      .listSessions(page, HISTORY_PAGE_SIZE)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (paged) => {
          this.historyPaged.set(paged);
          this.historyLoading.set(false);
        },
        error: (err: unknown) => {
          this.historyError.set(this.messageOf(err, this.text('history.loadError')));
          this.historyLoading.set(false);
        },
      });
  }

  onHistoryPageChange(page: number): void {
    if (page !== this.historyPage()) this.loadHistory(page);
  }

  /** Liste öğesi yalnız id taşır; adlar kurulum ekranının zaten yüklediği ders/konu kaynağından çözülür. */
  scopeLabel(session: PracticeSession): string {
    if (session.subjectIds.length === 0 && session.topicIds.length === 0) return this.text('scope.allSubjects');

    const subjectNames = this.subjectNameById();
    const parts: string[] = [];
    const subjects = session.subjectIds.map(
      (id) => subjectNames.get(id) ?? this.text('scope.subjectFallback', { id })
    );
    if (subjects.length) parts.push(subjects.join(', '));

    if (session.topicIds.length) {
      const topicNames = this.topicNameById();
      const resolved = session.topicIds.map((id) => topicNames.get(id)).filter((n): n is string => !!n);
      parts.push(
        resolved.length === session.topicIds.length
          ? resolved.join(', ')
          : this.text('scope.topicCount', { count: session.topicIds.length })
      );
    }
    return parts.join(' · ');
  }

  /** Cevaplanan sorular içinde (pas hariç) doğru yüzdesi. */
  accuracyOf(session: PracticeSession): number {
    const graded = session.answeredCount - session.skippedCount;
    return graded > 0 ? Math.round((session.correctCount / graded) * 100) : 0;
  }

  wrongCountOf(session: PracticeSession): number {
    return Math.max(0, session.answeredCount - session.correctCount - session.skippedCount);
  }

  /** Bitmiş oturum süresi ("12 dk" / "45 sn"); aktif oturumda boş. */
  durationLabel(session: PracticeSession): string {
    if (!session.endTime) return '';
    const seconds = Math.max(0, Math.round((Date.parse(session.endTime) - Date.parse(session.startTime)) / 1000));
    return seconds < 60
      ? this.text('duration.seconds', { count: seconds })
      : this.text('duration.minutes', { count: Math.round(seconds / 60) });
  }

  /** Listeden tıklama: aktif oturum kaldığı yerden devam eder, bitmiş oturum incelemeye açılır. */
  openHistoryItem(session: PracticeSession): void {
    if (session.status === 'Active') {
      this.resumeSession(session.id);
      return;
    }
    this.openReview(session.id);
  }

  // ── İnceleme ────────────────────────────────────────────────────────────────

  openReview(sessionId: number): void {
    this.reviewSessionId = sessionId;
    this.review.set(null);
    this.reviewIndex.set(0);
    this.error.set(null);
    this.phase.set('review');
    this.loadReview();
  }

  loadReview(): void {
    const sessionId = this.reviewSessionId;
    if (sessionId == null) return;

    this.reviewLoading.set(true);
    this.reviewError.set(null);

    this.practiceService
      .getSessionReview(sessionId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (review) => {
          this.review.set(review);
          this.reviewIndex.set(0);
          this.reviewLoading.set(false);
        },
        error: (err: unknown) => {
          this.reviewError.set(this.messageOf(err, this.text('review.loadError')));
          this.reviewLoading.set(false);
        },
      });
  }

  /** İncelemeden kurulum + geçmiş listesine dön; liste yeniden yüklenir. */
  closeReview(): void {
    this.reviewSessionId = null;
    this.review.set(null);
    if (this.dailyMode()) {
      // Daily modunda inceleme bitiş ekranından açılır; oraya döner.
      this.phase.set('ended');
      this.focusEndedTitle();
      return;
    }
    this.resetToSetup();
  }

  /** Numaralı şeritten ya da ileri/geri düğmesinden soru seçimi (`worksheet-detail.questionSelected`). */
  selectReviewQuestion(index: number): void {
    if (index < 0 || index >= this.reviewEntries().length) return;
    this.reviewIndex.set(index);
  }

  reviewPrev(): void {
    this.selectReviewQuestion(this.reviewIndex() - 1);
  }

  reviewNext(): void {
    this.selectReviewQuestion(this.reviewIndex() + 1);
  }

  reviewStatusKind(question: PracticeSessionReviewQuestion): ReviewStatusKind {
    if (question.status === 'Pending') return 'pending';
    if (question.status === 'Skipped' || question.isSkipped) return 'skipped';
    return question.isCorrect ? 'correct' : 'wrong';
  }

  /** Inceleme durumunun ceviri anahtari (`practice` onekine goreli). */
  reviewKindLabelKey(kind: ReviewStatusKind): string {
    return `review.status.${kind}`;
  }

  /** Sozlukten senkron metin; sayfa sablonu render oldugunda scope yuklu olur. */
  private text(key: string, params?: Record<string, unknown>): string {
    return this.transloco.translate<string>(`${SCOPE}.${key}`, params) ?? '';
  }

  private toReviewEntry(row: PracticeSessionReviewQuestion): ReviewEntry {
    const source = row.question;
    const correctAnswerId = source.correctAnswerId ?? null;
    const correctAnswer =
      source.correctAnswer ??
      (correctAnswerId != null ? source.answers?.find((a) => a.id === correctAnswerId) : undefined);
    // Lite view doğru şıkkı `question.correctAnswer` üzerinden boyar (applyResult ile aynı).
    const question: Question = { ...source, correctAnswerId: correctAnswerId ?? undefined, correctAnswer };

    if (!source.isCanvasQuestion) {
      return {
        row,
        kind: this.reviewStatusKind(row),
        question,
        region: null,
        selectedChoice: undefined,
        correctChoice: undefined,
      };
    }

    // v5 seçimi referans eşitliğiyle karşılaştırır: şıklar YENİ bölgenin nesnelerinden alınır.
    const region = this.practiceService.toQuestionRegion(source, correctAnswerId);
    return {
      row,
      kind: this.reviewStatusKind(row),
      question,
      region,
      selectedChoice:
        row.selectedAnswerId != null ? region.answers.find((a) => a.id === row.selectedAnswerId) : undefined,
      correctChoice: correctAnswerId != null ? region.answers.find((a) => a.id === correctAnswerId) : undefined,
    };
  }

  // ── Oturum akışı ────────────────────────────────────────────────────────────

  startSession(): void {
    this.openSession({ subjectIds: this.selectedSubjectIds(), topicIds: this.selectedTopicIds() }, () => this.startSession());
  }

  /** Issue #532: çözülen soruyu kaydeder ya da kaydı kaldırır. */
  toggleSaved(): void {
    const id = this.question()?.id;
    if (id === undefined) {
      return;
    }
    const saved = this.isSaved();
    const request = saved ? this.practiceService.unsaveQuestion(id) : this.practiceService.saveQuestion(id);
    this.saveBusy.set(true);
    this.saveError.set(false);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.savedIds.update((ids) => {
          const next = new Set(ids);
          if (saved) {
            next.delete(id);
          } else {
            next.add(id);
          }
          return next;
        });
        this.saveBusy.set(false);
      },
      error: () => {
        this.saveBusy.set(false);
        this.saveError.set(true);
      },
    });
  }

  /** Issue #529: tekrar zamanı gelen sorularla oturum. */
  startDueReview(): void {
    this.openSession({ dueReview: true }, () => this.startDueReview());
  }

  /** Issue #534: tekrar, yanlış defteri ve zayıf konulardan karışık mini deneme. Kaynak yoksa sunucu mesajı gösterilir. */
  startMixedReview(): void {
    this.openSession({ mixedReview: true }, () => this.startMixedReview());
  }

  private loadDueReview(): void {
    this.practiceService
      .getDueReview()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (due) => this.dueReviewCount.set(due.totalCount),
        // Kart isteğe bağlı: hata pratiği engellemez, yalnız kart görünmez.
        error: () => this.dueReviewCount.set(0),
      });
  }

  private openSession(request: PracticeSessionStartRequest, retry: () => void): void {
    // #524: the setup opened from a `?session=` link that could not be resumed (#508) counts as a deep-link start.
    if (this.sessionLinkNotice() !== null && !request.startedVia)
      request = { ...request, startedVia: 'DeepLink' };
    this.mixedReviewSession.set(request.mixedReview === true);
    this.run(this.practiceService.startSession(request), retry, (session) => {
      this.sessionLinkNotice.set(null);
      this.session.set(session);
      this.answeredCount.set(session.answeredCount);
      this.correctCount.set(session.correctCount);
      this.skippedCount.set(session.skippedCount);
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { [SESSION_QUERY_PARAM]: session.id },
        replaceUrl: true,
      });
      this.loadNext();
    });
  }

  /**
   * Sayfa yenilemede `?session=` ile ya da geçmiş listesinden aktif oturuma geri döner;
   * bitmişse kurulumda kalır.
   */
  private resumeSession(sessionId: number, fromLink = false): void {
    const onError = fromLink
      ? (err: unknown): boolean => {
          // #508: başka öğrencinin / olmayan oturum API'de 404 (sızıntı yok); genel hata yerine kurulum + bilgi.
          if (!(err instanceof HttpErrorResponse) || ![400, 403, 404].includes(err.status)) return false;
          this.clearSessionParam();
          this.sessionLinkNotice.set('notFound');
          return true;
        }
      : undefined;
    this.run(
      this.practiceService.getSession(sessionId),
      () => this.resumeSession(sessionId, fromLink),
      (session) => {
        if (session.status !== 'Active') {
          this.clearSessionParam();
          if (fromLink) this.sessionLinkNotice.set('ended');
          return;
        }
        this.sessionLinkNotice.set(null);
        this.session.set(session);
        this.answeredCount.set(session.answeredCount);
        this.correctCount.set(session.correctCount);
        this.skippedCount.set(session.skippedCount);
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { [SESSION_QUERY_PARAM]: session.id },
          replaceUrl: true,
        });
        this.loadNext();
      },
      onError
    );
  }

  loadNext(): void {
    const session = this.session();
    if (!session) return;

    this.run(this.practiceService.getNextQuestion(session.id), () => this.loadNext(), (next) => {
      this.answeredCount.set(next.answeredCount);
      this.correctCount.set(next.correctCount);
      this.result.set(null);
      this.selectedAnswerId.set(null);
      this.selectedChoice.set(undefined);

      if (next.poolExhausted || !next.question) {
        if (this.dailyMode()) {
          // Günlük setin soruları bitti: boş durum değil, set bitişi.
          this.finishDaily();
          return;
        }
        this.question.set(null);
        this.region.set(null);
        this.phase.set('empty');
        return;
      }

      const question = next.question;
      this.question.set(question);
      this.region.set(question.isCanvasQuestion ? this.practiceService.toQuestionRegion(question) : null);
      this.showPassageOnly.set(!!question.showPassageFirst && !!question.passage);
      this.questionShownAt = Date.now();
      this.phase.set('question');
    });
  }

  /**
   * Issue #849: klavye — A–E (ya da 1–5) şık seçer, Enter gönderir; geri bildirimde Enter sonraki soru.
   * Yazı alanında ya da değiştirici tuşla basılınca karışmaz.
   */
  onKeydown(event: KeyboardEvent): void {
    if (!this.inSession() || event.ctrlKey || event.metaKey || event.altKey || this.busy()) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (event.key === 'Enter') {
      if (target?.closest('button, a')) return;
      event.preventDefault();
      if (this.phase() === 'feedback') this.advance();
      else if (this.canSubmit()) this.submitAnswer();
      return;
    }
    if (this.phase() !== 'question' || this.showPassageOnly()) return;
    const index = choiceKeyIndex(event.key);
    if (index < 0) return;
    const region = this.question()?.isCanvasQuestion ? this.region() : null;
    if (region) {
      const choice = region.answers[index];
      if (choice) this.selectChoice(choice);
    } else {
      const answer = this.question()?.answers?.[index];
      if (answer) this.selectAnswer(answer.id);
    }
  }

  /** Canvas görünümünden (v5) şık seçimi. */
  selectChoice(choice: AnswerChoice): void {
    if (this.phase() !== 'question') return;
    this.selectedChoice.set(choice);
    this.selectedAnswerId.set(choice.id);
  }

  /** Metin görünümünden (lite view) şık seçimi. */
  selectAnswer(answerId: number): void {
    if (this.phase() !== 'question') return;
    this.selectedAnswerId.set(answerId);
  }

  submitAnswer(): void {
    const question = this.question();
    const session = this.session();
    const selectedAnswerId = this.selectedAnswerId();
    if (!question || !session || selectedAnswerId == null || this.phase() !== 'question') return;

    const request = {
      questionId: question.id,
      selectedAnswerId,
      skipped: false,
      timeTaken: this.elapsedSeconds(),
    };
    this.run(this.practiceService.submitAnswer(session.id, request), () => this.submitAnswer(), (r) =>
      this.applyResult(r)
    );
  }

  skipQuestion(): void {
    const question = this.question();
    const session = this.session();
    if (!question || !session || this.phase() !== 'question') return;

    const request = {
      questionId: question.id,
      selectedAnswerId: null,
      skipped: true,
      timeTaken: this.elapsedSeconds(),
    };
    this.run(this.practiceService.submitAnswer(session.id, request), () => this.skipQuestion(), (r) =>
      this.applyResult(r)
    );
  }

  private applyResult(r: PracticeAnswerResult): void {
    const question = this.question();
    if (!question) return;

    this.result.set(r);
    if (this.dailyMode()) {
      this.dailyResults.update((list) => [...list, r.skipped ? 'skipped' : r.isCorrect ? 'correct' : 'wrong']);
    }
    this.answeredCount.set(r.answeredCount);
    this.correctCount.set(r.correctCount);
    if (r.skipped) this.skippedCount.update((n) => n + 1);

    // Doğru şık artık biliniyor: canvas bölgesini yeniden kur (isCorrect bayrakları) ve
    // seçili şıkkı YENİ bölgenin nesnesiyle eşle — v5 seçimi referans eşitliğiyle karşılaştırır.
    if (question.isCanvasQuestion) {
      const region = this.practiceService.toQuestionRegion(question, r.correctAnswerId);
      this.region.set(region);
      const selectedId = this.selectedAnswerId();
      this.selectedChoice.set(selectedId != null ? region.answers.find((a) => a.id === selectedId) : undefined);
    } else {
      // Lite view doğru şıkkı `question.correctAnswer` üzerinden boyar.
      const correctAnswer = question.answers?.find((a) => a.id === r.correctAnswerId);
      this.question.set({ ...question, correctAnswerId: r.correctAnswerId ?? undefined, correctAnswer });
    }

    this.showPassageOnly.set(false);
    this.phase.set('feedback');
  }

  finishSession(): void {
    const session = this.session();
    if (!session) {
      this.resetToSetup();
      return;
    }
    this.run(this.practiceService.endSession(session.id), () => this.finishSession(), (ended) => {
      this.session.set(ended);
      this.answeredCount.set(ended.answeredCount);
      this.correctCount.set(ended.correctCount);
      this.skippedCount.set(ended.skippedCount);
      this.phase.set('ended');
      this.clearSessionParam();
    });
  }

  /** Boş durumdan / özetten kuruluma dön; aktif oturum varsa önce sonlandır. */
  changeScope(): void {
    const session = this.session();
    if (session && session.status === 'Active') {
      this.run(this.practiceService.endSession(session.id), () => this.changeScope(), () => this.resetToSetup());
      return;
    }
    this.resetToSetup();
  }

  /** Issue #933: oturumu kapatıp çalışma sayfasına döner. */
  backToStudyPage(): void {
    const pageId = this.studyPageId();
    if (pageId === null) return;
    const open = () => void this.router.navigate(['/study-page', pageId]);
    const session = this.session();
    if (session && session.status === 'Active') {
      this.run(this.practiceService.endSession(session.id), () => this.backToStudyPage(), open);
      return;
    }
    open();
  }

  onHeaderBack(): void {
    if (this.phase() === 'review') {
      this.closeReview();
      return;
    }
    if (this.dailyMode()) {
      // Günlük set oturumu sonlandırılmaz: aynı gün kaldığı yerden devam edilir.
      void this.router.navigate(['/dashboard']);
      return;
    }
    if (this.phase() === 'setup' || this.phase() === 'ended') {
      void this.router.navigate(['/dashboard']);
      return;
    }
    this.finishSession();
  }

  retry(): void {
    const action = this.retryAction;
    this.error.set(null);
    action?.();
  }

  showQuestion(): void {
    this.showPassageOnly.set(false);
  }

  showPassage(): void {
    if (this.isPassageFirstActive()) this.showPassageOnly.set(true);
  }

  // ── Günün soruları (daily modu) ─────────────────────────────────────────────

  /** Bugünün setini getirir ve duruma göre yönlendirir. */
  loadDaily(): void {
    this.phase.set('daily');
    this.dailyLoading.set(true);
    this.dailyLoadError.set(null);
    this.error.set(null);

    this.practiceService
      .getDailySet()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (set) => {
          this.daily.set(set);
          if (set.status === 'Completed') {
            this.dailyLoading.set(false);
            this.showDailyCompleted(set);
            return;
          }
          if (set.status === 'Empty' || set.total <= 0) {
            this.dailyLoading.set(false);
            return;
          }
          // NotStarted'da `sessionId` dolu olabilir; start idempotent olduğu için yine çağrılır.
          // #66: kapsam yalnız oturumu açılmamış sette gönderilir.
          this.startDaily(set, set.sessionId == null ? this.scopeFromQuery() : null);
        },
        error: (err: unknown) => {
          this.dailyLoading.set(false);
          this.dailyLoadError.set(this.messageOf(err, this.text('daily.loadError')));
        },
      });
  }

  /**
   * Oturumu açar (idempotent; devam eden sette aynı oturum döner). `status: 'Completed'` gelirse
   * çözme ekranı açılmaz, `next` çağrılmaz (Ended oturumda 400). 409 yalnız set boşken döner: Empty.
   */
  private startDaily(set: DailySet, scope: DailyStartScope | null = null): void {
    this.practiceService
      .startDailySet(scope)
      .pipe(
        switchMap((start) => {
          // #66: kapsamla yeniden üretilen sette toplam ve kaydedilen kapsam start cevabından gelir.
          set = {
            ...set,
            total: start.total ?? set.total,
            scope: start.scope !== undefined ? start.scope : set.scope,
          };
          this.daily.set(set);
          if (start.status === 'Completed') {
            return of({ completedSessionId: start.sessionId, session: null, results: [] as DailyStepResult[] });
          }
          return this.openDailySession(start.sessionId).pipe(
            map(({ session, results }) => ({ completedSessionId: null, session, results }))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: ({ completedSessionId, session, results }) => {
          this.dailyLoading.set(false);
          if (completedSessionId != null || !session) {
            const completed: DailySet = { ...set, status: 'Completed', sessionId: completedSessionId ?? set.sessionId };
            this.daily.set(completed);
            this.showDailyCompleted(completed);
            return;
          }
          this.session.set(session);
          this.answeredCount.set(session.answeredCount);
          this.correctCount.set(session.correctCount);
          this.skippedCount.set(session.skippedCount);
          this.dailyResults.set(results);
          this.dailyResumed.set(set.status === 'InProgress' || session.answeredCount > 0);
          if (session.status !== 'Active' || results.length >= this.dailyTotal()) {
            this.finishDaily();
            return;
          }
          this.loadNext();
        },
        error: (err: unknown) => {
          this.dailyLoading.set(false);
          // #500: sayfa açıkken başka sekmede cevap verildiyse kapsam artık değişmez: set boş değil, kapsamsız devam edilir.
          if (scope && err instanceof HttpErrorResponse && err.status === 409 && err.error?.errorCode === 'DailySetAlreadyStarted') {
            this.dailyLoading.set(true);
            this.startDaily(set, null);
            return;
          }
          if (err instanceof HttpErrorResponse && err.status === 409) {
            // Set boş: havuz boş durumu (faz `daily`).
            this.daily.set({ ...set, status: 'Empty' });
            return;
          }
          this.dailyLoadError.set(this.messageOf(err, this.text('daily.loadError')));
        },
      });
  }

  /**
   * #66, #521: bağlantının taşıdığı kapsam (`?subjectId=..&topicId=..&subTopicId=..`, günlük sette `daily=1` ile). Konu ders olmadan,
   * alt konu konu olmadan dikkate alınmaz; geçersiz sayılar yok sayılır (sunucu da doğrular).
   */
  private scopeFromQuery(): DailyStartScope | null {
    const params = this.route.snapshot.queryParamMap;
    const positive = (name: string): number | null => {
      const value = Number(params.get(name));
      return Number.isInteger(value) && value > 0 ? value : null;
    };
    const subjectId = positive('subjectId');
    if (subjectId == null) return null;
    const topicId = positive('topicId');
    return { subjectId, topicId, subTopicId: topicId == null ? null : positive('subTopicId') };
  }

  /** Aktif günlük oturum + önceden cevaplanmış adımlar (review'dan sırayla; olmazsa sayılardan). */
  private openDailySession(sessionId: number): Observable<{ session: PracticeSession; results: DailyStepResult[] }> {
    return this.practiceService.getSession(sessionId).pipe(
        switchMap((session) => {
          const results$: Observable<DailyStepResult[]> =
            session.answeredCount > 0
              ? this.practiceService.getSessionReview(session.id).pipe(
                  map((review) => this.resultsFromReview(review)),
                  catchError(() =>
                    of(
                      this.resultsFromCounts(
                        session.correctCount,
                        session.answeredCount - session.correctCount - session.skippedCount,
                        session.skippedCount
                      )
                    )
                  )
                )
              : of([]);
          return results$.pipe(map((results) => ({ session, results })));
        }),
    );
  }

  /** Geri bildirimden sonraki adım: set bittiyse bitiş, değilse sonraki soru. */
  advance(): void {
    this.saveError.set(false);
    if (this.dailyMode() && this.dailyResults().length >= this.dailyTotal()) {
      this.finishDaily();
      return;
    }
    this.loadNext();
  }

  /**
   * Günlük set bitti: aktif oturumu kapat (idempotent), bitiş ekranı + seri notu, odak başlığa.
   * Oturum zaten bitmişse `endSession` çağrılmaz; doğrudan bitiş ekranı.
   */
  finishDaily(): void {
    const session = this.session();
    if (!session) return;
    if (session.status !== 'Active') {
      this.showDailyEnded(session);
      return;
    }
    this.run(this.practiceService.endSession(session.id), () => this.finishDaily(), (ended) =>
      this.showDailyEnded(ended)
    );
  }

  private showDailyEnded(ended: PracticeSession): void {
    this.session.set(ended);
    this.answeredCount.set(ended.answeredCount);
    this.correctCount.set(ended.correctCount);
    this.skippedCount.set(ended.skippedCount);
    this.question.set(null);
    this.region.set(null);
    this.dailyAlreadyDone.set(false);
    this.dailyResumed.set(false);
    this.phase.set('ended');
    this.loadDailyStreak();
    this.focusEndedTitle();
  }

  /** Tamamlanmış set tekrar açıldı: çözme ekranı açılmaz, "zaten tamamladın" bitişi. */
  private showDailyCompleted(set: DailySet): void {
    const skipped = Math.max(0, set.skipped);
    this.dailyAlreadyDone.set(true);
    this.answeredCount.set(set.answered);
    this.correctCount.set(set.correct);
    this.skippedCount.set(skipped);
    this.dailyResults.set(this.resultsFromCounts(set.correct, set.wrong, skipped));
    this.phase.set('ended');
    this.loadDailyStreak();
    this.focusEndedTitle();

    // Şerit sırası için gerçek sonuçlar; alınamazsa sayılardan türetilen sıra kalır.
    if (set.sessionId != null) {
      this.practiceService
        .getSessionReview(set.sessionId)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (review) => {
            const results = this.resultsFromReview(review);
            if (results.length) this.dailyResults.set(results);
          },
          error: () => undefined,
        });
    }
  }

  /** Daily bitişinden serbest pratiğe: aynı sayfa kurulum fazına döner, `daily` parametresi düşer. */
  goFreePractice(): void {
    this.dailyMode.set(false);
    this.daily.set(null);
    this.dailyResults.set([]);
    this.dailyAlreadyDone.set(false);
    this.dailyResumed.set(false);
    this.dailyStreak.set(null);
    this.dailyLoadError.set(null);
    this.resetToSetup();
    this.loadSetupData();
  }

  /** Seri notu yalnız mevcut rozet verisinden; hata/rozet yoksa not gizli kalır (karar 1). */
  private loadDailyStreak(): void {
    const userId = currentUserId();
    if (!userId) return;
    this.badgeService
      .getUserBadgeProgress(userId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => this.dailyStreak.set(dailyStreakFrom(response?.summary, response?.badgeProgress)),
        error: () => this.dailyStreak.set(null),
      });
  }

  private focusEndedTitle(): void {
    afterNextRender(() => this.endedTitle()?.nativeElement.focus(), { injector: this.injector });
  }

  private resultsFromReview(review: PracticeSessionReview): DailyStepResult[] {
    return review.questions
      .filter((row) => row.status !== 'Pending')
      .map((row) => this.reviewStatusKind(row))
      .filter((kind): kind is DailyStepResult => kind !== 'pending');
  }

  /** Sıra bilinmiyorsa: doğrular, yanlışlar, paslar. */
  private resultsFromCounts(correct: number, wrong: number, skipped: number): DailyStepResult[] {
    return [
      ...Array<DailyStepResult>(Math.max(0, correct)).fill('correct'),
      ...Array<DailyStepResult>(Math.max(0, wrong)).fill('wrong'),
      ...Array<DailyStepResult>(Math.max(0, skipped)).fill('skipped'),
    ];
  }

  // ── Yardımcılar ─────────────────────────────────────────────────────────────

  private resetToSetup(): void {
    this.session.set(null);
    this.question.set(null);
    this.region.set(null);
    this.result.set(null);
    this.selectedAnswerId.set(null);
    this.selectedChoice.set(undefined);
    this.answeredCount.set(0);
    this.correctCount.set(0);
    this.skippedCount.set(0);
    this.error.set(null);
    this.retryAction = null;
    this.phase.set('setup');
    this.clearSessionParam();
    // Yeni biten/başlayan oturum listede görünsün.
    this.loadHistory(1);
    this.loadDueReview();
  }

  private clearSessionParam(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      // Serbest pratiğe geçilince `daily` de düşer; daily modunda kalır (yenileme aynı seti açar).
      queryParams: this.dailyMode()
        ? { [SESSION_QUERY_PARAM]: null }
        : { [SESSION_QUERY_PARAM]: null, [DAILY_QUERY_PARAM]: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  private elapsedSeconds(): number {
    return Math.max(0, Math.round((Date.now() - this.questionShownAt) / 1000));
  }

  /** Tek noktadan busy / error / retry yönetimi. */
  /** `onError` true dönerse hata ele alınmıştır; genel hata kutusu gösterilmez. */
  private run<T>(
    source: Observable<T>,
    retry: () => void,
    onSuccess: (value: T) => void,
    onError?: (err: unknown) => boolean
  ): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    this.retryAction = retry;

    source.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (value) => {
        this.busy.set(false);
        onSuccess(value);
      },
      error: (err: unknown) => {
        this.busy.set(false);
        if (onError?.(err)) return;
        this.error.set(this.messageOf(err, this.text('error.generic')));
      },
    });
  }

  private messageOf(err: unknown, fallback: string): string {
    if (err instanceof HttpErrorResponse) {
      const message = (err.error as { message?: string } | null)?.message;
      if (typeof message === 'string' && message.trim()) return message;
    }
    return fallback;
  }
}
