import { CommonModule, DOCUMENT } from '@angular/common';
import { isTabletApp } from '../../platform/platform-urls';
import { OfflineDownloadsService } from '../../services/offline-downloads.service';
import { OFFLINE_MAX_DOWNLOADS, offlineSolveRoute } from '../../models/offline';
import { usesTabletLayout } from '../../platform/tablet-ui';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  Injector,
  Input,
  OnInit,
  signal,
  untracked,
  viewChild,
  ChangeDetectionStrategy
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { ActivatedRoute, NavigationExtras, ParamMap, Router, RouterLink } from '@angular/router';
import { Test, TestInstance, TestInstanceQuestion, WorksheetTeacherSharing } from '../../models/test-instance';
import { finalize, lastValueFrom } from 'rxjs';
import { TestService } from '../../services/test.service';
import { AnswerChoice, QuestionRegion } from '../../models/draws';
import { MatButtonModule } from '@angular/material/button';
import { MatSnackBar } from '@angular/material/snack-bar';
import { GradesService } from '../../services/grades.service';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatExpansionModule } from '@angular/material/expansion';
import { MatDialog } from '@angular/material/dialog';
import {
  SessionReviewDialogComponent,
  SessionReviewDialogData,
} from '../../shared/components/session-review/session-review-dialog.component';
import {
  SolutionRecordingDialogComponent,
  SolutionRecordingDialogData,
} from '../../shared/components/solution-recording/solution-recording-dialog.component';
import { FormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatDatepickerModule } from '@angular/material/datepicker';
import {
  AssignmentProgressSummary,
  AssignmentStudentStatus,
  TeacherAssignmentStudentSummary,
  TeacherWorksheetAssignment,
} from '../../models/assignment';
import { StudentService } from '../../services/student.service';
import { AuthService } from '../../services/auth.service';
import { Grade, StudentLookup } from '../../models/student';
import {
  WorksheetAssignmentDialogComponent,
  WorksheetAssignmentDialogData,
  WorksheetAssignmentDialogResult,
  StudentLookupStatus,
} from './components/assignment-dialog/worksheet-assignment-dialog.component';
import { IsStudentDirective, IsTeacherDirective } from '../../shared/directives/is-student.directive';
import {
  AssignmentPermissionDialogComponent,
  AssignmentPermissionDialogResult,
} from './components/assignment-permission-dialog/assignment-permission-dialog.component';
import {
  BankQuestionDialogComponent,
  BankQuestionDialogData,
} from './components/bank-question-dialog/bank-question-dialog.component';
import { ClassificationSelection } from '../../shared/components/classification-selector/classification-selector.component';
import { LinkBankQuestionsResult } from '../../models/question-bank';
import { QuestionCanvasViewComponent } from '../../shared/components/question-canvas-view/question-canvas-view.component';
import { QuestionNavigatorComponent } from '../../shared/components/question-navigator/question-navigator.component';
import { StudyLinkSuggestionsComponent } from '../../shared/components/study-link-suggestions/study-link-suggestions.component';
import { WorksheetAttempt, WorksheetDetail, WorksheetReminder } from '../../models/worksheet-detail';
import { Location } from '@angular/common';
import { TranslocoDirective, TranslocoPipe, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';
import { createStorageImageResolver } from '../../shared/utils/storage-image-refresh.util';
import { StorageImageRetryDirective } from '../../shared/directives/storage-image-retry.directive';
import { LocaleService } from '../../services/locale.service';
import { CommentThreadComponent } from '../../shared/components/comment-thread/comment-thread.component';
import { CommentReportListComponent } from '../../shared/components/comment-report-list/comment-report-list.component';
import { WorksheetCommentRef, toPositiveId } from '../../models/worksheet-comment.model';
import { WorksheetKind, activityRoute } from '../../models/activity';
import { ActivityTrackingTableComponent } from './components/activity-tracking-table/activity-tracking-table.component';
import { ActivityReportComponent } from './components/activity-report/activity-report.component';
import { ActivityItemListComponent } from './components/activity-item-list/activity-item-list.component';
import { ActivityLauncherService } from '../../services/activity-launcher.service';

interface AssignmentPanelState {
  loading: boolean;
  assignments: TeacherWorksheetAssignment[];
  summary: AssignmentProgressSummary | null;
  lastRefreshed: Date | null;
  error: string | null;
}

type WorksheetView = 'teacher' | 'admin' | 'completed' | 'start';

/** Sayfa çevirileri kendi scope'unda: `public/i18n/worksheet-detail/<lang>.json` (issue #183). */
const WORKSHEET_DETAIL_SCOPE = 'worksheet-detail';

import {
  VisibilityChange,
  VisibilitySectionComponent,
} from '../../shared/components/visibility-section/visibility-section.component';
@Component({
  selector: 'app-worksheet-detail',
  standalone: true,
  imports: [
    CommonModule,
    MatIconModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    MatExpansionModule,
    MatMenuModule,
    IsTeacherDirective,
    IsStudentDirective,
    QuestionCanvasViewComponent,
    QuestionNavigatorComponent,
    StudyLinkSuggestionsComponent,
    CommentThreadComponent,
    CommentReportListComponent,
    FormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatDatepickerModule,
    TranslocoDirective,
    TranslocoPipe,
    StorageImageRetryDirective,
    ActivityTrackingTableComponent,
    ActivityReportComponent,
    ActivityItemListComponent,
    RouterLink,
    VisibilitySectionComponent,
  ],
  providers: [provideTranslocoScope(WORKSHEET_DETAIL_SCOPE)],
  templateUrl: './worksheet-detail.component-dlms.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./worksheet-detail.component-dlms.scss'],
})
export class WorksheetDetailComponent implements OnInit {
  /** #1381: tablet app splits the student start view (summary + Start left, details right) at tablet widths. */
  readonly tabletSplit = usesTabletLayout();
  /** Issue #1378: "Download" for offline solving — tablet app only (needs the app's file storage). */
  readonly offlineEnabled = isTabletApp();
  private readonly location = inject(Location);
  private readonly offlineDownloads = inject(OfflineDownloadsService);
  private snackBar = inject(MatSnackBar);
  private dialog = inject(MatDialog);
  private authService = inject(AuthService);
  private studentService = inject(StudentService);
  private destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private injector = inject(Injector);
  private readonly transloco = inject(TranslocoService);
  private readonly localeService = inject(LocaleService);
  private readonly activityLauncher = inject(ActivityLauncherService);

  /** Issue #819: admin paylaşım kartı. İyimser günceller, hata olursa eski değere döner. */
  protected onSharingChange(change: VisibilityChange): void {
    const current = this.detail();
    if (!current || this.sharingSaving()) {
      return;
    }
    const previous = { teacherSharing: current.worksheet.teacherSharing, studentVisibility: current.worksheet.studentVisibility };
    const patch = (values: Partial<typeof previous>) => {
      const d = this.detail();
      if (d) {
        this.detail.set({ ...d, worksheet: { ...d.worksheet, ...values } });
      }
    };
    patch(change);
    this.sharingSaving.set(true);
    this.testService
      .updateVisibility(this.testId, change)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          this.sharingSaving.set(false);
          patch({
            teacherSharing: updated?.teacherSharing ?? change.teacherSharing,
            studentVisibility: updated?.studentVisibility ?? change.studentVisibility,
          });
          this.snackBar.open(this.tr('adminSharing.saved'), this.tr('snackbar.dismiss'), { duration: 2000 });
        },
        error: (err: HttpErrorResponse) => {
          this.sharingSaving.set(false);
          patch(previous);
          const message = typeof err?.error?.message === 'string' ? err.error.message : this.tr('adminSharing.failed');
          this.snackBar.open(message, this.tr('snackbar.dismiss'), { duration: 4000 });
        },
      });
  }

  /** Scope'lu anahtarı tam adıyla senkron çevirir; şablon yardımcıları `*transloco` bloğu içinde çalışır. */
  private tr(key: string, params?: Record<string, unknown>): string {
    return this.transloco.translate<string>(`${WORKSHEET_DETAIL_SCOPE}.${key}`, params) ?? '';
  }

  constructor() {
    this.warmTranslationScope();

    // Issue #105: soru yorumuna derin linkte (tamamlanan görünüm) soru gezgini ilgili soruya bir kez geçer.
    effect(() => {
      const navigator = this.questionNavigator();
      const index = this.linkedQuestionIndex();
      const link = this.commentLink();
      if (!navigator || index < 0 || !link || this.appliedCommentLinkId === link.commentId) {
        return;
      }
      untracked(() => {
        this.appliedCommentLinkId = link.commentId;
        navigator.selectQuestion(index);
      });
    });
  }

  /**
   * Şablon dışından (snackbar, dialog, hesaplanan etiket) çağrılan senkron `translate()`
   * çağrılarının çalışabilmesi için scope sözlüğünü render'dan bağımsız yükler.
   */
  private warmTranslationScope(): void {
    this.transloco
      .selectTranslate('snackbar.dismiss', {}, WORKSHEET_DETAIL_SCOPE)
      .pipe(takeUntilDestroyed())
      .subscribe();
  }

  /** Intl çağrılarında kullanılacak aktif dil kodu ('tr' | 'en-US'). */
  private get intlLocale(): string {
    return this.localeService.localeDefinition().angularLocale;
  }

  /** queryParam `reminder=edit` ile gelindiğinde detay yüklenince hatırlatıcı formunu aç + karta odaklan. */
  private pendingReminderEdit = false;
  /**
   * Issue #377: Testlerim'deki "Ata"/"Öğrencilere Ata" `?assign=student|grade` ile gelir; detay ve sınav
   * yüklenince mevcut atama diyaloğu bu kapsamla açılır (atama yetkisi yoksa açılmaz).
   */
  private pendingAssignScope: 'grade' | 'student' | null = null;
  /** Sınıf listesi diyaloğa açılışta değer olarak verilir; `?assign=` diyaloğu ancak liste gelince açılır. */
  private gradesLoaded = false;
  @Input() exam!: Test; // Test bilgisi ve sorular
  route = inject(ActivatedRoute);
  testService = inject(TestService);
  gradeService = inject(GradesService);
  router = inject(Router);
  results!: TestInstance;
  gradeName = signal<string>(''); // Sınıf adı
  private grades = signal<Grade[]>([]);
  private studentLookups = signal<StudentLookup[]>([]);
  private studentLookupStatus = signal<StudentLookupStatus>('loading');
  protected readonly isTeacher = this.authService.hasRole('Teacher');
  /** Admin (uygulama rolü ya da Keycloak realm rolü) backend'de sınıf atama kısıtından muaftır. */
  private readonly isAdmin = this.authService.hasRole('Admin') || this.authService.hasRealmRole('Admin');
  /**
   * Issue #305: yorum moderasyonu olası mı (öğretmen/admin) — thread'de "Moderasyon görünümü" anahtarı ve "Şikayetler"
   * bölümü. Gerçek yetki yorum bazında sunucunun `canModerate`'ı; şikayet listesi yalnız moderatörü olunanları döner.
   */
  protected readonly canModerateComments = this.isTeacher || this.isAdmin;
  /**
   * Issue #819: admin, öğretmen rolü olmadan da test/etkinliğin paylaşımını buradan değiştirir (içe aktarılan kayıtlar
   * Özel gelir; düzenleme sayfası `/exam/:id` yalnız öğretmene açık). Sunucu admine izin verir (`CanModify`).
   */
  protected readonly canManageSharing = this.isAdmin;
  protected readonly sharingSaving = signal(false);
  /** Issue #305: şikayet ucu Student/Teacher rolüne açık — yalnız admin olan şikayet etmez. */
  protected readonly canReportComments = this.isTeacher || !this.isAdmin;
  /** Issue #305: tüm thread'lerin moderatörü (admin ya da worksheet sahibi) — moderasyon anahtarı hemen görünür. */
  protected readonly commentsModeratorByDefault = computed(
    () => this.isAdmin || (this.isTeacher && this.detail()?.worksheet?.isOwner === true)
  );
  /**
   * Issue #305: "Şikayetler" kartındaki toplam (listenin ilk yanıtından; ayrı sayım isteği yok). Bilinene kadar ve 0
   * iken kart gizli — moderatörü olmadığı worksheet'te öğretmen boş kart görmez.
   */
  protected readonly commentReportCount = signal<number | null>(null);
  /**
   * Issue #222: okulsuz (bağımsız) öğretmen sınıf bazlı atama yapamaz. Profil önbelleğinden türetilir
   * (`schoolId`, yoksa `teacher.schoolId`); refresh ile okul sonradan gelirse kendiliğinden güncellenir.
   * Profil henüz yokken (null) bağımsız sayılmaz — butonlar titremesin; kesin kararı backend verir.
   */
  protected readonly isIndependentTutor = computed(() => {
    const user = this.authService.user();
    return this.isTeacher && !this.isAdmin && user !== null && AuthService.schoolIdOf(user) === null;
  });
  private teacherPanelInitialized = false;
  protected readonly assignmentPanelState = signal<AssignmentPanelState>({
    loading: false,
    assignments: [],
    summary: null,
    lastRefreshed: null,
    error: null,
  });

  // Worksheet detail (yeni tasarım verisi)
  protected readonly detail = signal<WorksheetDetail | null>(null);
  /**
   * issue #365 (S3): kapak/örnek soru görseli yüklenemezse (imzalı URL'nin süresi doldu) detay yeniden çekilir ve aynı
   * görselin taze imzalı URL'siyle bir kez yeniden denenir. Sayfa durumu (detail sinyali) değişmez.
   */
  protected readonly imageRefresh = createStorageImageResolver(
    () => this.testService.getWorksheetDetail(this.testId),
    { cacheKey: () => this.testId }
  );
  protected readonly detailLoading = signal(false);
  protected readonly detailError = signal<string | null>(null);
  protected readonly fromMistakesLoading = signal(false);
  protected readonly copyLoading = signal(false);

  /** Atama izni talebi (issue #13): bu öğretmenin bu sınav için bekleyen talebi var mı. */
  protected readonly accessRequestPending = signal(false);

  /** Salt-görüntüleme şeridinde "Atama izni iste" aksiyonu gösterilsin mi. */
  protected readonly canRequestAssignPermission = computed(
    () => this.isSharedReadOnlyForTeacher() && !this.canAssignWorksheet()
  );

  protected readonly completedResult = computed(() => this.detail()?.completedResult ?? null);

  /**
   * Bu worksheet için düzenleme yetkisi (backend `canEdit`; alan yoksa izin ver).
   * Öğretmen backend'de zaten başkasının worksheet'ine erişemiyor; bu guard admin
   * ve ileride public worksheet senaryosu için duruyor.
   */
  protected readonly canEditWorksheet = computed(() => this.detail()?.worksheet?.canEdit !== false);

  /**
   * Bu worksheet'e öğrenci/sınıf atama yetkisi (backend `canAssign`; alan yoksa izin ver).
   * Sahip/admin için her zaman true; sahibi olmayan öğretmen için worksheet
   * `TeacherSharing === PublicAssignable` ise backend bunu true döner (issue #12).
   */
  protected readonly canAssignWorksheet = computed(() => this.detail()?.worksheet?.canAssign !== false);

  /**
   * Paylaşılan (Public*) bir worksheet'i, sahibi olmayan bir öğretmen görüntülüyorsa true.
   * Bu durumda düzenleme/atama yönetimi gizlenir, salt-görüntüleme şeridi gösterilir (issue #11).
   */
  protected readonly isSharedReadOnlyForTeacher = computed(
    () =>
      this.isTeacher &&
      this.detail()?.worksheet?.isOwner === false &&
      this.detail()?.worksheet?.teacherSharing !== WorksheetTeacherSharing.Private
  );

  protected readonly sharedOwnerName = computed(() => this.detail()?.worksheet?.ownerName ?? null);

  /**
   * Issue #573: etkinlik sayfası — puan, yüzde, sıralama, süre gösterilmez; öğrenci her zaman "başla" görünümünde
   * (tamamlanmış etkinlikte skorlu sonuç görünümü yok), öğretmen "Çalışma takibi" tablosunu görür.
   */
  protected readonly isActivity = computed(() => this.detail()?.worksheet?.kind === WorksheetKind.Activity);

  /** Öğretmen tablosu için `studentGradeLabel` (şablonda fonksiyon girdisi). */
  protected readonly gradeLabelFn = (student: TeacherAssignmentStudentSummary) => this.studentGradeLabel(student);

  /** Tüm atamaların öğrencileri (tablo aynı öğrenciyi tek satırda birleştirir). */
  protected readonly activityTrackingStudents = computed<TeacherAssignmentStudentSummary[]>(() =>
    this.assignmentPanelState().assignments.flatMap((assignment) => assignment.students ?? [])
  );

  /**
   * Issue #1090: planı olmadığı (deneme bittiği) için işi açamayan öğrencilerin adları; aynı öğrenci birden çok atamada tek sayılır.
   * Sınıf kısmen kilitli olabilir, öğretmen kime hatırlatacağını bilir.
   */
  protected readonly planLockedStudents = computed<string[]>(() => {
    const names = new Map<number, string>();
    for (const student of this.activityTrackingStudents()) {
      if (student.planLocked) names.set(student.studentId, student.studentName || student.studentNumber);
    }
    return [...names.values()];
  });

  protected readonly view = computed<WorksheetView>(() => {
    if (this.isTeacher) {
      return 'teacher';
    }
    // Issue #819: öğretmen rolü olmayan admin öğrenci akışını (Başla) kullanamaz; yalnız özet ve paylaşım kartı.
    if (this.isAdmin) {
      return 'admin';
    }
    if (this.isActivity()) {
      return 'start';
    }
    return this.completedResult() ? 'completed' : 'start';
  });

  // Yorum / soru thread'leri (issue #105)
  /** Bildirim derin linki: `?commentId=&questionId=&rootCommentId=` (kimlikler doğrulanır). */
  protected readonly commentLink = signal<WorksheetCommentRef | null>(null);
  private appliedCommentLinkId: number | null = null;
  private readonly questionNavigator = viewChild(QuestionNavigatorComponent);
  private readonly activityItemList = viewChild(ActivityItemListComponent);

  /** Worksheet seviyesi yoruma derin link (questionId yok). */
  protected readonly worksheetCommentLink = computed(() => {
    const link = this.commentLink();
    return link && link.questionId === null ? link : null;
  });

  /** Derin linkteki sorunun soru incelemesindeki sırası; inceleme yoksa / soru bulunamazsa -1. */
  protected readonly linkedQuestionIndex = computed(() => {
    const questionId = this.commentLink()?.questionId ?? null;
    return questionId === null ? -1 : this.regions().findIndex((region) => region.id === questionId);
  });

  /**
   * Derin linkteki soru thread'i ayrı kartta gösterilir mi: soru incelemesi yalnız tamamlanan (öğrenci) görünümde
   * var; öğretmen ve "başla" görünümünde ya da soru incelemede bulunamazsa ayrı kart çizilir.
   */
  protected readonly showLinkedQuestionCard = computed(() => {
    if (this.commentLink()?.questionId == null) {
      return false;
    }
    if (this.view() !== 'completed') {
      return true;
    }
    return this.regions().length > 0 && this.linkedQuestionIndex() < 0;
  });

  /** Soru incelemesindeki thread için vurgulanacak yorum (derin link o soruya aitse). */
  protected questionCommentLink(questionId: number): WorksheetCommentRef | null {
    const link = this.commentLink();
    return link && link.questionId === questionId ? link : null;
  }

  /**
   * Issue #309: derin linkli soru kartının thread'inden gelen soru sırası (`questionOrderChange`) — hangi soruya ait
   * olduğuyla birlikte saklanır; URL'den okunmaz.
   */
  private readonly linkedQuestionOrderState = signal<{ questionId: number; order: number | null } | null>(null);

  /**
   * Kart başlığındaki soru sırası. Derin link başka bir soruya geçince (code review D4) eski sıra gösterilmez —
   * yeni sorunun thread yanıtı gelene kadar genel başlık.
   */
  protected readonly linkedQuestionOrder = computed(() => {
    const state = this.linkedQuestionOrderState();
    const questionId = this.commentLink()?.questionId ?? null;
    return state && questionId !== null && state.questionId === questionId ? state.order : null;
  });

  protected onLinkedQuestionOrder(questionId: number | null, order: number | null): void {
    this.linkedQuestionOrderState.set(questionId === null ? null : { questionId, order });
  }

  /**
   * Öğretmen görünümü: worksheet ayarında öğrenci yorumları kapalı mı. Issue #309'dan sonra yalnız sunucu
   * `studentCommentsSummary` döndürmezse (eski sunucu) kullanılan yedek şerit.
   */
  protected readonly commentsDisabledForStudents = computed(
    () => this.isTeacher && this.detail()?.worksheet?.commentsEnabled === false
  );

  // Planla & Hatırlat
  protected readonly reminder = signal<WorksheetReminder | null>(null);
  protected readonly reminderSaving = signal(false);
  protected readonly reminderEditing = signal(false);
  protected reminderDate: Date | null = null;
  protected reminderTime = '09:00';
  protected remindBeforeMinutes = 60;
  protected readonly minReminderDate = new Date();
  protected readonly remindBeforeOptions = [15, 30, 60, 120];

  protected readonly hasActiveReminder = computed(() => {
    const current = this.reminder();
    return !!current && current.status !== 'Cancelled';
  });

  protected readonly showReminderForm = computed(() => !this.hasActiveReminder() || this.reminderEditing());

  /** Denemelerin skorlarından türetilen sparkline path (viewBox 0 0 100 32). */
  protected readonly sparkline = computed(() => this.sparklinePath(this.detail()?.attempts ?? []));

  /**
   * #842: sonuca göre kısa cümle — boş varsa denemeye davet, yalnız yanlış varsa incelemeye, hepsi doğruysa övgü.
   */
  protected resultNoteKey(): string {
    const result = this.completedResult();
    if (!result) return 'completed.note.allCorrect';
    if (result.emptyCount > 0) return 'completed.note.empty';
    return result.wrongCount > 0 ? 'completed.note.wrong' : 'completed.note.allCorrect';
  }

  /** #842: yüzde payı (0'a bölme yok). */
  protected share(count: number, total: number): number {
    return total > 0 ? (count / total) * 100 : 0;
  }

  /**
   * #842: "Sıradaki adım"daki zayıf konu — yanlışı olan, başarısı en düşük konu. Pratik ekranı konuyu ders olmadan
   * almaz; test tek derse bağlı değilse (subjectId yok) satır gösterilmez.
   */
  protected readonly weakTopicLink = computed(() => {
    const subjectId = this.detail()?.worksheet.subjectId;
    const weakest = (this.completedResult()?.topicSuccess ?? [])
      .filter((t) => t.topicId != null && t.wrongCount > 0)
      .sort((a, b) => a.successPercent - b.successPercent)[0];
    if (!subjectId || !weakest) return null;
    return { name: weakest.name, query: { subjectId, topicId: weakest.topicId } };
  });

  /** Issue #1448: emin olunan yanlışlar ve "emin değilim" denenlerin doğruları; güven seçilmemişse null. */
  protected readonly confidenceInsight = signal<ConfidenceInsight | null>(null);

  /** Issue #1448: soru dökümünü verilen soruda açar ve oraya kaydırır. */
  protected reviewQuestion(index: number): void {
    this.questionSelected(index);
    const card = this.document.getElementById('result-review');
    card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    card?.focus({ preventScroll: true });
  }

  /** #842: soru dökümünü ilk yanlış soruda açar ve oraya kaydırır (yanlış yoksa ilk soruda). */
  protected reviewMistakes(): void {
    const firstWrong = this.questions.findIndex((q) => q.status === 'incorrect');
    this.currentIndex.set(firstWrong >= 0 ? firstWrong : 0);
    const card = this.document.getElementById('result-review');
    card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    card?.focus({ preventScroll: true });
  }

  public regions = signal<QuestionRegion[]>([]); // Soru bölgeleri
  public selectedChoices = signal<Map<number, AnswerChoice>>(new Map());
  public correctChoices = signal<Map<number, AnswerChoice>>(new Map());
  testId!: number;
  questions: { status: 'correct' | 'incorrect' | 'unknown' }[] = [];
  public currentIndex = signal(0);

  StartTest(id: number | null) {
    // Issue #1378: a downloaded test is solved from the device (the server refuses online answers to it).
    const download = this.offlineEnabled && id ? this.offlineDownloads.find(id) : undefined;
    if (download) {
      void this.router.navigate(offlineSolveRoute(download));
      return;
    }
    if (id) {
      this.testService
        .startTest(id)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe((response) => {
        if (response.success) {
          if (this.isActivity()) {
            // Issue #573: etkinlik kendi oynatıcısında açılır (kontrol/çözüm, puansız).
            this.router.navigate(activityRoute(response.instanceId), { state: { worksheetId: id } });
            return;
          }
          // Issue #383: çözüm ekranı bitince sonuç sayfasına (/test/{worksheetId}) döner.
          this.router.navigate(['/testsolve', response.instanceId], { state: { worksheetId: id } });
          return;
        }
        this.snackBar.open(response.message, this.tr('snackbar.dismiss'), { duration: 3000 });
        if (response.instanceId) {
          // Issue #367/#383: test zaten bitmiş (alreadyCompleted) — sayfayı yenile ki sonuç görünümü dolsun.
          this.reloadWorksheet();
        }
      });
    }
  }

  /** Back button: the previous in-app page (keeps the list's tab and filters); opened directly → the test list. */
  protected goBack(): void {
    if (this.router.lastSuccessfulNavigation()?.previousNavigation) {
      this.location.back();
    } else {
      void this.router.navigate(['/tests']);
    }
  }

  /** Issue #1378: this worksheet is stored on the device. */
  protected isDownloaded(id: number | null | undefined): boolean {
    return id != null && this.offlineDownloads.items().some((item) => item.worksheetId === id);
  }

  protected isDownloading(id: number | null | undefined): boolean {
    return id != null && this.offlineDownloads.downloading().has(id);
  }

  /** Download progress in whole percent (0–100) while downloading, else null. */
  protected downloadPercent(id: number | null | undefined): number | null {
    const progress = id == null ? undefined : this.offlineDownloads.downloading().get(id);
    return progress === undefined ? null : Math.round(progress * 100);
  }

  /** Issue #1378: starts the session for offline use and stores it (plan errors: the entitlement interceptor's dialog). */
  protected async downloadForOffline(id: number | null | undefined): Promise<void> {
    if (id == null) return;
    const result = await this.offlineDownloads.download(id);
    if (result.ok) {
      this.snackBar.open(this.transloco.translate('downloads.button.done'), this.transloco.translate('downloads.dismiss'), { duration: 4000 });
      this.reloadWorksheet();
      return;
    }
    if (result.reason === 'plan') return;
    const key = result.reason === 'unsynced' ? 'failed' : result.reason;
    this.snackBar.open(
      this.transloco.translate(`downloads.button.${key}`, { max: OFFLINE_MAX_DOWNLOADS }),
      this.transloco.translate('downloads.dismiss'),
      { duration: 4000 },
    );
  }

  /** Detayı (completedResult) ve instance durumunu taşıyan worksheet'i yeniden yükler. */
  protected reloadWorksheet(): void {
    this.loadDetail();
    this.testService
      .get(this.testId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (exam) => {
          if (exam) {
            this.exam = exam;
          }
        },
        // Erişim/404 durumunu loadDetail() hata yolu ele alır.
        error: () => undefined,
      });
  }

  get instanceStatus(): number | undefined {
    return this.exam?.instance?.status;
  }

  get instanceCompleted(): boolean {
    return this.exam?.instance?.status === 1;
  }

  get instanceStarted(): boolean {
    return this.exam?.instance?.status === 0;
  }

  /** Issue #609: tamamlanmış etkinlik yeniden çözülüyor (oturum Started + `firstCompletedAt` dolu); testte hep false. */
  get instanceRetaking(): boolean {
    return this.isActivity() && this.instanceStarted && !!this.exam?.instance?.firstCompletedAt;
  }

  /** Issue #609: yeniden çözme onayı açık / istek uçuşta — düğmeler pasif. */
  protected readonly retakeBusy = computed(() => this.activityLauncher.retaking() !== null);

  /**
   * Issue #609: tamamlanmış etkinliği "Yeniden çöz" — onay, aynı oturumun sıfırlanması ve oynatıcı. Yalnız etkinlikte; testin
   * davranışı değişmez.
   */
  protected retakeActivity(): void {
    if (!this.isActivity() || !this.instanceCompleted) return;
    this.activityLauncher.retake(this.exam.instance?.id, this.exam.id);
  }

  editWorksheet(id: number | null) {
    if (id) {
      this.router.navigate(['/exam', id]);
    }
  }

  /** Issue #701: testi görebilen her öğretmen yazdırabilir. */
  printWorksheet(id: number | null) {
    if (id) {
      this.router.navigate(['/exam', id, 'print']);
    }
  }

  navigateToQuestionCanvas() {
    const navigationExtras: NavigationExtras = {
      state: {
        subjectId: null,
        topicId: null,
        subtopicId: null,
        // #873: canvas başlığı bu alanı gösterir; alt başlık boşsa test adı (yoksa "Test seç" kalıyordu, #610 ile aynı).
        testId: this.exam.subtitle || this.exam.name,
        bookId: this.exam.bookId,
        bookTestId: this.exam.bookTestId,
        testValue: this.exam.id,
      },
    };

    void this.router.navigate(['/questioncanvas'], navigationExtras);
  }

  /** Issue #590: görselsiz etkinlik maddesi editörü (yeni madde; mevcut görselsiz maddeler editörün listesinden açılır). */
  protected openActivityEditor(): void {
    const ws = this.detail()?.worksheet;
    if (!ws?.id) return;
    this.router.navigate(['/activity-editor'], {
      queryParams: { testId: ws.id, ...(ws.gradeId ? { gradeId: ws.gradeId } : {}) },
    });
  }

  protected createFromMistakes(): void {
    const instanceId = this.completedResult()?.instanceId;
    if (!instanceId || this.fromMistakesLoading()) {
      return;
    }

    this.fromMistakesLoading.set(true);
    this.testService
      .createWorksheetFromMistakes(instanceId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.fromMistakesLoading.set(false);
          if (result?.worksheetId) {
            this.router.navigate(['/test', result.worksheetId]);
          }
        },
        error: (error) => {
          this.fromMistakesLoading.set(false);
          const message = error?.error?.message ?? this.tr('snackbar.createFailed');
          this.snackBar.open(message, this.tr('snackbar.dismiss'), { duration: 3000 });
        },
      });
  }

  /** Başkasının public sınavını kendi hesabına kopyalar ve düzenleme ekranına gider (issue #16). */
  protected copyWorksheet(): void {
    const worksheetId = this.detail()?.worksheet?.id;
    if (!worksheetId || this.copyLoading()) {
      return;
    }

    this.copyLoading.set(true);
    this.testService
      .copyWorksheet(worksheetId)
      .pipe(
        finalize(() => this.copyLoading.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (result) => {
          if (result?.worksheetId) {
            this.snackBar.open(this.tr('snackbar.copySuccess'), this.tr('snackbar.dismiss'), { duration: 3000 });
            this.router.navigate(['/exam', result.worksheetId]);
          } else {
            this.snackBar.open(this.tr('snackbar.copyFailed'), this.tr('snackbar.dismiss'), { duration: 3000 });
          }
        },
        error: (error) => {
          this.snackBar.open(error?.error?.message ?? this.tr('snackbar.copyFailed'), this.tr('snackbar.dismiss'), {
            duration: 3000,
          });
        },
      });
  }

  /** issue #472: bankadan hazır soru seçip teste bağlar; eklenen varsa detay yeniden yüklenir. */
  protected openBankQuestionDialog(): void {
    const testId = this.detail()?.worksheet?.id ?? this.testId;
    if (!testId) {
      return;
    }

    this.dialog
      .open<BankQuestionDialogComponent, BankQuestionDialogData, LinkBankQuestionsResult | undefined>(
        BankQuestionDialogComponent,
        { data: { testId, initialClassification: this.bankInitialClassification() }, width: '1100px', maxWidth: '95vw', autoFocus: false }
      )
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        if (!result) {
          return;
        }
        const added = result.addedQuestionIds.length;
        const message = added > 0 ? this.tr('snackbar.bankAdded', { count: added }) : this.tr('snackbar.bankAlreadyInTest');
        this.snackBar.open(message, this.tr('snackbar.dismiss'), { duration: 3000 });
        if (added > 0) {
          this.reloadWorksheet();
          this.activityItemList()?.load();
        }
      });
  }

  /** Havuz diyaloğu testin kendi sınıflandırmasıyla filtreli açılsın; hiçbiri yoksa filtresiz. */
  private bankInitialClassification(): ClassificationSelection | undefined {
    const ws = this.detail()?.worksheet;
    if (!ws?.gradeId && !ws?.subjectId && !ws?.topicId && !ws?.subTopicId) {
      return undefined;
    }
    return {
      gradeId: ws.gradeId ?? null,
      subjectId: ws.subjectId ?? null,
      topicId: ws.topicId ?? null,
      subtopicIds: ws.subTopicId ? [ws.subTopicId] : [],
    };
  }

  /** "Atama izni iste" dialogunu açar (issue #13). 409 → "Talebiniz bekleniyor" durumuna geçer. */
  protected openAssignPermissionDialog(): void {
    const worksheet = this.detail()?.worksheet;
    if (!worksheet?.id || this.accessRequestPending()) {
      return;
    }

    const dialogRef = this.dialog.open(AssignmentPermissionDialogComponent, {
      width: '420px',
      data: {
        worksheetId: worksheet.id,
        worksheetName: worksheet.name,
        ownerName: this.sharedOwnerName(),
      },
    });

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result: AssignmentPermissionDialogResult | undefined) => {
        if (!result) {
          return;
        }
        this.accessRequestPending.set(true);
        if (result.submitted) {
          this.snackBar.open(this.tr('snackbar.permissionRequested'), this.tr('snackbar.dismiss'), { duration: 3000 });
        }
      });
  }

  protected openSimilarWorksheet(id: number): void {
    this.router.navigate(['/test', id]);
  }

  /** İki alandan (tarih + saat) birleşik yerel Date üretir. */
  private buildScheduledDate(): Date | null {
    if (!this.reminderDate) {
      return null;
    }
    const [hours, minutes] = (this.reminderTime || '00:00').split(':').map((v) => Number(v));
    const combined = new Date(this.reminderDate);
    combined.setHours(hours || 0, minutes || 0, 0, 0);
    return combined;
  }

  protected startEditReminder(): void {
    const current = this.reminder();
    if (current) {
      const scheduled = new Date(current.scheduledFor);
      this.reminderDate = scheduled;
      this.reminderTime = `${String(scheduled.getHours()).padStart(2, '0')}:${String(
        scheduled.getMinutes()
      ).padStart(2, '0')}`;
      this.remindBeforeMinutes = current.remindBeforeMinutes;
    }
    this.reminderEditing.set(true);
  }

  protected cancelEditReminder(): void {
    this.reminderEditing.set(false);
  }

  protected saveReminder(): void {
    if (this.reminderSaving()) {
      return;
    }
    const worksheetId = this.testId;
    const scheduled = this.buildScheduledDate();
    if (!worksheetId || !scheduled) {
      this.snackBar.open(this.tr('snackbar.pickDateTime'), this.tr('snackbar.dismiss'), { duration: 3000 });
      return;
    }
    if (scheduled.getTime() <= Date.now()) {
      this.snackBar.open(this.tr('snackbar.pastDate'), this.tr('snackbar.dismiss'), { duration: 3000 });
      return;
    }

    this.reminderSaving.set(true);
    this.testService
      .putWorksheetReminder(worksheetId, {
        scheduledFor: scheduled.toISOString(),
        remindBeforeMinutes: this.remindBeforeMinutes,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (reminder) => {
          this.reminderSaving.set(false);
          this.reminder.set(reminder);
          this.reminderEditing.set(false);
          this.snackBar.open(this.tr('snackbar.reminderSaved'), this.tr('snackbar.dismiss'), { duration: 3000 });
        },
        error: (error) => {
          this.reminderSaving.set(false);
          this.snackBar.open(
            error?.error?.message ?? this.tr('snackbar.reminderSaveFailed'),
            this.tr('snackbar.dismiss'),
            { duration: 3000 }
          );
          if (error?.status === 409) {
            this.loadDetail();
          }
        },
      });
  }

  protected removeReminder(): void {
    if (this.reminderSaving() || !this.testId) {
      return;
    }
    this.reminderSaving.set(true);
    this.testService
      .deleteWorksheetReminder(this.testId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.reminderSaving.set(false);
          this.reminder.set(null);
          this.reminderEditing.set(false);
          this.snackBar.open(this.tr('snackbar.reminderCancelled'), this.tr('snackbar.dismiss'), { duration: 3000 });
        },
        error: (error) => {
          this.reminderSaving.set(false);
          this.snackBar.open(
            error?.error?.message ?? this.tr('snackbar.reminderCancelFailed'),
            this.tr('snackbar.dismiss'),
            { duration: 3000 }
          );
        },
      });
  }

  protected reminderWhenLabel(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
      return '—';
    }
    return date.toLocaleString(this.intlLocale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  protected remindBeforeLabel(minutes: number): string {
    if (minutes % 60 === 0) {
      return this.tr('reminder.beforeHours', { hours: minutes / 60 });
    }
    return this.tr('reminder.beforeMinutes', { minutes });
  }

  protected refreshAssignments(): void {
    this.loadAssignments();
  }

  formatDuration(totalSeconds: number): string {
    if (!totalSeconds || totalSeconds <= 0) {
      return this.tr('duration.zero');
    }

    const totalMinutes = Math.floor(totalSeconds / 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    if (hours > 0 && minutes > 0) {
      return this.tr('duration.hoursMinutes', { hours, minutes });
    }

    if (hours > 0) {
      return this.tr('duration.hours', { hours });
    }

    return this.tr('duration.minutes', { minutes: totalMinutes });
  }

  protected formatMinutes(totalSeconds: number): string {
    const minutes = Math.round((totalSeconds ?? 0) / 60);
    return this.tr('duration.shortMinutes', { minutes });
  }

  protected formatDurationDetailed(totalSeconds: number): string {
    const safe = Math.max(0, Math.round(totalSeconds ?? 0));
    const minutes = Math.floor(safe / 60);
    const seconds = safe % 60;
    if (minutes > 0 && seconds > 0) {
      return this.tr('duration.shortMinutesSeconds', { minutes, seconds });
    }
    if (minutes > 0) {
      return this.tr('duration.shortMinutes', { minutes });
    }
    return this.tr('duration.shortSeconds', { seconds });
  }

  protected formatShortDate(value: string | null): string {
    if (!value) {
      return '—';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return '—';
    }
    return date.toLocaleDateString(this.intlLocale, { day: 'numeric', month: 'long' });
  }

  protected percentLabel(value: number | null | undefined): string {
    return value === null || value === undefined ? '—' : this.tr('format.percent', { value });
  }

  /** Denemelerin skorlarından bir sparkline path (viewBox 0 0 100 32). */
  protected sparklinePath(attempts: WorksheetAttempt[]): string {
    if (!attempts?.length) {
      return '';
    }
    const scores = [...attempts]
      .sort((a, b) => new Date(a.completedDate ?? 0).getTime() - new Date(b.completedDate ?? 0).getTime())
      .map((a) => a.scorePercent);
    if (scores.length === 1) {
      return 'M0 16 L100 16';
    }
    const step = 100 / (scores.length - 1);
    return scores
      .map((score, index) => {
        const x = index * step;
        const y = 30 - (Math.min(100, Math.max(0, score)) / 100) * 28;
        return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  }

  protected openAssignmentDialog(scope: 'grade' | 'student'): void {
    if (!this.isTeacher || !this.exam?.id) {
      return;
    }

    const dialogRef = this.dialog.open(WorksheetAssignmentDialogComponent, {
      width: '600px',
      maxWidth: '95vw',
      data: {
        worksheetId: this.exam.id,
        scope,
        grades: this.grades(),
        students: this.studentLookups.asReadonly(),
        studentsStatus: this.studentLookupStatus.asReadonly(),
        isIndependentTutor: this.isIndependentTutor(),
        worksheetCommentsEnabled: this.detail()?.worksheet?.commentsEnabled !== false,
        worksheetName: this.exam.subtitle || this.exam.name,
        defaultGradeId: this.exam.gradeId,
      } satisfies WorksheetAssignmentDialogData,
    });

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result: WorksheetAssignmentDialogResult | undefined) => {
      if (!result) {
        return;
      }

      this.assignmentPanelState.update((state) => ({
        ...state,
        loading: true,
        error: null,
      }));

      this.testService
        .assignWorksheet(result.request)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
        next: (response) => {
          const success = response?.success ?? false;
          const message =
            response?.message ?? this.tr(success ? 'snackbar.assignmentCreated' : 'snackbar.assignmentFailed');
          this.snackBar.open(message, this.tr('snackbar.dismiss'), { duration: 3000 });
          if (success) {
            this.loadAssignments();
          } else {
            this.assignmentPanelState.update((state) => ({
              ...state,
              loading: false,
            }));
          }
        },
        error: (error) => {
          const message = error?.error?.message ?? this.tr('snackbar.assignmentError');
          this.snackBar.open(message, this.tr('snackbar.close'), { duration: 4000 });
          this.assignmentPanelState.update((state) => ({
            ...state,
            loading: false,
            error: message,
          }));
        },
      });
    });
  }

  protected statusLabel(status: AssignmentStudentStatus): string {
    switch (status) {
      case 'Completed':
        return this.tr('status.completed');
      case 'InProgress':
        return this.tr('status.inProgress');
      case 'Scheduled':
        return this.tr('status.scheduled');
      case 'Expired':
        return this.tr('status.expired');
      default:
        return this.tr('status.notStarted');
    }
  }

  protected statusClass(status: AssignmentStudentStatus): string {
    switch (status) {
      case 'Completed':
        return 'st done';
      case 'InProgress':
        return 'st prog';
      case 'Scheduled':
        return 'st wait';
      case 'Expired':
        return 'st late';
      default:
        return 'st wait';
    }
  }

  protected pendingCount(assignment: TeacherWorksheetAssignment): number {
    return assignment.notStartedCount + assignment.scheduledCount;
  }

  protected summaryPendingCount(summary: AssignmentProgressSummary | null): number {
    if (!summary) {
      return 0;
    }

    return summary.notStartedCount + summary.scheduledCount;
  }

  protected assignmentPanel(): 'idle' | 'loading' | 'error' | 'empty' | 'loaded' {
    const state = this.assignmentPanelState();

    if (state.loading) {
      return 'loading';
    }

    if (state.error) {
      return 'error';
    }

    if (!state.assignments.length) {
      return 'empty';
    }

    return 'loaded';
  }

  protected teacherAssignments(): TeacherWorksheetAssignment[] {
    return this.assignmentPanelState().assignments;
  }

  protected teacherSummary(): AssignmentProgressSummary | null {
    return this.assignmentPanelState().summary;
  }

  protected lastRefreshed(): Date | null {
    return this.assignmentPanelState().lastRefreshed;
  }

  protected teacherError(): string | null {
    return this.assignmentPanelState().error;
  }

  protected gradeNameById(gradeId?: number | null): string {
    if (!gradeId) {
      return '';
    }

    const grade = this.grades().find((g) => g.id === gradeId);
    return grade?.name ?? '';
  }

  protected studentGradeLabel(student: TeacherAssignmentStudentSummary): string {
    if (student.gradeName) {
      return student.gradeName;
    }

    return this.gradeNameById(student.gradeId);
  }

  /** Issue #1310: öğrencinin bitmiş testini soru soru, karalamalarıyla açar. */
  protected openSessionReview(student: TeacherAssignmentStudentSummary): void {
    const worksheetId = this.detail()?.worksheet.id;
    if (!student.instanceId || !worksheetId) return;
    this.dialog.open<SessionReviewDialogComponent, SessionReviewDialogData>(SessionReviewDialogComponent, {
      data: { worksheetId, testInstanceId: student.instanceId, studentName: student.studentName || student.studentNumber },
      width: '1100px',
      maxWidth: '96vw',
      autoFocus: false,
    });
  }

  protected lastActivityLabel(lastActivity?: string | null): string {
    if (!lastActivity) {
      return '—';
    }

    const date = new Date(lastActivity);
    if (Number.isNaN(date.getTime())) {
      return '—';
    }

    return date.toLocaleString(this.intlLocale, {
      dateStyle: 'short',
      timeStyle: 'short',
    });
  }

  private initializeTeacherPanel(): void {
    if (!this.isTeacher || this.teacherPanelInitialized) {
      return;
    }

    this.teacherPanelInitialized = true;
    this.loadStudentLookup();
    this.loadAssignments();
  }

  private loadAssignments(): void {
    if (!this.isTeacher || !this.testId) {
      return;
    }

    this.assignmentPanelState.update((state) => ({
      ...state,
      loading: true,
      error: null,
    }));

    this.testService
      .getWorksheetAssignmentsForTeacher(this.testId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
      next: (overview) => {
        const retrievedAt = overview?.retrievedAt ? new Date(overview.retrievedAt) : new Date();
        this.assignmentPanelState.set({
          loading: false,
          assignments: overview?.assignments ?? [],
          summary: overview?.summary ?? null,
          lastRefreshed: retrievedAt,
          error: null,
        });
      },
      error: (error) => {
        if (error?.status === 403) {
          this.assignmentPanelState.set({
            loading: false,
            assignments: [],
            summary: null,
            lastRefreshed: null,
            error: null,
          });
          return;
        }

        const message = error?.error?.message ?? 'Atama bilgileri getirilemedi.';
        this.assignmentPanelState.set({
          loading: false,
          assignments: [],
          summary: null,
          lastRefreshed: null,
          error: message,
        });
      },
    });
  }

  private loadStudentLookup(): void {
    if (!this.isTeacher) {
      return;
    }

    this.studentLookupStatus.set('loading');
    this.studentService
      .getLookup()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (students) => {
          this.studentLookups.set(students ?? []);
          this.studentLookupStatus.set('loaded');
        },
        error: () => {
          this.studentLookups.set([]);
          this.studentLookupStatus.set('error');
        },
      });
  }

  private loadDetail(): void {
    if (!this.testId) {
      return;
    }

    this.detailLoading.set(true);
    this.detailError.set(null);
    this.testService
      .getWorksheetDetail(this.testId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => {
          this.detail.set(detail ?? null);
          this.detailLoading.set(false);
          const planned = detail?.plannedReminder ?? null;
          this.reminder.set(planned && planned.status !== 'Cancelled' ? planned : null);
          this.reminderEditing.set(false);
          if (this.pendingReminderEdit && !this.isTeacher && detail) {
            this.pendingReminderEdit = false;
            this.startEditReminder();
            this.focusReminderCard();
            this.clearReminderQueryParam();
          }
          this.openPendingAssignmentDialog();
          const completedInstanceId = detail?.completedResult?.instanceId;
          if (!this.isTeacher && completedInstanceId) {
            this.loadResultsForInstance(completedInstanceId);
          }
        },
        error: (error) => {
          this.detailLoading.set(false);
          if (error?.status === 404) {
            this.snackBar.open(this.tr('snackbar.noAccess'), this.tr('snackbar.dismiss'), { duration: 4000 });
            this.router.navigate(['/tests']);
            return;
          }
          this.detailError.set(error?.error?.message ?? this.tr('snackbar.detailFailed'));
        },
      });
  }

  /** "Tamamlandı" görünümündeki soru dökümünü completedResult.instanceId üzerinden yükler. */
  private loadResultsForInstance(instanceId: number): void {
    this.testService
      .getCanvasTestResults(instanceId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((response: TestInstance) => {
        if (!response) {
          return;
        }
        this.results = response;
        this.regions.set(this.testService.convertTestInstanceToRegions(this.results));

        const selected = new Map<number, AnswerChoice>();
        const correct = new Map<number, AnswerChoice>();
        this.results.testInstanceQuestions.forEach((q: TestInstanceQuestion) => {
          const region = this.regions().find((a) => a.id == q.question.id);
          if (q.selectedAnswerId) {
            const choice = region?.answers.find((a) => a.id === q.selectedAnswerId);
            if (choice) {
              selected.set(q.question.id, choice);
            }
          }
          const correctChoice = region?.answers.find((a) => a.id === q.question.correctAnswerId);
          if (correctChoice) {
            correct.set(q.question.id, correctChoice);
          }
        });
        this.selectedChoices.set(selected);
        this.correctChoices.set(correct);

        this.questions = this.results.testInstanceQuestions.map((tiq) => {
          if (tiq.selectedAnswerId === null) {
            return { status: 'unknown' };
          }
          return tiq.selectedAnswerId === tiq.question.correctAnswerId
            ? { status: 'correct' }
            : { status: 'incorrect' };
        });
        this.confidenceInsight.set(confidenceInsightOf(this.results.testInstanceQuestions, this.questions));
      });
  }

  /**
   * Issue #377: `?assign=` bekliyorsa ve hem detay (yetki: `canAssign`) hem sınav (`exam.id`) hazırsa atama
   * diyaloğunu açar; parametre URL'den düşer ki yenileme/geri dönüşte diyalog tekrar açılmasın.
   */
  private openPendingAssignmentDialog(): void {
    const scope = this.pendingAssignScope;
    // Komponent rotalar arasında yeniden kullanılınca önceki worksheet'in geç gelen detayı/sınavı ile açılmasın:
    // parametre her zaman URL'deki güncel testId'ye aittir.
    if (
      !scope ||
      !this.testId ||
      this.detail()?.worksheet?.id !== this.testId ||
      this.exam?.id !== this.testId ||
      !this.gradesLoaded
    ) {
      return;
    }
    this.pendingAssignScope = null;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { assign: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    if (!this.isTeacher) {
      return;
    }
    if (!this.canAssignWorksheet()) {
      this.snackBar.open(this.tr('snackbar.assignNotAllowed'), this.tr('snackbar.dismiss'), { duration: 4000 });
      return;
    }
    this.openAssignmentDialog(scope);
  }

  /** `?reminder=edit` işlendikten sonra URL'den düşür — detay yenilenince form tekrar açılmasın. */
  private clearReminderQueryParam(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { reminder: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** "Planla & Hatırlat" kartını görünür alana getirir ve odağı verir (queryParam reminder=edit). */
  private focusReminderCard(): void {
    afterNextRender(
      () => {
        const card = document.getElementById('planla-hatirlat');
        if (!card) {
          return;
        }
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }

  /** `?commentId=` (zorunlu), `questionId`, `rootCommentId` — URL güvenilmez; geçersiz kimlik yok sayılır. */
  private parseCommentLink(query: ParamMap): WorksheetCommentRef | null {
    const commentId = toPositiveId(query.get('commentId'));
    if (commentId === null) {
      return null;
    }
    return {
      worksheetId: this.testId ?? 0,
      commentId,
      questionId: toPositiveId(query.get('questionId')),
      rootCommentId: toPositiveId(query.get('rootCommentId')),
    };
  }

  protected reloadDetail(): void {
    this.loadDetail();
  }

  questionSelected(index: number) {
    this.currentIndex.set(index);
  }

  /** Issue #61: görüntülenen sorunun test-instance-question kimliği (regions ile aynı sırada). */
  protected currentTestInstanceQuestionId(): number | null {
    return this.results?.testInstanceQuestions?.[this.currentIndex()]?.id ?? null;
  }

  /** Issue #1226: görüntülenen sorunun öğretmen çözümü (kalem + ses) varsa oynatıcıyı açacak bilgi; yoksa null. */
  protected currentSolution(): { instanceQuestionId: number; number: number; imageUrl: string | null } | null {
    const row = this.results?.testInstanceQuestions?.[this.currentIndex()];
    return row?.question?.hasSolutionRecording
      ? { instanceQuestionId: row.id, number: this.currentIndex() + 1, imageUrl: row.question.imageUrl || null }
      : null;
  }

  protected watchSolution(): void {
    const solution = this.currentSolution();
    if (!solution) return;
    this.dialog.open<SolutionRecordingDialogComponent, SolutionRecordingDialogData>(SolutionRecordingDialogComponent, {
      data: {
        mode: 'watch',
        id: solution.instanceQuestionId,
        title: this.tr('completed.solutionTitle', { number: solution.number }),
        imageUrl: solution.imageUrl,
        hasRecording: true,
      },
      width: '960px',
      maxWidth: '96vw',
      autoFocus: 'dialog',
    });
  }

  /** Issue #61: çalışma önerileri yalnız yanlış cevaplanan soruda gösterilir (boş/doğru → hiçbir şey). */
  protected isCurrentQuestionWrong(): boolean {
    return this.questions[this.currentIndex()]?.status === 'incorrect';
  }

  protected trackByTopicId = (_: number, topic: { topicId: number | null }): number =>
    topic.topicId ?? -1;

  ngOnInit() {
    if (this.offlineEnabled) void this.offlineDownloads.load();
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((query) => {
      this.commentLink.set(this.parseCommentLink(query));
      const assign = query.get('assign');
      if (assign === 'student' || assign === 'grade') {
        this.pendingAssignScope = assign;
        this.openPendingAssignmentDialog();
      }
      if (query.get('reminder') === 'edit') {
        this.pendingReminderEdit = true;
        // Detay zaten yüklüyse (sayfa içi query değişimi) hemen uygula.
        if (this.detail() && !this.isTeacher) {
          this.pendingReminderEdit = false;
          this.startEditReminder();
          this.focusReminderCard();
          this.clearReminderQueryParam();
        }
      }
    });

    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(async (params) => {
      this.testId = Number(params.get('testId'));
      if (!this.testId) {
        return;
      }

      this.detail.set(null);
      this.gradesLoaded = false;
      this.regions.set([]);
      this.selectedChoices.set(new Map());
      this.correctChoices.set(new Map());
      this.questions = [];

      this.loadDetail();
      try {
        this.exam = await lastValueFrom(this.testService.get(this.testId));
      } catch {
        // 404 / erişim yok — loadDetail() error handler'ı yönlendirmeyi üstlenir.
        return;
      }
      if (this.exam) {
        this.gradeService
          .getGrades()
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: (grades) => {
              this.grades.set(grades);
              const grade = grades.find((g) => g.id === this.exam.gradeId);
              this.gradeName.set(grade ? grade.name : 'Bilinmiyor');
              this.gradesLoaded = true;
              this.openPendingAssignmentDialog();
            },
            // Sınıf listesi gelmezse `?assign=` sessizce beklemesin: diyalog boş sınıf listesiyle açılır
            // (öğrenci kapsamı sınıf listesine ihtiyaç duymaz).
            error: () => {
              this.grades.set([]);
              this.gradesLoaded = true;
              this.openPendingAssignmentDialog();
            },
          });

        if (this.isTeacher) {
          this.initializeTeacherPanel();
        }
      }
    });
  }
}

/** Issue #1448: sonuç ekranındaki güven özeti. */
export interface ConfidenceInsight {
  /** Emin olunup yanlış yapılan soruların sırası (0'dan). */
  confidentWrong: number[];
  unsureTotal: number;
  unsureRight: number;
}

/** Issue #1448: güven seçimi hiç yapılmamışsa null. */
export function confidenceInsightOf(
  rows: { isConfident?: boolean | null }[],
  statuses: { status: 'correct' | 'incorrect' | 'unknown' }[],
): ConfidenceInsight | null {
  if (!rows.some((r) => r.isConfident === true || r.isConfident === false)) return null;
  const confidentWrong: number[] = [];
  let unsureTotal = 0;
  let unsureRight = 0;
  rows.forEach((row, i) => {
    const status = statuses[i]?.status;
    if (row.isConfident === true && status === 'incorrect') confidentWrong.push(i);
    if (row.isConfident === false && status !== 'unknown') {
      unsureTotal++;
      if (status === 'correct') unsureRight++;
    }
  });
  return { confidentWrong, unsureTotal, unsureRight };
}
