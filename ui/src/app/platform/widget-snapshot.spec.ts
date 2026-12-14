import { describe, expect, it } from 'vitest';
import { ProgressMap, ProgressMapTopic } from '../models/progress-map.model';
import { TodayItem } from '../pages/today/today-items';
import { widgetLinkPath } from './tablet-login-flow.service';
import { progressPart, streakPart, todayPart } from './widget-snapshot';

const item = (over: Partial<TodayItem>): TodayItem => ({
  key: 'a', kind: 'assignment', title: 'Kesirler testi', detailKey: 'detail.dueTomorrow', detailParams: { teacher: 'Elif' },
  done: false, urgent: true, minutes: 25, route: '/test/1', ...over,
});
const topic = (over: Partial<ProgressMapTopic>): ProgressMapTopic => ({
  topicId: 1, topicName: 'T', subjectId: 1, subjectName: 'Matematik', level: 'Familiar', previousLevel: 'Familiar', answered: 10,
  accuracyPct: 60, recentWrong: 0, lastAnsweredAt: null, daysSinceLast: 1, ...over,
});

describe('widget snapshot (#1452)', () => {
  it('todayPart_TranslatesTheNextOpenItem', () => {
    const t = (key: string, params?: Record<string, unknown>) => `${key}${params ? JSON.stringify(params) : ''}`;
    const part = todayPart([item({ key: 'd', done: true }), item({}), item({ key: 'f', kind: 'flashcards', title: '', titleKey: 'name.flashcards', minutes: 3 })], t)!;

    expect([part.open, part.done, part.minutes]).toEqual([2, 1, 28]);
    expect(part.next).toEqual({ kind: 'kind.assignment', title: 'Kesirler testi', detail: 'detail.dueTomorrow{"teacher":"Elif"}' });
    expect(todayPart([], t)!.next).toBeNull();
  });

  it('streakPart_MapsDaysAndToday', () => {
    expect(streakPart(null)).toBeNull();
    const days = Array.from({ length: 7 }, (_, i) => ({ day: '', studied: i < 2, isToday: i === 2, isFuture: i > 2 }));
    expect(streakPart({ goalDays: 4, streakWeeks: 3, bestWeeks: 5, freezesAvailable: 1, lastWeekFrozen: false,
      thisWeek: { weekStart: '', studiedDays: 2, met: false, days } })).toEqual({ weeks: 3, studied: 2, goal: 4, days: [true, true, false, false, false, false, false], todayIndex: 2, freezes: 1 });
  });

  it('progressPart_MovedUpFirstAndFocus', () => {
    const map: ProgressMap = {
      gradeId: 5, subjects: [], followCustomized: false,
      topics: [
        topic({ topicName: 'Sabit', level: 'Proficient', previousLevel: 'Proficient' }),
        topic({ topicName: 'Düşen', level: 'Attempted', previousLevel: 'Familiar' }),
        topic({ topicName: 'Yükselen', level: 'Mastered', previousLevel: 'Proficient' }),
        topic({ topicName: 'Başlamadı', level: 'NotStarted', previousLevel: null }),
      ],
      next: { focus: topic({ topicName: 'Kesirler' }), stretch: null, keep: null },
    };
    const part = progressPart(map)!;
    expect(part.movedUp).toBe(1);
    expect(part.topics.map((t) => [t.name, t.trend])).toEqual([['Yükselen', 'up'], ['Düşen', 'down'], ['Sabit', 'same']]);
    expect(part.focus).toEqual({ topic: 'Kesirler', subject: 'Matematik' });
  });

  it('widgetLinkPath_OnlyKnownScreens', () => {
    expect(widgetLinkPath('com.mtafasahin.hedefokul://open/today')).toBe('/today');
    expect(widgetLinkPath('com.mtafasahin.hedefokul://open/progress/')).toBe('/progress');
    expect(widgetLinkPath('com.mtafasahin.hedefokul://open/admin')).toBeNull();
    expect(widgetLinkPath('com.mtafasahin.hedefokul:/oauth/callback?code=x')).toBeNull();
    expect(widgetLinkPath('https://evil.example/open/today')).toBeNull();
  });
});
