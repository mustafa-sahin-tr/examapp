import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import progressTr from '../../../../public/i18n/progress-map/tr.json';
import { MasteryItem } from '../../models/learning-outcome-mastery.model';
import { ProgressMap } from '../../models/progress-map.model';
import { EntitlementStateService } from '../../services/entitlement-state.service';
import { LearningOutcomeMasteryService } from '../../services/learning-outcome-mastery.service';
import { TopicPerformanceService } from '../../services/topic-performance.service';
import { translocoTestingModule } from '../../shared/testing/transloco-testing';
import { ProgressTopicComponent, nextLevelHint, outcomeLevel } from './progress-topic.component';

const MAP: ProgressMap = {
  gradeId: 5,
  subjects: [{ id: 10, name: 'Matematik', isCore: true, hasAnswers: true, followed: true }],
  followCustomized: false,
  topics: [{
    topicId: 1, topicName: 'Kesirler', subjectId: 10, subjectName: 'Matematik', level: 'Familiar', previousLevel: 'Attempted',
    answered: 10, accuracyPct: 60, recentWrong: 2, lastAnsweredAt: null, daysSinceLast: 1,
  }],
  next: { focus: null, stretch: null, keep: null },
};

const outcome = (over: Partial<MasteryItem>): MasteryItem => ({
  kind: 'outcome', learningOutcomeId: 1, code: 'M.5.1.1', statement: 'Payda eşitleme', curriculumVersion: null, subjectId: 10, subjectName: 'Matematik',
  topicId: 1, topicName: 'Kesirler', subTopicId: null, subTopicName: null, level: 'familiar', isTentative: false, answered: 5, correct: 3, accuracyPct: 60, ...over,
});

function render(topicId = 1): HTMLElement {
  TestBed.configureTestingModule({
    imports: [ProgressTopicComponent, translocoTestingModule({ langs: { 'progress-map/tr': progressTr } })],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ topicId: String(topicId) }) } } },
      {
        provide: TopicPerformanceService,
        useValue: {
          getMyProgressMap: () => of(MAP),
          getMyTimeline: () => of({ topicId: 1, subTopicId: null, weeks: [
            { weekStart: '2026-11-23', answered: 5, correct: 2, accuracyPct: 40, lowSample: false },
            { weekStart: '2026-12-14', answered: 6, correct: 4, accuracyPct: 66.7, lowSample: false },
          ] }),
        },
      },
      {
        provide: LearningOutcomeMasteryService,
        useValue: { getMine: () => of({ to: '', unclassifiedCount: 0, rules: { recentAnswers: 20, proficientPct: 70, masteredPct: 90, masteredMinAnswers: 10, reliableMinAnswers: 5 },
          items: [outcome({}), outcome({ learningOutcomeId: 2, topicId: 99 }), outcome({ learningOutcomeId: 3, kind: 'subTopic' })] }) },
      },
      { provide: EntitlementStateService, useValue: { load: () => of(null), loaded: () => true, has: () => true, plan: () => null } },
    ],
  });
  const fixture = TestBed.createComponent(ProgressTopicComponent);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('ProgressTopicComponent (#1447)', () => {
  it('showsLadderWeeksOutcomesAndPracticeLink', () => {
    const el = render();

    expect(el.querySelector('h1')?.textContent).toContain('Kesirler');
    expect(el.querySelector('.pt__step--current')?.textContent).toContain('Tanıdık');
    expect(el.querySelectorAll('[data-testid="pt-weeks"] .pt__week')).toHaveLength(2);
    expect(el.querySelector('[data-testid="pt-hint"]')?.textContent).toContain('Yetkin için doğruluğunu %70');
    const outcomes = el.querySelectorAll('[data-testid="pt-outcomes"] li');
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].textContent).toContain('Payda eşitleme');
    expect(el.querySelector('[data-testid="pt-practice"]')?.getAttribute('href')).toBe('/practice?subjectId=10&topicId=1');
  });

  it('unknownTopic_SaysNotFound', () => {
    expect(render(42).querySelector('[data-testid="pt-not-found"]')).not.toBeNull();
  });

  it('outcomeLevelAndHint_FollowTheRules', () => {
    expect(outcomeLevel(outcome({ answered: 2, accuracyPct: 100, level: 'mastered' }))).toBe('Attempted');
    expect(outcomeLevel(outcome({ accuracyPct: 40 }))).toBe('Attempted');
    expect(outcomeLevel(outcome({ level: 'proficient', accuracyPct: 80 }))).toBe('Proficient');
    expect(nextLevelHint('Mastered', null)).toEqual({ key: 'atTop' });
    expect(nextLevelHint('Proficient', null)).toEqual({ key: 'toMastered', pct: 90, count: 10 });
    expect(nextLevelHint('Attempted', null)).toEqual({ key: 'toNext', level: 'Familiar', pct: 50 });
  });
});
