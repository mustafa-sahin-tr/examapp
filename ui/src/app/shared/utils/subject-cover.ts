/**
 * Default test / activity card covers by subject (3D renders from `tools/subject-covers`, `public/assets/images/covers`).
 * Used when the test has no own image; a later topic cover replaces it. Matching is case-insensitive "contains"
 * like `subjectColorFor`; the variant comes from the topic so same-subject cards still differ.
 */
const SUBJECT_COVERS: readonly (readonly [match: string, key: string, variants: number])[] = [
  ['spor', 'genel', 2], // "Spor ve Fiziki Etkinlikler" is not physics
  ['matematik', 'matematik', 3],
  ['geometri', 'matematik', 3],
  ['fen', 'fen', 3],
  ['fizik', 'fizik', 2],
  ['kimya', 'kimya', 1],
  ['biyoloji', 'biyoloji', 2],
  ['türkçe', 'turkce', 2],
  ['edebiyat', 'turkce', 2],
  ['sosyal', 'sosyal', 2],
  ['coğrafya', 'sosyal', 2],
  ['hayat bilgisi', 'sosyal', 2],
  ['tarih', 'tarih', 2],
  ['inkılap', 'tarih', 2],
  ['ingilizce', 'ingilizce', 2],
  ['almanca', 'ingilizce', 2],
  ['din kültürü', 'din', 2],
  ['dini', 'din', 2],
];

const COVER_DIR = 'assets/images/covers';

export function subjectCoverUrl(subjectName: string | null | undefined, seed: number, isActivity = false): string {
  const name = (subjectName ?? '').toLocaleLowerCase('tr');
  const hit = name ? SUBJECT_COVERS.find(([match]) => name.includes(match)) : undefined;
  const [key, variants] = hit ? [hit[1], hit[2]] : [isActivity ? 'etkinlik' : 'genel', 2];
  return `${COVER_DIR}/${key}-${Math.abs(Math.trunc(seed)) % variants}.webp`;
}
