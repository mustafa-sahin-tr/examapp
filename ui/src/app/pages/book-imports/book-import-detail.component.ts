import { CurrencyPipe, DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { Observable, Subscription, timer } from 'rxjs';

import {
  BOOK_IMPORT_STAGES,
  BookImportJobDetail,
  BookImportStatus,
  BookImportJobTest,
  BookImportStage,
  bookImportStatusTone,
  isBookImportActive,
  stageState,
} from '../../models/book-import';
import { AuthService } from '../../services/auth.service';
import { BookImportService } from '../../services/book-import.service';
import { BookImportActivityComponent } from './book-import-activity.component';
import { BookImportReviewComponent } from './book-import-review.component';
import { BookImportTagsComponent } from './book-import-tags/book-import-tags.component';
import { BookImportSharingBarComponent } from './book-import-sharing-bar/book-import-sharing-bar.component';
import { BookImportSetupComponent } from './book-import-setup.component';
import { PageHeaderComponent } from '../../shared/components/page-header/page-header.component';
import { BOOK_IMPORTS_POLL_MS, BOOK_IMPORTS_SCOPE } from './book-imports.component';

type Translate = (key: string, params?: Record<string, unknown>) => string;

/** #1025: takip ekranından iptal edilebilen durumlar (sunucudaki liste; onay bekleyen iş kurulum ekranından iptal edilir). */
/** #1267: soru aktarımı süren işin durumları (sunucudaki `ImportingStatuses`). */
const IMPORTING: BookImportStatus[] = ['Queued', 'Running', 'AwaitingBudget', 'AwaitingCostApproval'];

const CANCELLABLE: BookImportStatus[] = ['Queued', 'Running', 'AwaitingBudget', 'AwaitingCostApproval', 'Failed', 'ReadyForReview'];

/**
 * Issue #1018 (epic #1017): bir kitap aktarımının takibi — aşama adımları, geçerli aşamanın ilerlemesi, test ızgarası ve dikkat
 * gerektiren testler (#1022: bulunan / anahtardaki / kaydedilen soru, sayfa referanslı işaretler). İş sürerken 5 sn'de bir
 * yenilenir. Kurulum onayında onay ekranı (#1021), soru aktarımı bitince inceleme ve onay (#1023) gösterilir. Bütçe / tavan
 * duraklaması bantla; Admin maliyet dökümünü görür ve tavanda bekleyen işi sürdürür (#1024). Hatalı / takılmış işi ve hatalı
 * testleri yeniden dene, aktarımı iptal et — taslaklar kalır ya da silinir (#1025).
 */
@Component({
  selector: 'app-book-import-detail',
  standalone: true,
  imports: [
    BookImportActivityComponent,
    BookImportReviewComponent,
    BookImportSharingBarComponent,
    BookImportTagsComponent,
    BookImportSetupComponent,
    CurrencyPipe,
    DatePipe,
    DecimalPipe,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatProgressSpinnerModule,
    PageHeaderComponent,
    RouterLink,
    TranslocoDirective,
  ],
  providers: [provideTranslocoScope(BOOK_IMPORTS_SCOPE)],
  templateUrl: './book-import-detail.component.html',
  styleUrls: ['./book-import-detail.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BookImportDetailComponent implements OnInit {
  private readonly api = inject(BookImportService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly auth = inject(AuthService);

  /** Issue #1032: demo kaynağını yalnız admin seçer. */
  readonly isAdmin = this.auth.hasRealmRole('Admin');
  /** İşaretleme ekranındaki kitap düzeltmesi Admin / QuestionTrainer işi; öğretmene yalnız hızlı ekleme düzeltmesi açık (#1060). */
  readonly canFix = this.isAdmin || this.auth.hasRealmRole('QuestionTrainer');
  readonly demoSourceFailed = signal(false);

  readonly job = signal<BookImportJobDetail | null>(null);
  readonly loading = signal(true);
  readonly notFound = signal(false);
  readonly loadError = signal(false);
  /** #1024: "Devam et" isteği sürüyor / başarısız. */
  readonly continuing = signal(false);
  readonly continueFailed = signal(false);

  /** #1025: yeniden dene / iptal isteği sürüyor (test yeniden denemesinde test id'si) ve başarısız isteğin mesaj anahtarı. */
  readonly busy = signal<'retry' | 'retryFailed' | 'cancel' | number | null>(null);
  readonly actionError = signal<string | null>(null);
  readonly confirmingCancel = signal(false);

  readonly stages = BOOK_IMPORT_STAGES;
  readonly tone = bookImportStatusTone;

  /** #1129: yalnız hatalı testler; inceleme işaretleri inceleme bölümünde test başına açılır. */
  readonly attention = computed(() => (this.job()?.tests ?? []).filter((t) => t.status === 'Failed'));
  /**
   * #1023: inceleme bölümü (incelemede düzenlenebilir, tamamlanınca salt okunur). #1129: soru aktarımı başlayınca görünür,
   * düğmeleri iş bitene kadar kapalı.
   */
  readonly reviewing = computed(() => {
    const job = this.job();
    return !!job && job.tests.length > 0 && BOOK_IMPORT_STAGES.indexOf(job.stage) >= BOOK_IMPORT_STAGES.indexOf('Questions');
  });
  /** #1025: iptal edilen işin kalan taslakları da incelenip onaylanabilir. */
  readonly reviewEditable = computed(() => this.job()?.status === 'ReadyForReview' || this.job()?.status === 'Cancelled');
  /** #1267: sorular alınırken bitmiş testler düzeltilir / onaylanır (sunucu bekleyen ve alınan testi reddeder). */
  readonly reviewImporting = computed(() => {
    const job = this.job();
    return !!job && job.stage === 'Questions' && IMPORTING.includes(job.status) && !job.isDemo;
  });
  readonly reviewLocked = computed(() => this.reviewing() && !this.reviewEditable() && this.job()?.status !== 'Completed');
  /** #1025: iptal edilebilir (onay bekleyen işin iptali kurulum ekranında). */
  readonly cancellable = computed(() => CANCELLABLE.includes(this.job()?.status as BookImportStatus));
  /** #1438: incelemedeki aktarımın iptali taslakları siler (saklamak anlamsız); onaylı testler kalır. */
  readonly cancelInReview = computed(() => this.job()?.status === 'ReadyForReview');
  readonly approvedTests = computed(() => (this.job()?.tests ?? []).filter((t) => t.status === 'Approved').length);
  readonly pendingTests = computed(
    () => (this.job()?.tests ?? []).filter((t) => t.worksheetId != null && t.status !== 'Approved' && t.status !== 'Removed').length,
  );
  readonly hasDrafts = computed(() =>
    (this.job()?.tests ?? []).some((t) => t.worksheetId != null && t.status !== 'Approved' && t.status !== 'Removed'),
  );
  /** Issue #1032: demo yeniden denenmez; öğretmen listeden yeni demo başlatır (başarısız demo hak yemez). */
  readonly canRetryJob = computed(
    () => !this.job()?.isDemo && (this.job()?.status === 'Failed' || !!this.job()?.stalled),
  );
  readonly demoFinished = computed(() => {
    const job = this.job();
    return !!job?.isDemo && (job.status === 'ReadyForReview' || job.status === 'Completed');
  });
  readonly canBeDemoSource = computed(() => {
    const job = this.job();
    return this.isAdmin && !!job && !job.isDemo && (job.status === 'ReadyForReview' || job.status === 'Completed');
  });
  /** #1025: hatalı test soru aktarımı bittikten sonra yeniden denenir. */
  readonly canRetryTests = computed(() => {
    const job = this.job();
    if (!job || job.isDemo) return false;
    return (
      job.status === 'ReadyForReview' ||
      job.status === 'Completed' ||
      (job.status === 'Failed' && BOOK_IMPORT_STAGES.indexOf(job.stage) >= BOOK_IMPORT_STAGES.indexOf('Questions'))
    );
  });
  readonly testCounts = computed(() => {
    const tests = this.job()?.tests ?? [];
    return {
      done: tests.filter((t) => t.status === 'Done').length,
      review: tests.filter((t) => t.status === 'NeedsReview').length,
      failed: tests.filter((t) => t.status === 'Failed').length,
      running: tests.filter((t) => t.status === 'Running').length,
      approved: tests.filter((t) => t.status === 'Approved').length,
      removed: tests.filter((t) => t.status === 'Removed').length,
      fixed: tests.filter((t) => !!t.fixedAt && t.status !== 'Removed').length,
      total: tests.length,
    };
  });
  readonly progress = computed(() => {
    const job = this.job();
    return job && job.stageTotal > 0 ? Math.round((100 * job.stageProcessed) / job.stageTotal) : 0;
  });

  /** #1265: akış paneli iş sürerken yoklar. */
  protected readonly isActive = isBookImportActive;

  private poll?: Subscription;
  private id = '';
  /** #1231: "Sonra bakılacaklar"dan gelinen test (`?test=`). */
  focusTest: number | null = null;

  ngOnInit(): void {
    this.id = this.route.snapshot.paramMap.get('id') ?? '';
    const focus = Number(this.route.snapshot.queryParamMap?.get('test'));
    this.focusTest = Number.isInteger(focus) && focus > 0 ? focus : null;
    this.load();
  }

  load(): void {
    this.loadError.set(false);
    this.api
      .get(this.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (job) => {
          this.job.set(job);
          this.loading.set(false);
          this.schedulePoll();
        },
        error: (error: HttpErrorResponse) => {
          this.loading.set(false);
          if (error.status === 404) this.notFound.set(true);
          else this.loadError.set(true);
        },
      });
  }

  private schedulePoll(): void {
    this.poll?.unsubscribe();
    const job = this.job();
    if (!job || !isBookImportActive(job.status)) return;
    this.poll = timer(BOOK_IMPORTS_POLL_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.load());
  }

  /** #1231: kalan testleri sonraya bırak ya da aktarım listesine geri al. */
  setDeferred(deferred: boolean): void {
    this.api
      .setDeferred(this.id, deferred)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: () => this.load(), error: () => this.load() });
  }

  /** #1024: Admin — maliyet tavanında bekleyen işi sürdür. */
  continueJob(): void {
    this.continuing.set(true);
    this.continueFailed.set(false);
    this.api
      .continue(this.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.continuing.set(false);
          this.load();
        },
        error: () => {
          this.continuing.set(false);
          this.continueFailed.set(true);
        },
      });
  }

  /** #1025: hatalı / takılmış işi kaldığı yerden yeniden dene. */
  toggleDemoSource(job: BookImportJobDetail): void {
    this.demoSourceFailed.set(false);
    this.api
      .setDemoSource(job.id, !job.isDemoSource)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: () => this.load(), error: () => this.demoSourceFailed.set(true) });
  }

  retryJob(): void {
    this.run('retry', this.api.retry(this.id));
  }

  /** #1025: tek hatalı testi (ya da hepsini) yeniden aktar. */
  retryTest(test: BookImportJobTest): void {
    this.run(test.id, this.api.retryTest(this.id, test.id));
  }

  retryFailedTests(): void {
    this.run('retryFailed', this.api.retryFailedTests(this.id));
  }

  /** #1025: iptal — taslaklar kalır (incelenip onaylanabilir) ya da silinir. */
  /** #1440: kaydedilen etiketler; yeniden yüklemeden göster. */
  onTagsChange(tags: string[]): void {
    this.job.update((job) => (job ? { ...job, tags } : job));
  }

  cancelJob(deleteDrafts: boolean): void {
    this.confirmingCancel.set(false);
    this.run('cancel', this.api.cancel(this.id, deleteDrafts));
  }

  private run(action: 'retry' | 'retryFailed' | 'cancel' | number, request: Observable<void>): void {
    this.busy.set(action);
    this.actionError.set(null);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy.set(null);
        this.load();
      },
      error: () => {
        this.busy.set(null);
        this.actionError.set(action === 'cancel' ? 'detail.cancelFailed' : 'detail.retryFailed');
        this.load();
      },
    });
  }

  stageState(stage: BookImportStage): 'done' | 'current' | 'waiting' | 'failed' | 'todo' {
    const job = this.job();
    return job ? stageState(job, stage) : 'todo';
  }

  /** Izgara hücresinin başlığı; aktarılmış testte bulunan / anahtardaki soru sayısıyla (#1022). */
  testCellLabel(test: BookImportJobTest, t: Translate): string {
    const params = { unit: test.unit, no: test.testNo, status: t('testStatus.' + test.status) };
    const label =
      test.status === 'Pending' || test.status === 'Running'
        ? t('detail.testCell', params)
        : t('detail.testCellCounts', { ...params, found: test.questionsFound, key: test.keyAnswers });
    // #1270: elle düzeltilen test; #1024: Admin'e testin maliyeti.
    const fixed = test.fixedAt ? `${label} · ${t('detail.fixedCell')}` : label;
    return test.costUsd != null ? `${fixed} · $${test.costUsd.toFixed(4)}` : fixed;
  }

  testTone(test: BookImportJobTest): 'done' | 'review' | 'failed' | 'running' | 'pending' | 'approved' | 'removed' {
    switch (test.status) {
      case 'Approved':
        return 'approved';
      case 'Removed':
        return 'removed';
      case 'Done':
        return 'done';
      case 'NeedsReview':
        return 'review';
      case 'Failed':
        return 'failed';
      case 'Running':
        return 'running';
      default:
        return 'pending';
    }
  }
}
