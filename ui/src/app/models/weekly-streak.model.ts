/** Issue #1450: `WeeklyStreakDto`. Hafta Pazartesi başlar; gün `yyyy-MM-dd`. */
export interface WeeklyStreak {
  goalDays: number;
  streakWeeks: number;
  bestWeeks: number;
  freezesAvailable: number;
  lastWeekFrozen: boolean;
  thisWeek: {
    weekStart: string;
    studiedDays: number;
    met: boolean;
    days: { day: string; studied: boolean; isToday: boolean; isFuture: boolean }[];
  };
}
