import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';

import { PROGRESS_LEVELS, ProgressLevel, ProgressMap, ProgressMapTopic, levelRank } from '../../models/progress-map.model';
import { EntitlementStateService } from '../../services/entitlement-state.service';
import { TopicPerformanceService } from '../../services/topic-performance.service';
import { PlanLockedCardComponent } from '../../shared/components/plan-locked-card/plan-locked-card.component';
import { TranslocoService } from '@jsverse/transloco';
import { WidgetSnapshotService } from '../../platform/widget-snapshot.service';
import { progressPart } from '../../platform/widget-snapshot';

/** Karonun altındaki değişim satırı. */
export type TopicTrend =
  | { kind: 'none' }
  | { kind: 'new' }
  | { kind: 'up' | 'down'; previous: ProgressLevel }
  | { kind: 'stale'; days: number }
  | { kind: 'steady'; count: number };

/** Bu kadar gündür çalışılmayan konu "soluyor" sayılır (sunucunun Pekiştir eşiğiyle aynı). */
export const STALE_DAYS = 10;

export function trendOf(topic: ProgressMapTopic): TopicTrend {
  if (topic.level === 'NotStarted') return { kind: 'none' };
  if (topic.previousLevel === null) return { kind: 'new' };
  const diff = levelRank(topic.level) - levelRank(topic.previousLevel);
  if (diff > 0) return { kind: 'up', previous: topic.previousLevel };
  if (diff < 0) return { kind: 'down', previous: topic.previousLevel };
  if ((topic.daysSinceLast ?? 0) >= STALE_DAYS) return { kind: 'stale', days: topic.daysSinceLast! };
  return { kind: 'steady', count: topic.answered };
}

/** Konuda pratik bağlantısının sorgu parametreleri. */
export function practiceQuery(topic: ProgressMapTopic): Record<string, number> {
  return { subjectId: topic.subjectId, topicId: topic.topicId };
}

/**
 * Issue #1447: gelişim haritası. Ders sekmeleri, konu karoları (dört seviye + değişim), sağda üç "sıradaki adım" kartı.
 * Analiz Pro planda (#1089): plan yoksa kilit kartı. Hiç cevap yoksa seviye tespitine yönlendiren boş durum.
 */
@Component({
  selector: 'app-progress-map',
  standalone: true,
  imports: [RouterLink, MatButtonModule, MatCheckboxModule, MatIconModule, TranslocoDirective, PlanLockedCardComponent],
  providers: [provideTranslocoScope('progress-map')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './progress-map.component.html',
  styleUrl: './progress-map.component.scss',
})
export class ProgressMapComponent implements OnInit {
  private readonly api = inject(TopicPerformanceService);
  private readonly entitlements = inject(EntitlementStateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly widget = inject(WidgetSnapshotService);
  private readonly transloco = inject(TranslocoService);

  readonly levels = PROGRESS_LEVELS.filter((l) => l !== 'NotStarted');
  readonly allowed = computed(() => (this.entitlements.loaded() ? this.entitlements.has('analytics') : null));
  readonly map = signal<ProgressMap | null>(null);
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly selectedSubjectId = signal<number | null>(null);

  /** Sekmeler: takip edilen dersler. */
  readonly followedSubjects = computed(() => (this.map()?.subjects ?? []).filter((s) => s.followed));
  /** İlk sekme: takip edilenlerden en son çalışılan, yoksa ilki. */
  readonly subjectId = computed(() => {
    const selected = this.selectedSubjectId();
    const followed = this.followedSubjects();
    if (selected !== null && followed.some((s) => s.id === selected)) return selected;
    const recent = (this.map()?.topics ?? [])
      .filter((t) => t.daysSinceLast !== null && followed.some((s) => s.id === t.subjectId))
      .sort((a, b) => a.daysSinceLast! - b.daysSinceLast!)[0];
    return recent?.subjectId ?? followed[0]?.id ?? null;
  });

  /** "Dersleri düzenle": açık mı, işaretli dersler, kaydediliyor mu. */
  readonly editingSubjects = signal(false);
  readonly draftFollowed = signal<Set<number>>(new Set());
  readonly savingSubjects = signal(false);
  readonly coreSubjects = computed(() => (this.map()?.subjects ?? []).filter((s) => s.isCore));
  readonly otherSubjects = computed(() => (this.map()?.subjects ?? []).filter((s) => !s.isCore));
  readonly topics = computed(() => (this.map()?.topics ?? []).filter((t) => t.subjectId === this.subjectId()));
  readonly started = computed(() => (this.map()?.topics ?? []).some((t) => t.level !== 'NotStarted'));
  readonly movedUp = computed(
    () => (this.map()?.topics ?? []).filter((t) => t.previousLevel !== null && levelRank(t.level) > levelRank(t.previousLevel)).length,
  );
  readonly next = computed(() => this.map()?.next ?? null);
  readonly hasNext = computed(() => {
    const n = this.next();
    return !!(n?.focus || n?.stretch || n?.keep);
  });

  readonly trendOf = trendOf;
  readonly practiceQuery = practiceQuery;
  readonly levelRank = levelRank;

  ngOnInit(): void {
    this.entitlements
      .load()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.allowed()) this.load();
      });
  }

  load(): void {
    this.loading.set(true);
    this.error.set(false);
    this.api
      .getMyProgressMap()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (map) => {
          this.map.set(map);
          this.loading.set(false);
          // Issue #1452: "Gelişimim" widget'ı.
          this.widget.publish({ progress: progressPart(map) }, this.transloco.getActiveLang());
        },
        error: () => {
          this.error.set(true);
          this.loading.set(false);
        },
      });
  }

  pickSubject(id: number): void {
    this.selectedSubjectId.set(id);
  }

  editSubjects(): void {
    this.draftFollowed.set(new Set(this.followedSubjects().map((s) => s.id)));
    this.editingSubjects.set(true);
  }

  toggleDraft(id: number, checked: boolean): void {
    this.draftFollowed.update((set) => {
      const next = new Set(set);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /** Seçimi kaydeder; `reset` varsayılana (ana dersler + soru çözülenler) döndürür. */
  saveSubjects(reset = false): void {
    this.savingSubjects.set(true);
    this.api
      .setFollowedSubjects(reset ? [] : [...this.draftFollowed()])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (map) => {
          this.map.set(map);
          this.editingSubjects.set(false);
          this.savingSubjects.set(false);
        },
        error: () => this.savingSubjects.set(false),
      });
  }

  /** Dört parçalı seviye çubuğunda dolu parça sayısı (Denedi 1 … Usta 4). */
  filled(level: ProgressLevel): number[] {
    return [1, 2, 3, 4].map((i) => (i <= levelRank(level) ? 1 : 0));
  }
}
