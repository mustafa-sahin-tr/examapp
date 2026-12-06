/**
 * Issue #1406: ready-made topic covers (AI illustrations from `tools/topic-covers`, `public/assets/images/topic-covers`).
 * `manifest.json` lists every cover; the API maps this environment's topic / subtopic ids to cover keys
 * (`GET /api/exam/topic-covers/map`, matched by MEB code). A test without its own image gets: subtopic cover → topic
 * cover → the subject's general cover → (no subject) a mixed-test cover; otherwise the caller falls back to the
 * subject's 3D cover (`subjectCoverUrl`).
 */
export type TopicCoverKind = 'subtopic' | 'topic' | 'general' | 'deneme';

export interface TopicCoverEntry {
  key: string;
  kind: TopicCoverKind;
  subject: string;
  name: string;
  /** Parent topic name of a subtopic cover (shown in the picker). */
  topic?: string;
}

export interface TopicCoverMap {
  topics: Record<number, string>;
  subTopics: Record<number, string>;
}

export interface CoverTarget {
  id?: number;
  topicId?: number | null;
  subTopicId?: number | null;
}

export const TOPIC_COVER_DIR = 'assets/images/topic-covers';

export function topicCoverUrl(key: string): string {
  return `${TOPIC_COVER_DIR}/${key}.webp`;
}

/** Subjects that have general covers, matched like `subjectCoverUrl` (case-insensitive "contains"). */
const GENERAL_PREFIX: readonly (readonly [match: string, prefix: string])[] = [
  ['türkçe', 'general-turkce'],
  ['fen', 'general-fen'],
  ['matematik', 'general-matematik'],
  ['sosyal', 'general-sosyal'],
];

function generalPrefix(subjectName: string | null | undefined): string | null {
  const name = (subjectName ?? '').toLocaleLowerCase('tr');
  if (!name || name.includes('spor')) return null;
  return GENERAL_PREFIX.find(([match]) => name.includes(match))?.[1] ?? null;
}

function pick(keys: readonly string[], seed: number): string | null {
  return keys.length ? keys[Math.abs(Math.trunc(seed)) % keys.length] : null;
}

/** The automatic cover key for a test, or null (→ subject 3D cover). */
export function autoCoverKey(
  target: CoverTarget,
  subjectName: string | null | undefined,
  map: TopicCoverMap | null,
  entries: readonly TopicCoverEntry[],
): string | null {
  if (target.subTopicId && map?.subTopics[target.subTopicId]) return map.subTopics[target.subTopicId];
  if (target.topicId && map?.topics[target.topicId]) return map.topics[target.topicId];
  const seed = target.subTopicId ?? target.topicId ?? target.id ?? 0;
  const prefix = generalPrefix(subjectName);
  if (prefix) return pick(entries.filter((e) => e.kind === 'general' && e.key.startsWith(`${prefix}-`)).map((e) => e.key), seed);
  if (!subjectName?.trim()) return pick(entries.filter((e) => e.kind === 'deneme').map((e) => e.key), seed);
  return null;
}

/**
 * Picker order: the test's subtopic, its topic, the topic's other subtopics, the rest of the subject, the subject's
 * general covers, mixed-test covers, then everything else.
 */
export function suggestCovers(
  target: CoverTarget,
  subjectName: string | null | undefined,
  map: TopicCoverMap | null,
  entries: readonly TopicCoverEntry[],
): TopicCoverEntry[] {
  const subKey = target.subTopicId ? map?.subTopics[target.subTopicId] : undefined;
  const topicKey = target.topicId ? map?.topics[target.topicId] : undefined;
  const topicName = entries.find((e) => e.key === topicKey)?.name;
  const subject = (subjectName ?? '').toLocaleLowerCase('tr');
  const sameSubject = (e: TopicCoverEntry) => !!subject && subject.includes(e.subject.toLocaleLowerCase('tr'));

  const rank = (e: TopicCoverEntry): number => {
    if (e.key === subKey) return 0;
    if (e.key === topicKey) return 1;
    if (topicName && e.kind === 'subtopic' && e.topic === topicName && sameSubject(e)) return 2;
    if (sameSubject(e) && (e.kind === 'topic' || e.kind === 'subtopic')) return 3;
    if (sameSubject(e)) return 4;
    if (e.kind === 'deneme') return 5;
    return 6;
  };
  return entries
    .map((e, i) => ({ e, r: rank(e), i }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.e);
}
