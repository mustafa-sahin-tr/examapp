import { describe, expect, it } from 'vitest';
import { StudentAssignmentHomework, StudentHomework } from '../../services/homework.service';
import { TodaySources, buildTodayItems, daysFrom, remainingMinutes } from './today-items';

const NOW = new Date(2026, 11, 14, 17, 0); // 14 Aralık 2026, 17:00 yerel
const iso = (days: number, hour = 12) => new Date(2026, 11, 14 + days, hour).toISOString();

const assignment = (over: Partial<StudentAssignmentHomework>): StudentAssignmentHomework => ({
  assignmentId: 1, worksheetId: 10, worksheetName: 'Kesirler testi', worksheetKind: 'Test', subjectName: 'Matematik', teacherName: 'Elif',
  dueAt: iso(1), status: 'Pending', inProgress: false, completedAt: null, ...over,
});
const homework = (over: Partial<StudentHomework>): StudentHomework => ({
  id: 2, subjectName: 'Fen', bookName: 'Fasikül 2', pages: '10-12', note: null, dueDate: '2026-12-14', createdAt: iso(-3), teacherName: 'Ali',
  studentDoneAt: null, teacherStatus: null, teacherNote: null, isOverdue: false, ...over,
});
const empty: TodaySources = { assignments: null, homework: null, programs: null, plan: null, daily: null, flashcards: null };

describe('buildTodayItems (#1450)', () => {
  it('daysFrom_UsesLocalCalendarDays', () => {
    expect(daysFrom('2026-12-14', NOW)).toBe(0);
    expect(daysFrom(iso(1, 1), NOW)).toBe(1);
    expect(daysFrom(iso(-2), NOW)).toBe(-2);
  });

  it('homework_DueTodayOrTomorrowOrOverdue_IsListedUrgentFirst', () => {
    const items = buildTodayItems({
      ...empty,
      assignments: [
        assignment({ assignmentId: 1, dueAt: iso(1) }),
        assignment({ assignmentId: 2, dueAt: iso(5) }), // uzak: yok
        assignment({ assignmentId: 3, dueAt: iso(-1), status: 'Overdue' }),
        assignment({ assignmentId: 4, status: 'Completed', completedAt: iso(0) }), // bugün bitti
        assignment({ assignmentId: 5, status: 'Completed', completedAt: iso(-2) }), // eskiden bitti: yok
      ],
      homework: [homework({}), homework({ id: 3, dueDate: '2026-12-20' })],
      daily: { date: '2026-12-14', status: 'NotStarted', total: 10, targetCount: 10, answered: 0, correct: 0, wrong: 0, skipped: 0, sessionId: null, scope: null },
    }, NOW);

    expect(items.map((i) => i.key)).toEqual(['a1', 'a3', 'h2', 'daily', 'a4']);
    expect(items.find((i) => i.key === 'a3')!.detailKey).toBe('detail.overdue');
    expect(items.find((i) => i.key === 'a1')!.detailKey).toBe('detail.dueTomorrow');
    expect(items.find((i) => i.key === 'a4')!.done).toBe(true);
    expect(items.find((i) => i.key === 'daily')!.queryParams).toEqual({ daily: 1 });
  });

  it('programSessionsToday_PlanTopTwo_FlashcardsDue_AndMinutes', () => {
    const items = buildTodayItems({
      ...empty,
      programs: [{
        id: 7, programName: 'LGS', isActive: true,
        schedules: [
          { id: 70, userProgramId: 7, scheduleDate: '2026-12-14T00:00:00', subjectId: 1, subjectName: 'Matematik', studyDurationMinutes: 40, questionCount: 20, isCompleted: false },
          { id: 71, userProgramId: 7, scheduleDate: '2026-12-15T00:00:00', subjectId: 2, subjectName: 'Fen', isCompleted: false },
        ],
        studyItemSchedules: [],
      } as never],
      plan: { weekStart: '2026-12-14', doneCount: 0, totalCount: 3, tasks: [
        { id: 1, kind: 'mistakes', title: null, subjectName: null, subjectId: null, topicId: null, worksheetId: null, mockExamId: null, dueAtUtc: null, done: false },
        { id: 2, kind: 'practiceTopic', title: 'Kesirler', subjectName: 'Matematik', subjectId: 1, topicId: 5, worksheetId: null, mockExamId: null, dueAtUtc: null, done: false },
        { id: 3, kind: 'flashcards', title: null, subjectName: null, subjectId: null, topicId: null, worksheetId: null, mockExamId: null, dueAtUtc: null, done: false },
      ] },
      flashcards: { count: 9, nextDueDay: null, nextDueCount: 0 },
    }, NOW);

    expect(items.map((i) => i.key)).toEqual(['p70', 't1', 't2', 'flashcards']);
    expect(items[0].route).toBe('/programs/7/detail');
    expect(items[2].queryParams).toEqual({ subjectId: 1, topicId: 5 });
    expect(items[1].titleKey).toBe('planKind.mistakes');
    expect(remainingMinutes(items)).toBe(40 + 3);
  });

  it('nothingToday_GivesEmptyList', () => {
    expect(buildTodayItems({ ...empty, flashcards: { count: 0, nextDueDay: null, nextDueCount: 0 } }, NOW)).toEqual([]);
  });
});
