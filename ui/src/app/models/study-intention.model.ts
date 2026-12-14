/** Issue #1450: `StudyIntentionDto` — ne zaman, nerede, engel ve "o zaman" planı. */
export interface StudyIntention {
  when: string | null;
  where: string | null;
  obstacle: string | null;
  then: string | null;
  updatedAtUtc?: string | null;
}

export const INTENTION_MAX = { when: 80, where: 80, obstacle: 120, then: 200 } as const;
