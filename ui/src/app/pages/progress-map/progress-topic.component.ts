import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { catchError, forkJoin, of } from 'rxjs';

import { LearningOutcomeMastery, MasteryItem, MasteryRules } from '../../models/learning-outcome-mastery.model';
import { PROGRESS_LEVELS, ProgressLevel, ProgressMapTopic, levelRank } from '../../models/progress-map.model';
import { TopicProgressWeek } from '../../models/topic-performance.model';
import { EntitlementStateService } from '../../services/entitlement-state.service';
import { LearningOutcomeMasteryService } from '../../services/learning-outcome-mastery.service';
import { TopicPerformanceService } from '../../services/topic-performance.service';
import { PlanLockedCardComponent } from '../../shared/components/plan-locked-card/plan-locked-card.component';
import { practiceQuery } from './progress-map.component';

/** Konu ayrıntısında gösterilen hafta sayısı. */
export const TOPIC_WEEKS = 4;

/** Kazanımın seviyesi, haritadaki dilde: az soru ya da %50 altı "Denedi" (sunucunun konu kuralıyla aynı). */
export function outcomeLevel(item: MasteryItem): ProgressLevel {
  if (item.answered === 0) return 'NotStarted';
  if (item.answered < 3 || (item.accuracyPct ?? 0) < 50) return 'Attempted';
  return item.level === 'mastered' ? 'Mastered' : item.level === 'proficient' ? 'Proficient' : 'Familiar';
}

/** Bir üst seviye için ne gerektiği; en üstteyse null. */
export function nextLevelHint(level: ProgressLevel, rules: MasteryRules | null):
  | { key: 'toNext'; level: ProgressLevel; pct: number }
  | { key: 'toMastered'; pct: number; count: number }
  | { key: 'atTop' } {
  if (level === 'Mastered') return { key: 'atTop' };
  const proficient = rules?.proficientPct ?? 70;
  const mastered = rules?.masteredPct ?? 90;
  if (level === 'Proficient') return { key: 'toMastered', pct: mastered, count: rules?.masteredMinAnswers ?? 10 };
  if (level === 'Familiar') return { key: 'toNext', level: 'Proficient', pct: proficient };
  return { key: 'toNext', level: 'Familiar', pct: 50 };
}

/**
 * Issue #1447: haritada bir konuya dokununca. Seviye merdiveni, son 4 haftanın doğruluğu (#531), konunun kazanımları (#696) ve
 * eylemler (pratik, yanlışlar, bilgi kartları).
 */
@Component({
  selector: 'app-progress-topic',
  standalone: true,
  imports: [RouterLink, MatButtonModule, MatIconModule, TranslocoDirective, PlanLockedCardComponent],
  providers: [provideTranslocoScope('progress-map')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './progress-topic.component.html',
  styleUrl: './progress-map.component.scss',
})
export class ProgressTopicComponent implements OnInit {
  private readonly api = inject(TopicPerformanceService);
  private readonly mastery = inject(LearningOutcomeMasteryService);
  private readonly entitlements = inject(EntitlementStateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly topicId = Number(inject(ActivatedRoute).snapshot.paramMap.get('topicId'));

  readonly ladder = PROGRESS_LEVELS.filter((l) => l !== 'NotStarted');
  readonly allowed = computed(() => (this.entitlements.loaded() ? this.entitlements.has('analytics') : null));
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly topic = signal<ProgressMapTopic | null>(null);
  readonly notFound = signal(false);
  readonly weeks = signal<TopicProgressWeek[]>([]);
  readonly outcomes = signal<MasteryItem[]>([]);
  readonly rules = signal<MasteryRules | null>(null);

  readonly hint = computed(() => {
    const t = this.topic();
    return t ? nextLevelHint(t.level, this.rules()) : null;
  });
  readonly maxWeek = computed(() => Math.max(100, ...this.weeks().map((w) => w.accuracyPct ?? 0)));

  readonly levelRank = levelRank;
  readonly outcomeLevel = outcomeLevel;
  readonly practiceQuery = practiceQuery;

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
    forkJoin({
      map: this.api.getMyProgressMap(),
      timeline: this.api.getMyTimeline(this.topicId, TOPIC_WEEKS).pipe(catchError(() => of(null))),
      mastery: this.mastery.getMine().pipe(catchError(() => of(null as LearningOutcomeMastery | null))),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ map, timeline, mastery }) => {
          const topic = map.topics.find((t) => t.topicId === this.topicId) ?? null;
          this.topic.set(topic);
          this.notFound.set(topic === null);
          this.weeks.set(timeline?.weeks ?? []);
          this.outcomes.set((mastery?.items ?? []).filter((i) => i.kind === 'outcome' && i.topicId === this.topicId && i.answered > 0));
          this.rules.set(mastery?.rules ?? null);
          this.loading.set(false);
        },
        error: () => {
          this.error.set(true);
          this.loading.set(false);
        },
      });
  }

  /** Hafta çubuğunun yüksekliği (%). */
  barHeight(week: TopicProgressWeek): number {
    return week.accuracyPct === null ? 0 : Math.max(6, (week.accuracyPct / this.maxWeek()) * 100);
  }
}
