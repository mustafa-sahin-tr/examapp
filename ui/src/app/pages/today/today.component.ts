import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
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
import { INTENTION_MAX, StudyIntention } from '../../models/study-intention.model';
import { FocusTimerComponent } from './focus-timer.component';
import { TodayItem, TodaySources, buildTodayItems, remainingMinutes } from './today-items';
import { TranslocoService } from '@jsverse/transloco';
import { WidgetSnapshotService } from '../../platform/widget-snapshot.service';
import { streakPart, todayPart } from '../../platform/widget-snapshot';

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
  imports: [FormsModule, RouterLink, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslocoDirective, FocusTimerComponent],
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
  private readonly transloco = inject(TranslocoService);
  private readonly widget = inject(WidgetSnapshotService);

  readonly items = signal<TodayItem[] | null>(null);
  /** Issue #1450 dilim 2: haftalık seri; yüklenemezse kutu çizilmez. */
  readonly streak = signal<WeeklyStreak | null>(null);

  /** Issue #1450 dilim 3: çalışma niyeti (ne zaman, nerede, engel, o zaman). */
  readonly intention = signal<StudyIntention | null>(null);
  readonly editingIntention = signal(false);
  readonly savingIntention = signal(false);
  readonly intentionError = signal(false);
  readonly draft = signal<StudyIntention>({ when: '', where: '', obstacle: '', then: '' });
  readonly max = INTENTION_MAX;
  /** Issue #1450 dilim 3: odak modu açık mı. */
  readonly focusOpen = signal(false);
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
            intention: orNull(this.streakApi.getIntention()),
          });
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((sources: TodaySources & { streak: WeeklyStreak | null; intention: StudyIntention | null }) => {
        const now = new Date();
        this.now.set(now);
        this.streak.set(sources.streak);
        this.intention.set(sources.intention);
        const items = buildTodayItems(sources, now);
        this.items.set(items);
        // Issue #1452: iOS ana ekran widget'ları bu listeden beslenir (yalnız tablet uygulamasında).
        this.widget.publish(
          {
            today: todayPart(items, (key, params) => this.transloco.translate(`today.${key}`, params)),
            streak: streakPart(sources.streak),
          },
          this.transloco.getActiveLang(),
        );
      });
  }

  editIntention(): void {
    const current = this.intention();
    this.draft.set({ when: current?.when ?? '', where: current?.where ?? '', obstacle: current?.obstacle ?? '', then: current?.then ?? '' });
    this.intentionError.set(false);
    this.editingIntention.set(true);
  }

  setDraft(field: keyof StudyIntention, value: string): void {
    this.draft.update((d) => ({ ...d, [field]: value }));
  }

  saveIntention(): void {
    this.savingIntention.set(true);
    this.intentionError.set(false);
    this.streakApi
      .saveIntention(this.draft())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (saved) => {
          this.intention.set(saved);
          this.editingIntention.set(false);
          this.savingIntention.set(false);
        },
        error: () => {
          this.intentionError.set(true);
          this.savingIntention.set(false);
        },
      });
  }
}
