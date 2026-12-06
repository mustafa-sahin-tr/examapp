import { autoCoverKey, suggestCovers, TopicCoverEntry, TopicCoverMap } from './topic-cover';

const entries: TopicCoverEntry[] = [
  { key: 'general-deneme-0', kind: 'deneme', subject: 'Genel', name: 'Deneme' },
  { key: 'general-deneme-1', kind: 'deneme', subject: 'Genel', name: 'Deneme' },
  { key: 'general-sosyal-0', kind: 'general', subject: 'Sosyal Bilgiler', name: 'Sosyal' },
  { key: 'general-sosyal-1', kind: 'general', subject: 'Sosyal Bilgiler', name: 'Sosyal' },
  { key: 'topic-277', kind: 'topic', subject: 'Sosyal Bilgiler', name: 'Evimiz Dünya' },
  { key: 'subtopic-924', kind: 'subtopic', subject: 'Sosyal Bilgiler', name: 'Göreceli Konum', topic: 'Evimiz Dünya' },
  { key: 'subtopic-927', kind: 'subtopic', subject: 'Sosyal Bilgiler', name: 'Komşular', topic: 'Evimiz Dünya' },
  { key: 'topic-280', kind: 'topic', subject: 'Sosyal Bilgiler', name: 'Ekonomi' },
  { key: 'topic-10', kind: 'topic', subject: 'Matematik', name: 'Kesirler' },
];
const map: TopicCoverMap = { topics: { 277: 'topic-277', 280: 'topic-280', 10: 'topic-10' }, subTopics: { 924: 'subtopic-924', 927: 'subtopic-927' } };

describe('topic covers (#1406)', () => {
  it('picks subtopic, then topic, then the subject general cover, then a mixed-test cover', () => {
    expect(autoCoverKey({ topicId: 277, subTopicId: 924 }, 'Sosyal Bilgiler', map, entries)).toBe('subtopic-924');
    expect(autoCoverKey({ topicId: 277, subTopicId: 5555 }, 'Sosyal Bilgiler', map, entries)).toBe('topic-277');
    expect(autoCoverKey({ id: 3 }, 'Sosyal Bilgiler', map, entries)).toBe('general-sosyal-1');
    expect(autoCoverKey({ id: 4 }, '', map, entries)).toBe('general-deneme-0');
  });

  it('leaves subjects without covers to the 3D subject cover', () => {
    expect(autoCoverKey({ id: 1, topicId: 999 }, 'İngilizce', map, entries)).toBeNull();
    expect(autoCoverKey({ id: 1 }, 'Spor ve Fiziki Etkinlikler', map, entries)).toBeNull();
  });

  it('works before the map has loaded', () => {
    expect(autoCoverKey({ id: 2, topicId: 277 }, 'Sosyal Bilgiler', null, entries)).toBe('general-sosyal-1');
    expect(autoCoverKey({ id: 2, topicId: 277 }, 'Sosyal Bilgiler', null, [])).toBeNull();
  });

  it('suggests the test topic first, then its subtopics, the subject, then mixed covers', () => {
    const keys = suggestCovers({ topicId: 277, subTopicId: 927 }, 'Sosyal Bilgiler', map, entries).map((e) => e.key);
    expect(keys.slice(0, 3)).toEqual(['subtopic-927', 'topic-277', 'subtopic-924']);
    expect(keys.indexOf('topic-280')).toBeLessThan(keys.indexOf('general-sosyal-0'));
    expect(keys.indexOf('general-sosyal-1')).toBeLessThan(keys.indexOf('general-deneme-0'));
    expect(keys[keys.length - 1]).toBe('topic-10');
  });
});
