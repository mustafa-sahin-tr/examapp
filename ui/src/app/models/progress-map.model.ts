/** Issue #1447: `ProgressLevel`, küçükten büyüğe. */
export type ProgressLevel = 'NotStarted' | 'Attempted' | 'Familiar' | 'Proficient' | 'Mastered';

export const PROGRESS_LEVELS: readonly ProgressLevel[] = ['NotStarted', 'Attempted', 'Familiar', 'Proficient', 'Mastered'];

/** Seviyenin sırası (0–4); karşılaştırma ve çubuk dolumu için. */
export function levelRank(level: ProgressLevel): number {
  return PROGRESS_LEVELS.indexOf(level);
}

/** Issue #1447: `ProgressMapTopicDto`. Seviye sunucuda hesaplanır. */
export interface ProgressMapTopic {
  topicId: number;
  topicName: string;
  subjectId: number;
  subjectName: string;
  level: ProgressLevel;
  /** Bir hafta önceki seviye; o zamana kadar cevap yoksa null. */
  previousLevel: ProgressLevel | null;
  answered: number;
  accuracyPct: number | null;
  /** Son 28 gündeki yanlış sayısı. */
  recentWrong: number;
  lastAnsweredAt: string | null;
  daysSinceLast: number | null;
}

export interface ProgressMapSubject {
  id: number;
  name: string;
  /** Ana ders (seçmeli modül ve lehçe değil). */
  isCore: boolean;
  hasAnswers: boolean;
  /** Haritada sekme olarak görünür (öğrencinin seçimi ya da varsayılan). */
  followed: boolean;
}

/** Issue #1447: `ProgressMapDto`. */
export interface ProgressMap {
  gradeId: number | null;
  /** Sınıfın bütün dersleri (ana dersler önce); sekmeler `followed` olanlar. */
  subjects: ProgressMapSubject[];
  /** Öğrenci takip edilecek dersleri kendisi seçti. */
  followCustomized: boolean;
  topics: ProgressMapTopic[];
  next: {
    focus: ProgressMapTopic | null;
    stretch: ProgressMapTopic | null;
    keep: ProgressMapTopic | null;
  };
}
