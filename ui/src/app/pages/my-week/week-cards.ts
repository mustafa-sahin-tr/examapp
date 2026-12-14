import { WeekSummary } from '../../models/week-summary.model';

/** Issue #1451: bir hikâye kartı; metin şablonda çevrilir. */
export type WeekCard =
  | { kind: 'intro'; answered: number; correct: number; days: number }
  | { kind: 'quiet' }
  | { kind: 'improved'; topic: string; subject: string; from: number; to: number }
  | { kind: 'levelUps'; items: WeekSummary['levelUps'] }
  | { kind: 'streak'; weeks: number }
  | { kind: 'next' };

/** Kartlarda gösterilen en çok seviye atlama. */
export const MAX_LEVEL_UPS = 3;

/** Özetten kart sırası: giriş (ya da sessiz hafta), gelişim, seviye atlamalar, seri, kapanış. Boş olan kart çıkmaz. */
export function weekCards(summary: WeekSummary): WeekCard[] {
  if (summary.answered === 0) return [{ kind: 'quiet' }, { kind: 'next' }];
  const cards: WeekCard[] = [{ kind: 'intro', answered: summary.answered, correct: summary.correct, days: summary.studiedDays }];
  if (summary.mostImproved) {
    const m = summary.mostImproved;
    cards.push({ kind: 'improved', topic: m.topicName, subject: m.subjectName, from: m.fromPct, to: m.toPct });
  }
  if (summary.levelUps.length) cards.push({ kind: 'levelUps', items: summary.levelUps.slice(0, MAX_LEVEL_UPS) });
  if (summary.streakWeeks > 0) cards.push({ kind: 'streak', weeks: summary.streakWeeks });
  cards.push({ kind: 'next' });
  return cards;
}
