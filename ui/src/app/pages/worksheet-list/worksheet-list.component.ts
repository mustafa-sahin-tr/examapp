import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  Subject as RxSubject,
  catchError,
  finalize,
  forkJoin,
  from,
  map,
  mergeMap,
  of,
  reduce,
  switchMap,
} from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTabsModule } from '@angular/material/tabs';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';

import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { PaginationComponent } from '../../shared/components/pagination/pagination.component';
import { AssignedWorksheet } from '../../models/assignment';
import { Paged, Test } from '../../models/test-instance';
import { Subject } from '../../models/subject';
import {
  DURATION_BUCKET_RANGES,
  DurationBucket,
  QUESTION_BUCKET_RANGES,
  QuestionBucket,
  WORKSHEET_SORT_OPTIONS,
  WorksheetListFilter,
  WorksheetListTab,
  WorksheetSortBy,
  WorksheetSortDir,
} from '../../models/worksheet-list-filter';
import { AuthService } from '../../services/auth.service';
import { LocaleService } from '../../services/locale.service';
import { GradesService } from '../../services/grades.service';
import { SubjectService } from '../../services/subject.service';
import { TestService } from '../../services/test.service';
import { TopicCoverService } from '../../services/topic-cover.service';
import { TranslocoDirective, TranslocoService, provideTranslocoScope } from '@jsverse/transloco';

import { WorksheetListViewCardComponent } from './worksheet-list-view-card.component';
import { ActivityListComponent } from './activity-list.component';
import { WorksheetKind } from '../../models/activity';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { StudentService } from '../../services/student.service';
import { StudentLookup } from '../../models/student';
import {
  StudentLookupStatus,
  WorksheetAssignmentDialogComponent,
  WorksheetAssignmentDialogData,
  WorksheetAssignmentDialogResult,
} from '../worksheet-detail/components/assignment-dialog/worksheet-assignment-dialog.component';

/** Issue #573: üst düzey sekme — Testler | Etkinlikler (`?type=activities`). */
export type WorksheetPageKind = 'tests' | 'activities';

export function pageKindFromQuery(value: unknown): WorksheetPageKind {
  return value === 'activities' ? 'activities' : 'tests';
}

/** Sayfa çevirileri kendi scope'unda: `public/i18n/worksheet-list/<lang>.json` (issue #183). */
const WORKSHEET_LIST_SCOPE = 'worksheet-list';

interface GradeOption {
  id: number;
  name: string;
}

@Component({
  selector: 'app-worksheet-list',
  templateUrl: './worksheet-list.component.html',
  styleUrls: ['./worksheet-list.component.scss'],
  standalone: true,
  imports: [
    NgTemplateOutlet,
    PageHeaderComponent,
    RouterModule,
    MatIconModule,
    MatMenuModule,
    MatButtonModule,
    MatSlideToggleModule,
    MatTabsModule,
    PaginationComponent,
    ActivityListComponent,
    WorksheetListViewCardComponent,
    TranslocoDirective
],
  changeDetection: ChangeDetectionStrategy.Eager,
  providers: [provideTranslocoScope(WORKSHEET_LIST_SCOPE)],
})
export class WorksheetListComponent implements OnInit {
  private readonly testService = inject(TestService);
  private readonly topicCovers = inject(TopicCoverService); // #1406 automatic covers on the cards
  private readonly subjectService = inject(SubjectService);
  private readonly gradesService = inject(GradesService);
  private readonly auth = inject(AuthService);
  private readonly localeService = inject(LocaleService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);
  private readonly transloco = inject(TranslocoService);
  private readonly studentService = inject(StudentService);

  readonly sortOptions = WORKSHEET_SORT_OPTIONS;

  /** Scope'lu anahtarı tam adıyla senkron çevirir; şablon yardımcıları `*transloco` bloğu içinde çalışır. */
  private tr(key: string, params?: Record<string, unknown>): string {
    return this.transloco.translate<string>(`${WORKSHEET_LIST_SCOPE}.${key}`, params) ?? '';
  }

  readonly durationBuckets = Object.entries(DURATION_BUCKET_RANGES) as [DurationBucket, { label: string }][];
  readonly questionBuckets = Object.entries(QUESTION_BUCKET_RANGES) as [QuestionBucket, { label: string }][];

  readonly isStudent = this.auth.hasRole('Student');
  readonly isTeacher = this.auth.hasRole('Teacher');

  readonly subjects = toSignal(this.subjectService.loadCategories(), { initialValue: [] as Subject[] });
  readonly grades = toSignal(this.gradesService.getGrades(), { initialValue: [] as GradeOption[] });

  /** Issue #573: Testler | Etkinlikler. Tür filtresi tüm test listelerine (`kind`) uygulanır. */
  readonly pageKind = signal<WorksheetPageKind>('tests');
  /** Öğrencinin açık (tamamlanmamış) etkinlik ataması sayısı — sekme adındaki sayaç. */
  readonly openActivityCount = signal(0);
  readonly viewMode = signal<'grid' | 'list'>('grid');
  readonly tab = signal<WorksheetListTab>('discover');
  /**
   * #1381: compact student header (web and tablet): the title block is visually hidden (the section tab names the
   * page). The old "Pick up where you left off" strip was removed: the home "Continue" shelf and the In Progress
   * tab cover it, and it pushed the list below the fold.
   */
  readonly compactStudentHeader = this.isStudent;
  /** #834: kullanıcı bir sekmeye bastı mı (varsayılan "Bana atananlar" geçişi yalnız ilk açılışta). */
  private tabChosen = false;
  readonly sortBy = signal<WorksheetSortBy>('newest');
  /** Sort direction; each field starts with its natural one ({@link defaultSortDir}) and the arrow button flips it. */
  readonly sortDir = signal<WorksheetSortDir>('desc');

  // Her veri kaynağının kendi loading/error sinyali var; şablon aktif sekmeye göre birleşik okur.
  readonly discoverLoading = signal(false);
  readonly discoverError = signal<string | null>(null);
  readonly assignmentsLoading = signal(false);
  readonly assignmentsError = signal<string | null>(null);
  readonly bucketsLoading = signal(false);
  readonly bucketsError = signal<string | null>(null);

  readonly paged = signal<Paged<Test>>({ items: [], totalCount: 0, pageNumber: 1, pageSize: 12 });
  readonly pageNumber = signal(1);

  private readonly fetchTrigger = new RxSubject<void>();

  constructor() {
    this.warmTranslationScope();

    // Tüm discover fetch'leri tek akıştan geçer: switchMap eskiyen isteği iptal eder,
    // böylece yavaş kalan cevap yeniyi ezmez ve loading erken kapanmaz.
    this.fetchTrigger
      .pipe(
        switchMap(() => {
          this.discoverLoading.set(true);
          this.discoverError.set(null);
          return this.testService.listWorksheets(this.buildFilter()).pipe(
            catchError(() => {
              this.discoverError.set(this.tr('error.loadFailed'));
              return of(null);
            })
          );
        }),
        takeUntilDestroyed()
      )
      .subscribe((result) => {
        this.discoverLoading.set(false);
        if (result) {
          this.paged.set(result);
        }
      });
  }


  /**
   * Şablon dışından (snackbar, dialog, hesaplanan etiket) çağrılan senkron `translate()`
   * çağrılarının çalışabilmesi için scope sözlüğünü render'dan bağımsız yükler.
   */
  private warmTranslationScope(): void {
    this.transloco
      .selectTranslate('snackbar.dismiss', {}, WORKSHEET_LIST_SCOPE)
      .pipe(takeUntilDestroyed())
      .subscribe();
  }

  /** Aktif sekmeye göre birleşik loading. */
  readonly loading = computed(() => {
    switch (this.tab()) {
      case 'discover':
        return this.discoverLoading();
      case 'assigned':
        return this.assignmentsLoading();
      default:
        return this.bucketsLoading();
    }
  });

  /** Aktif sekmeye göre birleşik error. */
  readonly error = computed(() => {
    switch (this.tab()) {
      case 'discover':
        return this.discoverError();
      case 'assigned':
        return this.assignmentsError();
      default:
        return this.bucketsError();
    }
  });

  readonly search = signal('');
  readonly selectedSubjectIds = signal<number[]>([]);
  readonly selectedGradeIds = signal<number[]>([]);
  readonly durationBucket = signal<DurationBucket | null>(null);
  readonly questionBucket = signal<QuestionBucket | null>(null);
  readonly practiceOnly = signal(false);
  /** "Başkalarının sınavları" toggle — açıkken diğer öğretmenlerin Public* worksheet'leri de listelenir (issue #11). */
  readonly includeShared = signal(false);

  readonly assignments = signal<AssignedWorksheet[]>([]);
  /** `statuses:[0]` — devam eden testler (tüm sayfalardan). */
  readonly inProgressTests = signal<Test[]>([]);
  /** `statuses:[1]` — tamamlanan testler. */
  readonly completedTests = signal<Test[]>([]);

  readonly showMobileFilters = signal(false);
  readonly selectedIds = signal<Set<number>>(new Set());

  readonly pageSize = computed(() => (this.viewMode() === 'list' ? 20 : 12));

  readonly assignmentByWorksheetId = computed(() => {
    const map = new Map<number, AssignedWorksheet>();
    for (const a of this.assignments()) {
      map.set(a.worksheetId, a);
    }
    return map;
  });

  readonly assignedCount = computed(() => this.assignments().length);
  readonly inProgressCount = computed(() => this.inProgressTests().length);

  readonly subjectMap = computed(() => {
    const map = new Map<number, string>();
    for (const s of this.subjects()) {
      map.set(s.id, s.name);
    }
    return map;
  });

  readonly gradeMap = computed(() => {
    const map = new Map<number, string>();
    for (const g of this.grades()) {
      map.set(g.id, g.name);
    }
    return map;
  });

  /**
   * "discover" sekmesi tek bir sayfalı listeden gelir (issue #14); arama zaten backend'e gönderildiği
   * için (`buildFilter().search`) burada yalnızca `isAssigned` alanına göre "Atanan sınavlar" / "Keşfet"
   * olmak üzere iki gruba ayrılır.
   */
  readonly discoverAssignedTests = computed<Test[]>(() => this.paged().items.filter((t) => t.isAssigned === true));

  readonly discoverExploreTests = computed<Test[]>(() => this.paged().items.filter((t) => t.isAssigned !== true));

  /** Aktif segment sekmesine göre gösterilecek test listesi. */
  readonly visibleTests = computed<Test[]>(() => {
    const tab = this.tab();
    const localeCode = this.localeService.localeDefinition().angularLocale;
    const term = this.search().trim().toLocaleLowerCase(localeCode);
    let source: Test[];
    switch (tab) {
      case 'discover':
        return this.paged().items;
      case 'inprogress':
        source = this.inProgressTests();
        break;
      case 'completed':
        source = this.completedTests();
        break;
      default:
        source = this.assignments().map((a) => this.mapAssignmentToTest(a));
    }
    return source.filter((t) => !term || (t.name ?? '').toLocaleLowerCase(localeCode).includes(term));
  });

  readonly totalCount = computed(() =>
    this.tab() === 'discover' ? this.paged().totalCount : this.visibleTests().length
  );

  readonly hasActiveFilters = computed(
    () =>
      this.selectedSubjectIds().length > 0 ||
      this.selectedGradeIds().length > 0 ||
      this.durationBucket() !== null ||
      this.questionBucket() !== null ||
      this.practiceOnly()
  );

  readonly headerTitle = computed(() => this.tr(this.isTeacher ? 'header.titleTeacher' : 'header.titleStudent'));
  readonly headerSubtitle = computed(() =>
    this.tr(this.isTeacher ? 'header.subtitleTeacher' : 'header.subtitleStudent')
  );

  ngOnInit(): void {
    void this.topicCovers.ensureLoaded();
    const resolved = this.route.snapshot.data['worksheets'] as Paged<Test> | undefined;
    if (resolved) {
      this.paged.set(resolved);
    }

    // Arama ve bölüm tamamen query param üzerinden yürür. Global header (enhanced-layout)
    // aramayı `?search=` ile, "Yeni"/"Popüler" butonlarını `?section=` ile buraya yönlendirir.
    let first = true;
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const search = ((params['search'] as string) ?? '').trim();
      const section = (params['section'] as string) ?? '';
      const kind = pageKindFromQuery(params['type']);
      const kindChanged = kind !== this.pageKind();
      this.pageKind.set(kind);
      if (kindChanged) {
        this.selectedIds.set(new Set());
        if (kind === 'activities') {
          // Süre / çalışma testi filtreleri etkinlikte anlamsız.
          this.durationBucket.set(null);
          this.practiceOnly.set(false);
        }
      }

      this.search.set(search);
      if (section === 'newest') {
        this.sortBy.set('newest');
        this.sortDir.set(defaultSortDir('newest'));
      } else if (section === 'popular' || section === 'hot') {
        this.sortBy.set('popular');
        this.sortDir.set(defaultSortDir('popular'));
      }
      this.pageNumber.set(1);

      // Resolver ilk listeyi (arama dahil) zaten getirdi. `?section=` sortBy'ı değiştirdiği için
      // yalnızca o durumda ilk emisyonda da fetch gerekir; diğer hallerde çift istek olmaz.
      if (first) {
        first = false;
        if (!section) {
          return;
        }
      }
      this.fetch();
    });

    // Atanmış testler (`assignments/active`) yalnız öğrenciye açık; öğretmende istek 403 döner (#557).
    if (this.isStudent) {
      // #1381: home "Continue" shelf → "See all" opens the In Progress tab (`?tab=inprogress`).
      if (this.route.snapshot.queryParamMap?.get('tab') === 'inprogress') {
        this.setTab('inprogress');
      }
      this.loadAssignments();
      this.loadStatusBuckets();
    }
  }

  // ---------- data loading ----------

  private buildFilter(): WorksheetListFilter {
    const duration = this.durationBucket() ? DURATION_BUCKET_RANGES[this.durationBucket()!] : undefined;
    const question = this.questionBucket() ? QUESTION_BUCKET_RANGES[this.questionBucket()!] : undefined;
    return {
      search: this.search() || undefined,
      subjectIds: this.selectedSubjectIds(),
      gradeIds: this.selectedGradeIds(),
      minDurationSeconds: duration?.min,
      maxDurationSeconds: duration?.max,
      minQuestionCount: question?.min,
      maxQuestionCount: question?.max,
      isPracticeTest: this.practiceOnly() ? true : undefined,
      includeShared: this.isTeacher && this.includeShared() ? true : undefined,
      kind: this.listKind(),
      sortBy: this.sortBy(),
      sortDir: this.sortDir(),
      pageNumber: this.pageNumber(),
      pageSize: this.pageSize(),
    };
  }

  /** Liste isteklerindeki tür filtresi (#573): Testler sekmesi etkinlikleri, Etkinlikler sekmesi testleri göstermez. */
  private listKind(): 0 | 1 {
    return this.pageKind() === 'activities' ? WorksheetKind.Activity : WorksheetKind.Test;
  }

  /** Öğrencinin Etkinlikler sekmesi kendi bileşeninde (ActivityListComponent) yüklenir. */
  readonly showStudentActivities = computed(() => this.isStudent && this.pageKind() === 'activities');

  fetch(): void {
    if (this.tab() !== 'discover' || this.showStudentActivities()) {
      return;
    }
    this.fetchTrigger.next();
  }

  /** Aktif sekmenin veri kaynağını yeniden yükler (error dalındaki "Tekrar dene"). */
  retry(): void {
    switch (this.tab()) {
      case 'discover':
        this.fetch();
        break;
      case 'assigned':
        this.loadAssignments();
        break;
      default:
        this.loadStatusBuckets();
        break;
    }
  }

  private loadAssignments(): void {
    this.assignmentsLoading.set(true);
    this.assignmentsError.set(null);
    this.testService
      .getActiveAssignments()
      .pipe(
        finalize(() => this.assignmentsLoading.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (items) => {
          // Issue #573: tek istek; etkinlikler test sekmelerinde gösterilmez, yalnız sekme sayacına girer.
          const all = items ?? [];
          this.assignments.set(all.filter((a) => a.kind !== WorksheetKind.Activity));
          this.openActivityCount.set(
            all.filter((a) => a.kind === WorksheetKind.Activity && !a.isCompleted && !a.isFinished).length
          );
          this.openAssignedTabByDefault(all);
        },
        error: () => this.assignmentsError.set(this.tr('error.assignmentsLoadFailed')),
      });
  }

  /**
   * #834: "Bana atananlar" ilk sekmedir; öğrencinin açık ataması varsa sayfa onunla açılır. Kullanıcı sekme seçtiyse
   * ya da açık ataması yoksa Keşfet'te kalır.
   */
  private openAssignedTabByDefault(all: readonly AssignedWorksheet[]): void {
    if (this.tabChosen || this.tab() !== 'discover') {
      return;
    }
    const wanted = this.pageKind() === 'activities' ? WorksheetKind.Activity : WorksheetKind.Test;
    const hasOpen = all.some(
      (a) => (a.kind === WorksheetKind.Activity) === (wanted === WorksheetKind.Activity) && !a.isCompleted && !a.isFinished
    );
    if (hasOpen) {
      this.tab.set('assigned');
    }
  }

  /** Öğrenci durum sekmeleri (Devam Edenler / Tamamlananlar) + devam şeridi için ayrı fetch. */
  private loadStatusBuckets(): void {
    this.bucketsLoading.set(true);
    this.bucketsError.set(null);
    forkJoin({
      inProgress: this.testService
        .listWorksheets({ statuses: [0], pageSize: 50, sortBy: 'recent', kind: WorksheetKind.Test })
        .pipe(catchError(() => of(null))),
      completed: this.testService
        .listWorksheets({ statuses: [1], pageSize: 50, sortBy: 'recent', kind: WorksheetKind.Test })
        .pipe(catchError(() => of(null))),
    })
      .pipe(
        finalize(() => this.bucketsLoading.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ inProgress, completed }) => {
        if (inProgress) {
          this.inProgressTests.set(inProgress.items ?? []);
        }
        if (completed) {
          this.completedTests.set(completed.items ?? []);
        }
        if (!inProgress && !completed) {
          this.bucketsError.set(this.tr('error.loadFailed'));
        }
      });
  }

  // ---------- shell interactions ----------

  setViewMode(mode: 'grid' | 'list'): void {
    if (this.viewMode() === mode) {
      return;
    }
    this.viewMode.set(mode);
    this.pageNumber.set(1);
    this.fetch();
  }

  setTab(tab: WorksheetListTab): void {
    this.tabChosen = true;
    if (this.tab() === tab) {
      return;
    }
    this.tab.set(tab);
    this.pageNumber.set(1);
    this.selectedIds.set(new Set());
    if (tab === 'discover') {
      this.fetch();
    } else if (this.isStudent) {
      this.loadStatusBuckets();
    }
  }

  /** Issue #573: Testler | Etkinlikler sekmesi — URL'de `?type=activities` (geri tuşu ve paylaşılabilir bağlantı). */
  setPageKind(kind: WorksheetPageKind): void {
    if (this.pageKind() === kind) {
      return;
    }
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { type: kind === 'activities' ? 'activities' : null },
      queryParamsHandling: 'merge',
    });
  }

  /** Picks a sort field with its natural direction; picking the active field again (list headers) flips the direction. */
  setSort(sort: WorksheetSortBy): void {
    if (this.sortBy() === sort) {
      this.toggleSortDir();
      return;
    }
    this.sortBy.set(sort);
    this.sortDir.set(defaultSortDir(sort));
    this.pageNumber.set(1);
    this.fetch();
  }

  /** The arrow next to the sort menu: ascending ↔ descending for the current field. */
  toggleSortDir(): void {
    this.sortDir.update((dir) => (dir === 'asc' ? 'desc' : 'asc'));
    this.pageNumber.set(1);
    this.fetch();
  }

  /** Sıralama etiketleri model dosyasındaki sabit listeden değil, scope sözlüğünden gelir. */
  sortLabel(value: WorksheetSortBy): string {
    return this.tr(`sort.${value}`);
  }

  currentSortLabel(): string {
    const active = this.sortOptions.find((o) => o.value === this.sortBy());
    if (active?.value === 'alphabetical' && this.sortDir() === 'desc') return this.tr('sort.alphabeticalDesc');
    return active ? this.sortLabel(active.value) : this.tr('sort.fallback');
  }

  changePage(page: number): void {
    this.pageNumber.set(page);
    this.fetch();
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  toggleMobileFilters(): void {
    this.showMobileFilters.update((v) => !v);
  }

  // ---------- filters ----------

  private toggleInArray<T>(sig: { (): T[]; set(v: T[]): void }, value: T): void {
    const current = sig();
    sig.set(current.includes(value) ? current.filter((v) => v !== value) : [...current, value]);
    this.pageNumber.set(1);
    this.fetch();
  }

  toggleSubject(id: number): void {
    this.toggleInArray(this.selectedSubjectIds, id);
  }

  toggleGrade(id: number): void {
    this.toggleInArray(this.selectedGradeIds, id);
  }

  setDurationBucket(bucket: DurationBucket): void {
    this.durationBucket.set(this.durationBucket() === bucket ? null : bucket);
    this.pageNumber.set(1);
    this.fetch();
  }

  setQuestionBucket(bucket: QuestionBucket): void {
    this.questionBucket.set(this.questionBucket() === bucket ? null : bucket);
    this.pageNumber.set(1);
    this.fetch();
  }

  togglePracticeOnly(): void {
    this.practiceOnly.update((v) => !v);
    this.pageNumber.set(1);
    this.fetch();
  }

  toggleIncludeShared(): void {
    this.includeShared.update((v) => !v);
    this.pageNumber.set(1);
    this.fetch();
  }

  clearFilters(): void {
    this.resetFilterSignals();
    this.fetch();
  }

  /** Boş-durum "Filtreleri temizle": filtre + arama tek fetch ile sıfırlanır. */
  resetAll(): void {
    this.resetFilterSignals();
    if (this.search()) {
      // navigation → queryParams aboneliği tek fetch tetikler
      this.clearSearch();
    } else {
      this.fetch();
    }
  }

  private resetFilterSignals(): void {
    this.selectedSubjectIds.set([]);
    this.selectedGradeIds.set([]);
    this.durationBucket.set(null);
    this.questionBucket.set(null);
    this.practiceOnly.set(false);
    this.pageNumber.set(1);
  }

  clearSearch(): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { search: null, section: null },
      queryParamsHandling: 'merge',
    });
  }

  isSubjectSelected(id: number): boolean {
    return this.selectedSubjectIds().includes(id);
  }

  isGradeSelected(id: number): boolean {
    return this.selectedGradeIds().includes(id);
  }

  subjectName(id?: number): string {
    return id != null ? this.subjectMap().get(id) ?? '' : '';
  }

  gradeName(id?: number): string {
    return id != null ? this.gradeMap().get(id) ?? '' : '';
  }

  durationBucketLabel(bucket: DurationBucket): string {
    return this.tr(`durationBucket.${bucket}`);
  }

  questionBucketLabel(bucket: QuestionBucket): string {
    return this.tr(`questionBucket.${bucket}`);
  }

  // ---------- teacher / bulk actions ----------

  assignmentFor(worksheetId: number | null): AssignedWorksheet | null {
    return worksheetId != null ? this.assignmentByWorksheetId().get(worksheetId) ?? null : null;
  }

  /**
   * Issue #377: atama, test detayındaki mevcut atama diyaloğuyla yapılır (sınıf/öğrenci listesi, izin ve
   * bağımsız öğretmen kuralları orada). `?assign=student` detay yüklenince diyaloğu doğrudan açar.
   */
  /**
   * #918: atama diyaloğu listede açılır; vazgeçilirse liste yerinde kalır. Atanamayan (başkasının) test detay sayfasına
   * gider — izin isteme akışı orada.
   */
  onAssign(worksheetId: number | null | undefined): void {
    if (worksheetId == null) {
      return;
    }
    const test = this.paged().items.find((t) => t.id === worksheetId);
    if (!test || test.canAssign === false) {
      this.router.navigate(['/test', worksheetId], { queryParams: { assign: 'student' } });
      return;
    }
    this.ensureStudentLookup();
    const user = this.auth.user();
    this.dialog
      .open(WorksheetAssignmentDialogComponent, {
        width: '600px',
        maxWidth: '95vw',
        data: {
          worksheetId,
          scope: 'student',
          grades: this.grades(),
          students: this.studentLookups.asReadonly(),
          studentsStatus: this.studentLookupStatus.asReadonly(),
          isIndependentTutor: !this.auth.hasRole('Admin') && user !== null && AuthService.schoolIdOf(user) === null,
          worksheetCommentsEnabled: test.commentsEnabled !== false,
          worksheetName: test.subtitle || test.name,
          defaultGradeId: test.gradeId ?? null,
        } satisfies WorksheetAssignmentDialogData,
      })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result: WorksheetAssignmentDialogResult | undefined) => {
        if (result) this.sendAssignment(result);
      });
  }

  private readonly studentLookups = signal<StudentLookup[]>([]);
  private readonly studentLookupStatus = signal<StudentLookupStatus>('loading');
  private studentLookupRequested = false;

  /** Öğrenci listesi ilk atamada bir kez istenir; hata olursa sonraki açılışta yeniden denenir. */
  private ensureStudentLookup(): void {
    if (this.studentLookupRequested) return;
    this.studentLookupRequested = true;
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
          this.studentLookupRequested = false;
        },
      });
  }

  private sendAssignment(result: WorksheetAssignmentDialogResult): void {
    this.testService
      .assignWorksheet(result.request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          const success = response?.success ?? false;
          const message = response?.message ?? this.tr(success ? 'snackbar.assignmentCreated' : 'snackbar.assignmentFailed');
          this.snackBar.open(message, this.tr('snackbar.dismiss'), { duration: 3000 });
        },
        error: (error) => {
          this.snackBar.open(error?.error?.message ?? this.tr('snackbar.assignmentFailed'), this.tr('snackbar.close'), { duration: 4000 });
        },
      });
  }

  /**
   * Issue #377: atama diyaloğu tek worksheet içindir; toplu çubukta yalnız tek seçimde ve seçili test atanabilirken
   * (`canAssign !== false`) etkin.
   */
  readonly canBulkAssign = computed(() => {
    const ids = this.selectedIds();
    if (ids.size !== 1) {
      return false;
    }
    const [id] = ids;
    const test = this.visibleTests().find((t) => t.id === id);
    return test !== undefined && test.canAssign !== false;
  });

  onBulkAssign(): void {
    if (!this.canBulkAssign()) {
      return;
    }
    this.onAssign([...this.selectedIds()][0]);
  }

  onCreate(): void {
    if (this.pageKind() === 'activities') {
      this.router.navigate(['/exam'], { queryParams: { kind: 'activity' } });
      return;
    }
    this.router.navigate(['/exam']);
  }

  onDeleteWorksheet(id: number): void {
    const ref = this.dialog.open(ConfirmDialogComponent, {
      width: '480px',
      maxWidth: '90vw',
      data: {
        title: this.tr('dialog.deleteTitle'),
        message: this.tr('dialog.deleteMessage'),
        confirmText: this.tr('dialog.confirm'),
        cancelText: this.tr('dialog.cancel'),
        icon: 'delete_forever',
        confirmColor: 'warn',
      },
    });
    ref.afterClosed().subscribe((ok) => {
      if (ok) {
        this.performDelete([id]);
      }
    });
  }

  /** Kopyalama isteği uçuşta olan worksheet id'leri — çift-tık koruması (issue #16). */
  readonly copyingIds = signal<Set<number>>(new Set());

  /** Başkasının public sınavını kendi hesabına kopyalar ve düzenleme ekranına gider (issue #16). */
  onCopyWorksheet(id: number): void {
    if (this.copyingIds().has(id)) {
      return;
    }
    this.copyingIds.update((set) => new Set(set).add(id));
    this.testService
      .copyWorksheet(id)
      .pipe(
        finalize(() =>
          this.copyingIds.update((set) => {
            const next = new Set(set);
            next.delete(id);
            return next;
          })
        ),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (res) => {
          if (res?.worksheetId) {
            this.snackBar.open(this.tr('snackbar.copySuccess'), this.tr('snackbar.dismiss'), { duration: 3000 });
            this.router.navigate(['/exam', res.worksheetId]);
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

  toggleRowSelection(id: number): void {
    const next = new Set(this.selectedIds());
    next.has(id) ? next.delete(id) : next.add(id);
    this.selectedIds.set(next);
  }

  isRowSelected(id: number): boolean {
    return this.selectedIds().has(id);
  }

  clearSelection(): void {
    this.selectedIds.set(new Set());
  }

  bulkDelete(): void {
    const ids = [...this.selectedIds()];
    if (ids.length === 0) {
      return;
    }
    const ref = this.dialog.open(ConfirmDialogComponent, {
      width: '480px',
      maxWidth: '90vw',
      data: {
        title: this.tr('dialog.bulkDeleteTitle', { count: ids.length }),
        message: this.tr('dialog.bulkDeleteMessage'),
        confirmText: this.tr('dialog.confirm'),
        cancelText: this.tr('dialog.cancel'),
        icon: 'delete_forever',
        confirmColor: 'warn',
      },
    });
    ref.afterClosed().subscribe((ok) => {
      if (ok) {
        this.performDelete(ids);
      }
    });
  }

  private performDelete(ids: number[]): void {
    this.discoverLoading.set(true);
    from(ids)
      .pipe(
        mergeMap(
          (id) =>
            this.testService.delete(id).pipe(
              map(() => true),
              catchError(() => of(false))
            ),
          4
        ),
        reduce((acc, ok) => (ok ? { ...acc, ok: acc.ok + 1 } : { ...acc, fail: acc.fail + 1 }), { ok: 0, fail: 0 }),
        finalize(() => this.discoverLoading.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(({ ok, fail }) => {
        const message =
          fail === 0 ? this.tr('snackbar.deleted', { count: ok }) : this.tr('snackbar.deletedPartial', { ok, fail });
        this.snackBar.open(message, this.tr(fail === 0 ? 'snackbar.dismiss' : 'snackbar.close'), { duration: 4000 });
        this.clearSelection();
        if (ok > 0 && this.paged().items.length === ok && this.pageNumber() > 1) {
          this.pageNumber.update((p) => p - 1);
        }
        this.fetch();
      });
  }

  // ---------- helpers ----------

  trackTest = (_: number, test: Test): number => test.id ?? _;

  goToWorksheet(worksheetId: number): void {
    this.router.navigate(['/test', worksheetId]);
  }

  private mapAssignmentToTest(a: AssignedWorksheet): Test {
    return {
      id: a.worksheetId,
      name: a.name,
      description: a.description,
      gradeId: a.gradeId,
      maxDurationSeconds: a.maxDurationSeconds,
      isPracticeTest: a.isPracticeTest,
      imageUrl: a.imageUrl ?? undefined,
      subtitle: a.subtitle ?? undefined,
      badgeText: a.badgeText ?? undefined,
      bookId: a.bookId ?? undefined,
      bookTestId: a.bookTestId ?? undefined,
      questionCount: a.questionCount,
      subjectId: a.subjectId ?? undefined,
      topicId: a.topicId ?? undefined,
      subTopicId: a.subTopicId ?? undefined,
      instanceCount: 0,
    };
  }

}

/** Natural first direction of a sort field: newest / popular / recently studied first, the rest smallest or A first. */
export function defaultSortDir(sort: WorksheetSortBy): WorksheetSortDir {
  return sort === 'newest' || sort === 'popular' || sort === 'recent' ? 'desc' : 'asc';
}
