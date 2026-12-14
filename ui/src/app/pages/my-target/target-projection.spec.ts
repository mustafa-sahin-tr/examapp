import { describe, expect, it } from 'vitest';
import { projectTarget } from './target-projection';

const at = (week: number, score: number, id = week) => ({ id, name: `D${id}`, finishedAt: new Date(Date.UTC(2026, 8, 1) + week * 7 * 86400000).toISOString(), score });

describe('projectTarget (#1449)', () => {
  it('needsThreeDatedPointsOverAWeek', () => {
    expect(projectTarget([at(0, 380), at(2, 390)], 430)).toBeNull();
    expect(projectTarget([at(0, 380), at(0, 385), at(0, 390)], 430)).toBeNull();
  });

  it('steadyRise_GivesWeeklyGainProjectionAndWeeksToTarget', () => {
    const p = projectTarget([at(0, 380), at(2, 384), at(4, 388), at(6, 392)], 430)!;
    expect(p.weeklyGain).toBe(2);
    expect(p.projected).toBe(408);
    expect(p.weeksToTarget).toBe(19); // (430 − 392) / 2
    expect(p.neededWeeklyGain).toBe(4.8);
  });

  it('fallingOrReached_NoWeeksToTarget', () => {
    const falling = projectTarget([at(0, 400), at(2, 395), at(4, 390)], 430)!;
    expect(falling.weeklyGain).toBeLessThan(0);
    expect(falling.weeksToTarget).toBeNull();
    const reached = projectTarget([at(0, 420), at(2, 430), at(4, 440)], 430)!;
    expect(reached.weeksToTarget).toBeNull();
    expect(reached.neededWeeklyGain).toBeNull();
  });

  it('veryFar_IsNotPromised', () => {
    expect(projectTarget([at(0, 300), at(2, 300.2), at(4, 300.4)], 430)!.weeksToTarget).toBeNull();
  });

  it('usesOnlyTheLastSix', () => {
    const p = projectTarget([at(0, 100), at(1, 100), at(2, 380), at(3, 381), at(4, 382), at(5, 383), at(6, 384), at(7, 385)], null)!;
    expect(p.weeklyGain).toBe(1);
  });
});
