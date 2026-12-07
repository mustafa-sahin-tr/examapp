
import { Component, EventEmitter, Injector, Input, Output, inject, ChangeDetectionStrategy } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { Router, RouterModule } from '@angular/router';
import { InstanceSummary, Test, WorksheetTeacherSharing } from '../../models/test-instance';
import { AssignedWorksheet } from '../../models/assignment';
import { SharingBadgeComponent } from '../../shared/components/sharing-badge/sharing-badge.component';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { WorksheetKind } from '../../models/activity';
import { ActivityLauncherService } from '../../services/activity-launcher.service';
import { subjectColorFor } from '../../shared/utils/subject-color';
import { subjectCoverUrl } from '../../shared/utils/subject-cover';
import { TopicCoverService } from '../../services/topic-cover.service';
import { TestService } from '../../services/test.service';
import { OfflineDownloadsService } from '../../services/offline-downloads.service';
import { offlineSolveRoute } from '../../models/offline';
import { isTabletApp } from '../../platform/platform-urls';

type CardStatus = 'none' | 'inprogress' | 'completed';

@Component({
  selector: 'app-worksheet-list-view-card',
  standalone: true,
  imports: [
    RouterModule,
    MatIconModule,
    MatMenuModule,
    MatButtonModule,
    SharingBadgeComponent,
    TranslocoDirective
],
  templateUrl: './worksheet-list-view-card.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './worksheet-list-view-card.component.scss',
})
export class WorksheetListViewCardComponent {
  @Input({ required: true }) course!: Test;
  @Input() subjectName = '';
  @Input() gradeName = '';
  @Input() assignment: AssignedWorksheet | null = null;
  @Input() viewMode: 'grid' | 'list' = 'grid';
  @Input() isTeacher = false;
  /** Kopyalama isteği uçuşta — kopyala aksiyonu devre dışı (issue #16). */
  @Input() copying = false;

  @Output() deleteWorksheet = new EventEmitter<number>();
  @Output() assignWorksheet = new EventEmitter<number>();
  @Output() copy = new EventEmitter<number>();

  private readonly router = inject(Router);
  private readonly transloco = inject(TranslocoService);
  /** Etkinlik başlatıcı yalnız gerektiğinde çözülür (kart testlerinde HttpClient gerekmesin). */
  private readonly injector = inject(Injector);

  /** Scope provider'ı üst sayfa (`worksheet-list`) verir; burada yalnızca tam anahtarla okunur. */
  private tr(key: string, params?: Record<string, unknown>): string {
    return this.transloco.translate<string>(`worksheet-list.${key}`, params) ?? '';
  }
  private readonly topicCovers = inject(TopicCoverService);

  /**
   * Cover image: the test's own image (upload or picked cover), else the automatic topic cover (#1406: subtopic →
   * topic → subject general → mixed), else the subject's default 3D cover (variant by topic, `subjectCoverUrl`).
   */
  get coverUrl(): string {
    const c = this.course as {
      id?: number;
      topicId?: number;
      subTopicId?: number;
      coverTopicId?: number | null;
      coverSubTopicId?: number | null;
    };
    const target = {
      id: c.id,
      topicId: c.topicId ?? c.coverTopicId,
      subTopicId: c.subTopicId ?? (c.topicId ? null : c.coverSubTopicId),
    };
    return (
      this.course.imageUrl ||
      this.topicCovers.autoCoverUrl(target, this.subjectName) ||
      subjectCoverUrl(this.subjectName, this.coverSeed, this.isActivity)
    );
  }

  /** Same subject, different topic → different cover variant. */
  get coverSeed(): number {
    const c = this.course as { subTopicId?: number; topicId?: number; id?: number };
    return Math.abs(c.subTopicId ?? c.topicId ?? c.id ?? 0);
  }

  /** #834: ders rengi; kapak görseli yüklenene kadar zemin (Planım ile aynı harita). */
  get subjectColor(): string {
    return subjectColorFor(this.subjectName);
  }

  // NOT: `computed()` yerine getter — `course` klasik `@Input` (signal input değil).
  // Saf alan okuması olduğu için change-detection'da maliyeti yok sayılır.
  /** Backend yetki alanı; alan yoksa (eski response) düzenlemeye izin ver. */
  get canEdit(): boolean {
    return this.course.canEdit !== false;
  }

  /** Backend yetki alanı; alan yoksa (eski response) atamaya izin ver. */
  get canAssign(): boolean {
    return this.course.canAssign !== false;
  }

  /** Yalnız istek sahibi admin ise dolu gelir. */
  get createdByName(): string | null {
    return this.course.createdByName ?? null;
  }

  /** Diğer öğretmenin paylaştığı satır mı (issue #11 — "Başkalarının sınavları"). */
  get isShared(): boolean {
    return this.isTeacher && this.course.isOwner === false && this.teacherSharing !== WorksheetTeacherSharing.Private;
  }

  get teacherSharing(): WorksheetTeacherSharing {
    return this.course.teacherSharing ?? WorksheetTeacherSharing.PublicView;
  }

  /**
   * Başkasının paylaşılan sınavı — kendi hesabına kopyalanabilir (issue #16).
   * SchoolOnly satırlar listeye yalnızca aynı okuldaki öğretmene gelir (issue #191); geldiyse kopyalanabilir.
   */
  get canCopy(): boolean {
    return (
      this.isTeacher &&
      this.course.canEdit === false &&
      this.course.isOwner === false &&
      (this.teacherSharing === WorksheetTeacherSharing.PublicView ||
        this.teacherSharing === WorksheetTeacherSharing.PublicAssignable ||
        this.teacherSharing === WorksheetTeacherSharing.SchoolOnly)
    );
  }

  get ownerName(): string | null {
    return this.course.ownerName ?? null;
  }

  /** Issue #573: etkinlik sayfası — puan/yüzde/süre gösterilmez, "madde" dili kullanılır. */
  get isActivity(): boolean {
    return this.course.kind === WorksheetKind.Activity;
  }

  get instance(): InstanceSummary | null {
    return this.course.instance ?? null;
  }

  get status(): CardStatus {
    const s = this.instance?.status;
    if (s === 1) {
      return 'completed';
    }
    if (s === 0) {
      return 'inprogress';
    }
    return 'none';
  }

  /**
   * Issue #609: tamamlanmış etkinlik yeniden çözülüyor — oturum Started (kart "Devam et" gösterir, oynatıcıyı açar), atama ise
   * tamamlanmış kalır. Kaynak: oturum özetinin `firstCompletedAt`'i (atamasız etkinlikte de) ya da atamanın `retaking`'i.
   */
  get isRetaking(): boolean {
    return (
      this.isActivity &&
      this.status === 'inprogress' &&
      (!!this.instance?.firstCompletedAt || this.assignment?.retaking === true)
    );
  }

  get subtitle(): string {
    return [this.subjectName, this.gradeName].filter((v) => !!v).join(' · ');
  }

  get durationMinutes(): number {
    return Math.round((this.course.maxDurationSeconds ?? 0) / 60);
  }

  get answered(): number {
    if (!this.instance) {
      return 0;
    }
    // Issue #573: etkinlikte skor alanları hesaplanmaz (0); ilerleme `answeredQuestions`'tan.
    if (this.isActivity) {
      return this.instance.answeredQuestions ?? 0;
    }
    return (this.instance.correctAnswers ?? 0) + (this.instance.wrongAnswers ?? 0);
  }

  get progressPercent(): number {
    const total = this.instance?.totalQuestions || this.course.questionCount || 0;
    if (!total) {
      return 0;
    }
    return Math.min(100, Math.round((this.answered / total) * 100));
  }

  /** Issue #573: tamamlanan etkinliğin ilk kontrol sonucu — yalnız bilgi satırı ("8 / 10 doğru"), yüzde değil. */
  get activityFirstCheck(): { correct: number; total: number } | null {
    const instance = this.instance;
    // Issue #583: yalnız açık uçlu maddeli etkinlikte ilk kontrol 0 / 0'dır (sayılmaz): satır gösterilmez.
    if (
      !this.isActivity ||
      !instance ||
      instance.firstCheckCorrectCount == null ||
      instance.firstCheckTotalCount == null ||
      instance.firstCheckTotalCount <= 0
    ) {
      return null;
    }
    return { correct: instance.firstCheckCorrectCount, total: instance.firstCheckTotalCount };
  }

  get scorePercent(): number {
    return Math.max(0, Math.min(100, Math.round(this.instance?.score ?? 0)));
  }

  /** `assignment` input'u geçilmiş ve tamamlanmamış mı — DTO'daki `Test.isAssigned` ile karıştırılmamalı. */
  get hasActiveAssignmentInput(): boolean {
    return !!this.assignment && !this.assignment.isCompleted;
  }

  get dueLabel(): string | null {
    const endAt = this.assignment?.endAt;
    if (!endAt) {
      return null;
    }
    const diff = new Date(endAt).getTime() - Date.now();
    if (diff <= 0) {
      return this.tr('card.dueExpired');
    }
    const days = Math.ceil(diff / (1000 * 60 * 60 * 24));
    if (days <= 1) {
      return this.tr('card.dueToday');
    }
    return this.tr('card.dueDaysLeft', { days });
  }

  get primaryLabel(): string {
    if (this.isTeacher) {
      return this.tr('card.edit');
    }
    if (this.isActivity) {
      switch (this.status) {
        case 'inprogress':
          return this.tr('card.primaryContinueActivity');
        case 'completed':
          return this.tr('card.primaryViewActivity');
        default:
          return this.tr('card.primaryStartActivity');
      }
    }
    switch (this.status) {
      case 'inprogress':
        return this.tr('card.primaryContinue');
      case 'completed':
        return this.tr('card.primaryViewResult');
      default:
        return this.tr(this.course.isPracticeTest ? 'card.primaryStartPractice' : 'card.primaryStart');
    }
  }

  openPrimary(event: Event): void {
    event.stopPropagation();
    if (this.isTeacher) {
      this.router.navigate(['/exam', this.course.id]);
      return;
    }
    const worksheetId = this.course.id;
    if (this.status === 'completed' || worksheetId == null) {
      this.router.navigate(['/test', worksheetId]);
      return;
    }
    // Issue #1378: a downloaded test is solved from the device (the server refuses online answers to it).
    const download = isTabletApp() ? this.injector.get(OfflineDownloadsService).find(worksheetId) : undefined;
    if (download) {
      void this.router.navigate(offlineSolveRoute(download));
      return;
    }
    // Issue #573: başlanmamış / devam eden etkinlik doğrudan oynatıcıda açılır.
    if (this.isActivity) {
      this.injector.get(ActivityLauncherService).open(worksheetId);
      return;
    }
    // Play button: start or continue right away; anything unexpected falls back to the detail page.
    if (this.starting) return;
    this.starting = true;
    this.injector.get(TestService).startTest(worksheetId).subscribe({
      next: (response) => {
        this.starting = false;
        void this.router.navigate(
          response?.success && response.instanceId ? ['/testsolve', response.instanceId] : ['/test', worksheetId],
          { state: { worksheetId } },
        );
      },
      error: () => {
        this.starting = false;
        void this.router.navigate(['/test', worksheetId]);
      },
    });
  }

  private starting = false;

  /** Students get a play button on the cover for a test they can start or continue. */
  get showPlay(): boolean {
    return !this.isTeacher && this.status !== 'completed';
  }

  openDetail(): void {
    this.router.navigate(['/test', this.course.id]);
  }

  openQuestionCanvas(): void {
    this.router.navigate(['/questioncanvas', this.course.id]);
  }

  emitDelete(): void {
    if (this.course.id != null) {
      this.deleteWorksheet.emit(this.course.id);
    }
  }

  emitAssign(): void {
    if (this.course.id != null) {
      this.assignWorksheet.emit(this.course.id);
    }
  }

  emitCopy(event: Event): void {
    event.stopPropagation();
    if (this.course.id != null) {
      this.copy.emit(this.course.id);
    }
  }
}
