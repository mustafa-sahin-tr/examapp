import { TargetProgressPoint } from '../public/score-calculator/target-gap';

/** Issue #1449: eğilime bakılan en çok deneme. */
export const PROJECTION_WINDOW = 6;
/** Eğilim için gereken en az deneme (tarihli). */
export const PROJECTION_MIN_POINTS = 3;
/** Grafikteki kesikli çizginin ucu: bugünden bu kadar hafta sonra. */
export const PROJECTION_WEEKS = 8;
/** "Bu hızla hedefe" yalnız bu kadar haftadan kısa sürecekse söylenir; daha uzunu yanıltıcı kesinlik olur. */
export const MAX_WEEKS_TO_TARGET = 52;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Issue #1449: öğrencinin kendi deneme puanlarından eğilim. */
export interface TargetProjection {
  /** Haftalık ortalama puan değişimi (en küçük kareler eğimi × 7). */
  weeklyGain: number;
  /** {@link PROJECTION_WEEKS} hafta sonraki tahmini puan (0–max arası kırpılır). */
  projected: number;
  /** Bu hızla hedefe kaç hafta; hedef yoksa, ulaşıldıysa, hız ≤ 0 ya da çok uzaksa null. */
  weeksToTarget: number | null;
  /** Hedefe {@link PROJECTION_WEEKS} haftada yetişmek için gereken haftalık artış; hedef yoksa ya da ulaşıldıysa null. */
  neededWeeklyGain: number | null;
}

/**
 * Son {@link PROJECTION_WINDOW} tarihli denemenin puanına doğrusal eğilim (en küçük kareler, x = gün). En az
 * {@link PROJECTION_MIN_POINTS} deneme ve en az bir haftalık aralık yoksa null: iki noktadan eğilim söylenmez.
 */
export function projectTarget(points: TargetProgressPoint[], target: number | null, maxScore = 500): TargetProjection | null {
  const dated = points
    .filter((p) => p.finishedAt)
    .map((p) => ({ t: Date.parse(p.finishedAt!) / DAY_MS, score: p.score }))
    .filter((p) => Number.isFinite(p.t))
    .slice(-PROJECTION_WINDOW);
  if (dated.length < PROJECTION_MIN_POINTS) return null;
  const span = dated[dated.length - 1].t - dated[0].t;
  if (span < 7) return null;

  const n = dated.length;
  const meanT = dated.reduce((s, p) => s + p.t, 0) / n;
  const meanY = dated.reduce((s, p) => s + p.score, 0) / n;
  const slopePerDay =
    dated.reduce((s, p) => s + (p.t - meanT) * (p.score - meanY), 0) / dated.reduce((s, p) => s + (p.t - meanT) ** 2, 0);
  const weeklyGain = round1(slopePerDay * 7);
  const last = dated[dated.length - 1].score;
  const projected = round1(Math.min(maxScore, Math.max(0, last + weeklyGain * PROJECTION_WEEKS)));

  let weeksToTarget: number | null = null;
  let neededWeeklyGain: number | null = null;
  if (target !== null && last < target) {
    neededWeeklyGain = round1((target - last) / PROJECTION_WEEKS);
    if (weeklyGain > 0) {
      const weeks = Math.ceil((target - last) / weeklyGain);
      weeksToTarget = weeks <= MAX_WEEKS_TO_TARGET ? weeks : null;
    }
  }
  return { weeklyGain, projected, weeksToTarget, neededWeeklyGain };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
