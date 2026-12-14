import { MockExamResult, MockExamScore } from '../../services/mock-exam.service';

/** #1446: sonuç ekranında gösterilen en çok kayıp konu sayısı. */
export const LOST_TOPIC_LIMIT = 3;

/** #1446: bir konunun bu denemede götürdüğü net. */
export interface LostTopic {
  topicId: number;
  topicName: string;
  subjectId: number | null;
  sectionName: string;
  wrong: number;
  blank: number;
  lostNet: number;
}

/** Önceki denemenin aynı dersine göre net farkı; önceki deneme ya da ders yoksa null. */
export function sectionDelta(result: MockExamResult, section: MockExamScore): number | null {
  if (section.pending) return null;
  const previous = result.previous?.sections.find(
    (s) => s.name === section.name && (s.groupName ?? null) === (section.groupName ?? null) && !s.pending,
  );
  return previous ? round2(section.net - previous.net) : null;
}

/** Toplam net farkı; önceki deneme yoksa null. */
export function totalDelta(result: MockExamResult): number | null {
  return result.previous ? round2(result.net - result.previous.net) : null;
}

/** Bu deneme, geçmişteki (en az iki denemelik) en yüksek net mi. */
export function isPersonalBest(result: MockExamResult): boolean {
  const history = result.history ?? [];
  return history.length > 1 && history.every((h) => h.id === result.id || h.net < result.net);
}

/**
 * Konu başına kaybedilen net, çoktan aza: boş soru 1, yanlış soru 1 + 1/ceza (ceza 0 ise 1). Konusu olmayan sorular sayılmaz.
 * Eşitlikte önce yanlış sayısı çok olan, sonra konu adı.
 */
export function lostNetByTopic(result: MockExamResult, limit = LOST_TOPIC_LIMIT): LostTopic[] {
  const perWrong = result.wrongAnswersPerCorrect > 0 ? 1 + 1 / result.wrongAnswersPerCorrect : 1;
  const topics = new Map<number, LostTopic>();
  for (const q of result.questions ?? []) {
    if (q.outcome === 'correct' || q.topicId == null) continue;
    let topic = topics.get(q.topicId);
    if (!topic) {
      topic = {
        topicId: q.topicId,
        topicName: q.topicName ?? '',
        subjectId: q.subjectId ?? null,
        sectionName: q.sectionName,
        wrong: 0,
        blank: 0,
        lostNet: 0,
      };
      topics.set(q.topicId, topic);
    }
    if (q.outcome === 'wrong') topic.wrong++;
    else topic.blank++;
    topic.lostNet = round2(topic.wrong * perWrong + topic.blank);
  }
  return [...topics.values()]
    .sort((a, b) => b.lostNet - a.lostNet || b.wrong - a.wrong || a.topicName.localeCompare(b.topicName, 'tr'))
    .slice(0, limit);
}

/** Yanlışların doğrulardan götürdüğü net (yanlış / ceza); ceza yoksa 0. */
export function wrongCost(result: MockExamResult): number {
  return result.wrongAnswersPerCorrect > 0 ? round2(result.wrong / result.wrongAnswersPerCorrect) : 0;
}

/** Geçmiş çizgisi için SVG path'i (genişlik × yükseklik, kenar boşluklu); iki noktadan az ise null. */
export function sparklinePath(nets: number[], width = 120, height = 40, pad = 4): { d: string; lastX: number; lastY: number } | null {
  if (nets.length < 2) return null;
  const min = Math.min(...nets);
  const max = Math.max(...nets);
  const span = max - min || 1;
  const step = (width - pad * 2) / (nets.length - 1);
  const points = nets.map((n, i) => {
    const x = pad + i * step;
    const y = height - pad - ((n - min) / span) * (height - pad * 2);
    return [round2(x), round2(y)] as const;
  });
  const d = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x} ${y}`).join(' ');
  const [lastX, lastY] = points[points.length - 1];
  return { d, lastX, lastY };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
