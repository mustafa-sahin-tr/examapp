import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';

import { WeeklyStreak } from '../models/weekly-streak.model';
import { WeekSummary } from '../models/week-summary.model';
import { StudyIntention } from '../models/study-intention.model';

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

  /** Issue #1450: çalışma niyeti; yoksa null (204). */
  getIntention(): Observable<StudyIntention | null> {
    return this.http.get<StudyIntention | null>('/api/exam/student/me/study-intention').pipe(map((v) => v ?? null));
  }

  /** Issue #1450: niyeti yazar; hepsi boşsa siler ve null döner. */
  saveIntention(value: StudyIntention): Observable<StudyIntention | null> {
    return this.http.put<StudyIntention | null>('/api/exam/student/me/study-intention', value).pipe(map((v) => v ?? null));
  }
}
