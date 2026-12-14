import { ProgressLevel } from './progress-map.model';

/** Issue #1451: `WeekSummaryDto` — geçen haftanın özeti. */
export interface WeekSummary {
  /** Pazartesi, `yyyy-MM-dd`. */
  weekStart: string;
  answered: number;
  correct: number;
  studiedDays: number;
  streakWeeks: number;
  mostImproved: { topicId: number; topicName: string; subjectName: string; fromPct: number; toPct: number } | null;
  levelUps: { topicId: number; topicName: string; subjectName: string; from: ProgressLevel; to: ProgressLevel }[];
}
