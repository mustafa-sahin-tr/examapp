import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';

import progressTr from '../../../../public/i18n/progress-map/tr.json';
import { ProgressMap, ProgressMapTopic } from '../../models/progress-map.model';
import { EntitlementStateService } from '../../services/entitlement-state.service';
import { TopicPerformanceService } from '../../services/topic-performance.service';
import { translocoTestingModule } from '../../shared/testing/transloco-testing';
import { ProgressMapComponent, trendOf } from './progress-map.component';

const topic = (over: Partial<ProgressMapTopic>): ProgressMapTopic => ({
  topicId: 1, topicName: 'Kesirler', subjectId: 10, subjectName: 'Matematik', level: 'Familiar', previousLevel: 'Familiar',
  answered: 12, accuracyPct: 60, recentWrong: 0, lastAnsweredAt: null, daysSinceLast: 1, ...over,
});

const MAP: ProgressMap = {
  gradeId: 5,
  subjects: [
    { id: 20, name: 'Fen', isCore: true, hasAnswers: false, followed: true },
    { id: 10, name: 'Matematik', isCore: true, hasAnswers: true, followed: true },
    { id: 30, name: 'Bağlama', isCore: false, hasAnswers: false, followed: false },
  ],
  followCustomized: false,
  topics: [
    topic({ topicId: 1, topicName: 'Kesirler', level: 'Familiar', previousLevel: 'Attempted', recentWrong: 2 }),
    topic({ topicId: 2, topicName: 'Açılar', level: 'Proficient', previousLevel: 'Proficient' }),
    topic({ topicId: 3, topicName: 'Işık', subjectId: 20, subjectName: 'Fen', level: 'NotStarted', previousLevel: null, answered: 0 }),
  ],
  next: { focus: null, stretch: null, keep: null },
};
MAP.next.focus = MAP.topics[0];

describe('ProgressMapComponent (#1447)', () => {
  let fixture: ComponentFixture<ProgressMapComponent>;
  const getMyProgressMap = vi.fn();
  const setFollowedSubjects = vi.fn();
  let analytics = true;

  function render(): HTMLElement {
    TestBed.configureTestingModule({
      imports: [ProgressMapComponent, translocoTestingModule({ langs: { 'progress-map/tr': progressTr } })],
      providers: [
        provideRouter([]),
        { provide: TopicPerformanceService, useValue: { getMyProgressMap, setFollowedSubjects } },
        { provide: EntitlementStateService, useValue: { load: () => of(null), loaded: () => true, has: () => analytics, plan: () => null } },
      ],
    });
    fixture = TestBed.createComponent(ProgressMapComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    analytics = true;
    getMyProgressMap.mockReset().mockReturnValue(of(MAP));
  });

  it('followedSubjectsOnly_RecentlyStudiedFirst_TilesShowLevelAndTrend', () => {
    const el = render();

    const tabs = Array.from(el.querySelectorAll('.pm__subject')).map((b) => b.textContent?.trim());
    expect(tabs).toEqual(['Fen', 'Matematik']); // Bağlama takipte değil
    // İlk açılan sekme en son çalışılan ders (Matematik).
    const math = Array.from(el.querySelectorAll('[data-testid="pm-topics"] .pm__tile'));
    expect(math.map((t) => t.querySelector('.pm__tile-name')?.textContent?.trim())).toEqual(['Kesirler', 'Açılar']);
    expect(math[0].getAttribute('href')).toBe('/progress/topic/1');
    expect(math[0].querySelector('.pm__pill')?.textContent?.trim()).toBe('Tanıdık');
    expect(math[0].querySelectorAll('.pm__bar--on')).toHaveLength(2);
    expect(math[0].querySelector('.pm__trend')?.textContent).toContain('Geçen hafta Denedi');
    fixture.componentInstance.pickSubject(20);
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-testid="pm-topics"] .pm__tile')).toHaveLength(1);
  });

  it('editSubjects_SavesTheChoiceAndShowsOnlyThose', () => {
    const el = render();
    setFollowedSubjects.mockReturnValue(of({ ...MAP, followCustomized: true, subjects: MAP.subjects.map((s) => ({ ...s, followed: s.id !== 20 })) }));

    (el.querySelector('[data-testid="pm-edit-subjects"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="pm-follow"]')?.textContent).toContain('Ana dersler');
    const c = fixture.componentInstance;
    c.toggleDraft(20, false);
    c.toggleDraft(30, true);
    c.saveSubjects();
    fixture.detectChanges();

    expect(setFollowedSubjects).toHaveBeenCalledWith([10, 30]);
    expect(Array.from(el.querySelectorAll('.pm__subject')).map((b) => b.textContent?.trim())).toEqual(['Matematik', 'Bağlama']);
    expect(el.querySelector('[data-testid="pm-follow"]')).toBeNull();
  });

  it('nextCards_FocusLinksToPracticeAndSummaryCountsMovedUp', () => {
    const el = render();

    const focus = el.querySelector('[data-testid="pm-next-focus"]')!;
    expect(focus.getAttribute('href')).toBe('/practice?subjectId=10&topicId=1');
    expect(focus.textContent).toContain('Son 4 haftada 2 yanlış');
    expect(el.querySelector('[data-testid="pm-next-stretch"]')).toBeNull();
    expect(el.querySelector('[data-testid="pm-summary"]')?.textContent).toContain('Bu hafta 1 konu seviye atladı.');
  });

  it('nothingAnswered_ShowsPlacementEmptyState', () => {
    getMyProgressMap.mockReturnValue(of({ ...MAP, topics: [MAP.topics[2]], next: { focus: null, stretch: null, keep: null } }));
    const el = render();

    const empty = el.querySelector('[data-testid="pm-empty"]')!;
    expect(empty.textContent).toContain(progressTr.empty.title);
    expect(empty.querySelector('a')?.getAttribute('href')).toBe('/placement');
  });

  it('withoutAnalytics_ShowsPlanLockAndDoesNotCallTheApi', () => {
    analytics = false;
    const el = render();

    expect(el.querySelector('app-plan-locked-card')).not.toBeNull();
    expect(getMyProgressMap).not.toHaveBeenCalled();
  });

  it('loadError_ShowsRetry', () => {
    getMyProgressMap.mockReturnValue(throwError(() => new Error('x')));
    const el = render();

    expect(el.querySelector('[role="alert"]')?.textContent).toContain(progressTr.error);
  });

  it('trendOf_CoversEachCase', () => {
    expect(trendOf(topic({ level: 'NotStarted' }))).toEqual({ kind: 'none' });
    expect(trendOf(topic({ previousLevel: null }))).toEqual({ kind: 'new' });
    expect(trendOf(topic({ level: 'Proficient', previousLevel: 'Familiar' }))).toEqual({ kind: 'up', previous: 'Familiar' });
    expect(trendOf(topic({ level: 'Attempted', previousLevel: 'Familiar' }))).toEqual({ kind: 'down', previous: 'Familiar' });
    expect(trendOf(topic({ daysSinceLast: 12 }))).toEqual({ kind: 'stale', days: 12 });
    expect(trendOf(topic({}))).toEqual({ kind: 'steady', count: 12 });
  });
});
