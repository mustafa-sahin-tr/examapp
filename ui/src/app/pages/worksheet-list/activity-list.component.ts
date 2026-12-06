import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective } from '@jsverse/transloco';
import { catchError, forkJoin, of } from 'rxjs';

import { WorksheetKind } from '../../models/activity';
import { ActivityProgressView, toActivityProgressView } from '../../models/activity-summary.model';
import { AssignedWorksheet } from '../../models/assignment';
import { Test } from '../../models/test-instance';
import { BadgeService } from '../../services/badge.service';
import { TestService } from '../../services/test.service';
import { TopicCoverService } from '../../services/topic-cover.service';
import { ActivityProgressComponent } from '../../shared/components/activity-progress/activity-progress.component';
import { currentUserId } from '../../shared/utils/current-user-id.util';
import { WorksheetListViewCardComponent } from './worksheet-list-view-card.component';

/**
 * Issue #573: öğrencinin "Etkinlikler" sekmesi — atanmış (başlanmamış), devam eden ve tamamlanan etkinlik sayfaları.
 * Kaynaklar tür filtresiyle (`kind=1`) okunur: `assignments/active`, `list?statuses=0|1`. Kart, mevcut worksheet kartıdır
 * (etkinlikte puan/yüzde/süre göstermez). Scope sözlüğü üst sayfa (`worksheet-list`) tarafından sağlanır.
 * Issue #572: üstte "Bugün" + en yakın etkinlik rozeti (BadgeService `activity-summary`); yüklenemezse gizli.
 */
export type ActivityListSection = 'assigned' | 'inprogress' | 'discover' | 'completed';

@Component({
  selector: 'app-activity-list',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, TranslocoDirective, WorksheetListViewCardComponent, ActivityProgressComponent],
  templateUrl: './activity-list.component.html',
  styleUrl: './activity-list.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActivityListComponent implements OnInit {
  private readonly testService = inject(TestService);
  private readonly topicCovers = inject(TopicCoverService); // #1406 automatic covers on the cards
  private readonly destroyRef = inject(DestroyRef);
  private readonly badgeService = inject(BadgeService);

  readonly subjectNames = input<Map<number, string>>(new Map());
  readonly gradeNames = input<Map<number, string>>(new Map());
  /**
   * #834: öğrenci Testler sayfasının tek sekme sırası; verilirse yalnız o bölüm çizilir (başlıksız, sekme adı başlıktır).
   * `null`: dört bölüm başlıklarıyla birlikte.
   */
  readonly section = input<ActivityListSection | null>(null);

  readonly loading = signal(true);
  readonly error = signal(false);
  /** S10: kaynaklardan biri yüklenemedi ama diğerleri geldi — engellemeyen uyarı. */
  readonly partialError = signal(false);
  readonly assignments = signal<AssignedWorksheet[]>([]);
  readonly inProgress = signal<Test[]>([]);
  readonly completed = signal<Test[]>([]);
  /** #648: öğrencinin hiç başlamadığı, sınıfına açık etkinlikler (atanmış olanlar sunucudan da gelir, burada elenir). */
  private readonly notStarted = signal<Test[]>([]);
  readonly progress = signal<ActivityProgressView>({ today: null, badge: null });

  /** Atanmış ama başlanmamış etkinlikler (başlananlar "Devam ediyor"da). */
  readonly fresh = computed<Test[]>(() => {
    const open = new Set([...this.inProgress(), ...this.completed()].map((t) => t.id));
    return this.assignments()
      .filter((a) => !a.hasStarted && !a.isCompleted && !open.has(a.worksheetId))
      .map((a) => this.toTest(a));
  });

  /** #648: atanmamış, keşfedilebilir etkinlikler. Atanmış olan "Yeni"de durur; atama isteği düşse de `isAssigned` eler. */
  readonly explore = computed<Test[]>(() => {
    const shown = new Set(this.fresh().map((t) => t.id));
    return this.notStarted().filter((t) => t.isAssigned !== true && !shown.has(t.id));
  });

  readonly isEmpty = computed(
    () =>
      this.fresh().length === 0 &&
      this.inProgress().length === 0 &&
      this.explore().length === 0 &&
      this.completed().length === 0
  );

  /** #834: seçili bölüm (sekme) boş mu. */
  readonly sectionEmpty = computed(() => {
    switch (this.section()) {
      case 'assigned':
        return this.fresh().length === 0;
      case 'inprogress':
        return this.inProgress().length === 0;
      case 'discover':
        return this.explore().length === 0;
      case 'completed':
        return this.completed().length === 0;
      default:
        return false;
    }
  });

  shows(section: ActivityListSection): boolean {
    const current = this.section();
    return current === null || current === section;
  }

  ngOnInit(): void {
    void this.topicCovers.ensureLoaded();
    this.load();
    this.loadProgress();
  }

  /** Issue #572: hata → kartlar gizli kalır, bildirim yok. */
  private loadProgress(): void {
    const userId = currentUserId();
    if (!userId) return;
    this.badgeService
      .getActivitySummary(userId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => this.progress.set(toActivityProgressView(response)),
        error: () => this.progress.set({ today: null, badge: null }),
      });
  }

  load(): void {
    this.loading.set(true);
    this.error.set(false);
    this.partialError.set(false);
    const kind = WorksheetKind.Activity;
    forkJoin({
      assignments: this.testService.getActiveAssignments(kind).pipe(catchError(() => of(null))),
      inProgress: this.testService
        .listWorksheets({ statuses: [0], kind, pageSize: 50, sortBy: 'recent' })
        .pipe(catchError(() => of(null))),
      completed: this.testService
        .listWorksheets({ statuses: [1], kind, pageSize: 50, sortBy: 'recent' })
        .pipe(catchError(() => of(null))),
      notStarted: this.testService
        .listWorksheets({ statuses: [-1], kind, pageSize: 50, sortBy: 'recent' })
        .pipe(catchError(() => of(null))),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ assignments, inProgress, completed, notStarted }) => {
        this.loading.set(false);
        if (!assignments && !inProgress && !completed && !notStarted) {
          this.error.set(true);
          return;
        }
        this.partialError.set(!assignments || !inProgress || !completed || !notStarted);
        this.notStarted.set(notStarted?.items ?? []);
        this.assignments.set((assignments ?? []).filter((a) => (a.kind ?? kind) === kind));
        this.inProgress.set(inProgress?.items ?? []);
        this.completed.set(completed?.items ?? []);
      });
  }

  assignmentFor(worksheetId: number | null): AssignedWorksheet | null {
    return this.assignments().find((a) => a.worksheetId === worksheetId) ?? null;
  }

  subjectName(id?: number): string {
    return id != null ? this.subjectNames().get(id) ?? '' : '';
  }

  gradeName(id?: number): string {
    return id != null ? this.gradeNames().get(id) ?? '' : '';
  }

  private toTest(a: AssignedWorksheet): Test {
    return {
      id: a.worksheetId,
      name: a.name,
      description: a.description,
      gradeId: a.gradeId,
      maxDurationSeconds: a.maxDurationSeconds,
      isPracticeTest: false,
      imageUrl: a.imageUrl ?? undefined,
      subtitle: a.subtitle ?? undefined,
      badgeText: a.badgeText ?? undefined,
      questionCount: a.questionCount,
      subjectId: a.subjectId ?? undefined,
      topicId: a.topicId ?? undefined,
      subTopicId: a.subTopicId ?? undefined,
      kind: WorksheetKind.Activity,
    };
  }
}
