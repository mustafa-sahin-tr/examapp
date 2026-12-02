import { Test } from './test-instance';

/**
 * Progress badge of a started test / activity (issue #188; also the home "Continue" shelf, #1381):
 * (correct + wrong) / total questions, same as `worksheet-list-view-card`. No instance → null (no badge);
 * unknown total → 0.
 */
export function testProgressPercent(test: Test): number | null {
  const instance = test.instance;
  if (!instance) {
    return null;
  }
  const total = instance.totalQuestions || test.questionCount || 0;
  if (!total) {
    return 0;
  }
  const answered = (instance.correctAnswers ?? 0) + (instance.wrongAnswers ?? 0);
  return Math.min(100, Math.round((answered / total) * 100));
}
