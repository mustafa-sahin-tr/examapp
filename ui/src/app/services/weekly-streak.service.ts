import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { WeeklyStreak } from '../models/weekly-streak.model';
import { WeekSummary } from '../models/week-summary.model';

/** Issue #1450: öğrencinin haftalık serisi. */
@Injectable({ providedIn: 'root' })
export class WeeklyStreakService {
  private readonly http = inject(HttpClient);

  getMine(): Observable<WeeklyStreak> {
    return this.http.get<WeeklyStreak>('/api/exam/student/me/weekly-streak');
  }

  /** Issue #1451: geçen haftanın özeti (Haftam). */
  getLastWeek(): Observable<WeekSummary> {
    return this.http.get<WeekSummary>('/api/exam/student/me/week-summary');
  }
}
