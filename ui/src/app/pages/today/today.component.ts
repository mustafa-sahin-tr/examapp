import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { Observable, catchError, forkJoin, of, switchMap } from 'rxjs';

import { AuthService } from '../../services/auth.service';
import { EntitlementStateService } from '../../services/entitlement-state.service';
import { FlashcardService } from '../../services/flashcard.service';
import { HomeworkService } from '../../services/homework.service';
import { PracticeService } from '../../services/practice.service';
import { ProgramService } from '../../services/program.service';
import { StudyPlanService } from '../../services/study-plan.service';
import { WeeklyStreakService } from '../../services/weekly-streak.service';
import { WeeklyStreak } from '../../models/weekly-streak.model';
import { TodayItem, TodaySources, buildTodayItems, remainingMinutes } from './today-items';

/** Bir kaynak yüklenemezse liste o kaynaksız çizilir; diğerleri etkilenmez. */
function orNull<T>(source: Observable<T>): Observable<T | null> {
  return source.pipe(catchError(() => of(null)));
}

/**
 * Issue #1450: bugünün işleri tek listede — ödevler, program dersleri ve çalışma sayfaları, haftalık görevler, günün soruları, bilgi
 * kartları. Ana sayfa da kalır. Planda olmayan kaynak (haftalık plan Pro, program ve kartlar çalışma araçları) hiç istenmez; böylece
 * yükseltme penceresi açılmaz.
 */
@Component({
  selector: 'app-today',
  standalone: true,
  imports: [RouterLink, MatButtonModule, MatIconModule, TranslocoDirective],
  providers: [provideTranslocoScope('today')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './today.component.html',
  styleUrl: './today.component.scss',
})
export class TodayComponent implements OnInit {
  private readonly homework = inject(HomeworkService);
  private readonly programs = inject(ProgramService);
  private readonly studyPlan = inject(StudyPlanService);
  private readonly practice = inject(PracticeService);
  private readonly flashcards = inject(FlashcardService);
  private readonly streakApi = inject(WeeklyStreakService);
  private readonly entitlements = inject(EntitlementStateService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  readonly items = signal<TodayItem[] | null>(null);
  /** Issue #1450 dilim 2: haftalık seri; yüklenemezse kutu çizilmez. */
  readonly streak = signal<WeeklyStreak | null>(null);
  readonly now = signal(new Date());

  readonly open = computed(() => (this.items() ?? []).filter((i) => !i.done));
  readonly done = computed(() => (this.items() ?? []).filter((i) => i.done));
  readonly minutes = computed(() => remainingMinutes(this.items() ?? []));
  readonly greetingKey = computed(() => {
    const hour = this.now().getHours();
    return hour < 12 ? 'greeting.morning' : hour < 18 ? 'greeting.afternoon' : 'greeting.evening';
  });
  /** Issue #1451: Pazartesi–Çarşamba geçen haftanın özeti öne çıkar. */
  readonly weekStoryFresh = computed(() => [1, 2, 3].includes(this.now().getDay()));
  readonly firstName = computed(() => (this.auth.user()?.fullName ?? '').trim().split(/\s+/)[0] ?? '');

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.items.set(null);
    this.entitlements
      .load()
      .pipe(
        switchMap(() => {
          const tools = this.entitlements.has('study-tools');
          const plan = this.entitlements.has('weekly-plan');
          return forkJoin({
            assignments: orNull(this.homework.myAssignments()),
            homework: orNull(this.homework.mine()),
            programs: tools ? orNull(this.programs.getMyPrograms()) : of(null),
            plan: plan ? orNull(this.studyPlan.current()) : of(null),
            daily: orNull(this.practice.getDailySet()),
            flashcards: tools ? orNull(this.flashcards.getDueSummary()) : of(null),
            streak: orNull(this.streakApi.getMine()),
          });
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((sources: TodaySources & { streak: WeeklyStreak | null }) => {
        const now = new Date();
        this.now.set(now);
        this.streak.set(sources.streak);
        this.items.set(buildTodayItems(sources, now));
      });
  }
}
