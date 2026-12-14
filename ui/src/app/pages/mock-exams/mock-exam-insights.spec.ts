import { describe, expect, it } from 'vitest';
import { MockExamResult } from '../../services/mock-exam.service';
import { isPersonalBest, lostNetByTopic, sparklinePath, totalDelta, wrongCost } from './mock-exam-insights';

const base: MockExamResult = {
  id: 2, name: 'D2', templateName: 'LGS', wrongAnswersPerCorrect: 3, complete: true, correct: 10, wrong: 6, blank: 4, net: 8, sections: [],
};

describe('mock exam insights (#1446)', () => {
  it('lostNetByTopic_WrongCostsOneAndAThird_BlankCostsOne_TopThree', () => {
    const q = (topicId: number | null, outcome: 'correct' | 'wrong' | 'blank') =>
      ({ groupName: null, sectionName: 'S', number: 1, outcome, stats: null, topicId, topicName: `T${topicId}`, subjectId: 1 });
    const lost = lostNetByTopic({
      ...base,
      questions: [q(1, 'wrong'), q(1, 'wrong'), q(2, 'blank'), q(2, 'blank'), q(3, 'wrong'), q(4, 'blank'), q(null, 'wrong'), q(5, 'correct')],
    });
    expect(lost.map((t) => [t.topicId, t.lostNet])).toEqual([[1, 2.67], [2, 2], [3, 1.33]]);
  });

  it('noPenalty_WrongCostsOne', () => {
    const lost = lostNetByTopic({ ...base, wrongAnswersPerCorrect: 0, questions: [{ groupName: null, sectionName: 'S', number: 1, outcome: 'wrong', stats: null, topicId: 1, topicName: 'A', subjectId: 1 }] });
    expect(lost[0].lostNet).toBe(1);
    expect(wrongCost({ ...base, wrongAnswersPerCorrect: 0 })).toBe(0);
  });

  it('totalDeltaAndBest', () => {
    expect(totalDelta(base)).toBeNull();
    const withHistory = { ...base, previous: { id: 1, name: 'D1', finishedAt: '', net: 9.33, sections: [] }, history: [{ id: 1, name: 'D1', finishedAt: '', net: 9.33 }, { id: 2, name: 'D2', finishedAt: '', net: 8 }] };
    expect(totalDelta(withHistory)).toBe(-1.33);
    expect(isPersonalBest(withHistory)).toBe(false);
    expect(isPersonalBest({ ...withHistory, net: 10 })).toBe(true);
    expect(isPersonalBest({ ...base, history: [{ id: 2, name: 'D2', finishedAt: '', net: 8 }] })).toBe(false);
  });

  it('sparklinePath_NeedsTwoPoints_LastPointIsHighestWhenRising', () => {
    expect(sparklinePath([5])).toBeNull();
    const line = sparklinePath([1, 2, 3])!;
    expect(line.d.startsWith('M4 36')).toBe(true);
    expect([line.lastX, line.lastY]).toEqual([116, 4]);
  });
});
