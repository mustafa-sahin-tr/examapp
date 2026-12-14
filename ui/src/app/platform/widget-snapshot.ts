import { ProgressMap, levelRank } from '../models/progress-map.model';
import { WeeklyStreak } from '../models/weekly-streak.model';
import { TodayItem } from '../pages/today/today-items';

/** Issue #1452: the home screen widgets' data; same shape as `WidgetSnapshot` in `HedefOkulWidget.swift`. */
export interface WidgetSnapshot {
  v: 1;
  updatedAt: string;
  lang: string;
  today: { open: number; done: number; minutes: number; next: { kind: string; title: string; detail: string } | null } | null;
  streak: { weeks: number; studied: number; goal: number; days: boolean[]; todayIndex: number; freezes: number } | null;
  progress: { movedUp: number; topics: { name: string; level: string; trend: 'up' | 'down' | 'same' }[]; focus: { topic: string; subject: string } | null } | null;
}

/** Translates a Today page key (`today.*` scope) with parameters. */
export type Translate = (key: string, params?: Record<string, unknown>) => string;

/** Today list → widget part; texts are translated here because the widget has no dictionary. */
export function todayPart(items: TodayItem[], translate: Translate): WidgetSnapshot['today'] {
  const open = items.filter((i) => !i.done);
  const next = open[0] ?? null;
  return {
    open: open.length,
    done: items.length - open.length,
    minutes: open.reduce((sum, i) => sum + (i.minutes ?? 0), 0),
    next: next
      ? {
          kind: translate(`kind.${next.kind}`),
          title: next.title || translate(next.titleKey ?? ''),
          detail: translate(next.detailKey, next.detailParams),
        }
      : null,
  };
}

export function streakPart(streak: WeeklyStreak | null): WidgetSnapshot['streak'] {
  if (!streak) return null;
  return {
    weeks: streak.streakWeeks,
    studied: streak.thisWeek.studiedDays,
    goal: streak.goalDays,
    days: streak.thisWeek.days.map((d) => d.studied),
    todayIndex: Math.max(0, streak.thisWeek.days.findIndex((d) => d.isToday)),
    freezes: streak.freezesAvailable,
  };
}

/** Topics that moved first (up, then down), then the focus card; at most four rows. */
export function progressPart(map: ProgressMap): WidgetSnapshot['progress'] {
  const trendOf = (t: ProgressMap['topics'][number]): 'up' | 'down' | 'same' =>
    t.previousLevel === null ? 'same' : levelRank(t.level) > levelRank(t.previousLevel) ? 'up' : levelRank(t.level) < levelRank(t.previousLevel) ? 'down' : 'same';
  const started = map.topics.filter((t) => t.level !== 'NotStarted');
  const order = { up: 0, down: 1, same: 2 } as const;
  const topics = started
    .map((t) => ({ name: t.topicName, level: t.level, trend: trendOf(t) }))
    .sort((a, b) => order[a.trend] - order[b.trend] || levelRank(b.level as never) - levelRank(a.level as never))
    .slice(0, 4);
  return {
    movedUp: started.filter((t) => trendOf(t) === 'up').length,
    topics,
    focus: map.next.focus ? { topic: map.next.focus.topicName, subject: map.next.focus.subjectName } : null,
  };
}
