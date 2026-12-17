import { Injectable, inject } from '@angular/core';
import { Observable, catchError, forkJoin, map, of, switchMap } from 'rxjs';

import { EntitlementStateService } from '../../services/entitlement-state.service';
import { FlashcardService } from '../../services/flashcard.service';
import { HomeworkService } from '../../services/homework.service';
import { PracticeService } from '../../services/practice.service';
import { ProgramService } from '../../services/program.service';
import { StudyPlanService } from '../../services/study-plan.service';
import { WeeklyStreakService } from '../../services/weekly-streak.service';
import { WeeklyStreak } from '../../models/weekly-streak.model';
import { StudyIntention } from '../../models/study-intention.model';
import { TodayItem, buildTodayItems } from './today-items';

/** Bir kaynak yüklenemezse liste o kaynaksız çizilir; diğerleri etkilenmez. */
function orNull<T>(source: Observable<T>): Observable<T | null> {
  return source.pipe(catchError(() => of(null)));
}

export interface TodayData {
  now: Date;
  items: TodayItem[];
  streak: WeeklyStreak | null;
  intention: StudyIntention | null;
}

/**
 * Issue #1450: Bugün listesinin kaynakları. Planda olmayan kaynak (haftalık plan Pro, program ve kartlar çalışma araçları) hiç
 * istenmez; böylece yükseltme penceresi açılmaz. Issue #1462: tablet uygulaması açılınca widget ve hatırlatma da bunu kullanır.
 */
@Injectable({ providedIn: 'root' })
export class TodayDataService {
  private readonly homework = inject(HomeworkService);
  private readonly programs = inject(ProgramService);
  private readonly studyPlan = inject(StudyPlanService);
  private readonly practice = inject(PracticeService);
  private readonly flashcards = inject(FlashcardService);
  private readonly streakApi = inject(WeeklyStreakService);
  private readonly entitlements = inject(EntitlementStateService);

  load(withIntention = true): Observable<TodayData> {
    return this.entitlements.load().pipe(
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
          intention: withIntention ? orNull(this.streakApi.getIntention()) : of(null),
        });
      }),
      map((sources) => {
        const now = new Date();
        return { now, items: buildTodayItems(sources, now), streak: sources.streak, intention: sources.intention };
      }),
    );
  }
}
