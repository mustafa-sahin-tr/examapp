import { subjectCoverUrl } from './subject-cover';

describe('subjectCoverUrl', () => {
  it('mapsSubjectNames_CaseInsensitive_TurkishLetters', () => {
    expect(subjectCoverUrl('Fen Bilimleri', 0)).toBe('assets/images/covers/fen-0.webp');
    expect(subjectCoverUrl('TÜRKÇE', 1)).toBe('assets/images/covers/turkce-1.webp');
    expect(subjectCoverUrl('T.C. İnkılap Tarihi ve Atatürkçülük', 0)).toBe('assets/images/covers/tarih-0.webp');
    expect(subjectCoverUrl('Din Kültürü ve Ahlak Bilgisi', 1)).toBe('assets/images/covers/din-1.webp');
  });

  it('variantWrapsByTheSubjectsVariantCount', () => {
    expect(subjectCoverUrl('Matematik', 5)).toBe('assets/images/covers/matematik-2.webp');
    expect(subjectCoverUrl('Kimya', 7)).toBe('assets/images/covers/kimya-0.webp');
    expect(subjectCoverUrl('Fizik', -3)).toBe('assets/images/covers/fizik-1.webp');
  });

  it('unknownSubject_FallsBackToGeneralOrActivityCover', () => {
    expect(subjectCoverUrl('', 0)).toBe('assets/images/covers/genel-0.webp');
    expect(subjectCoverUrl(null, 1, true)).toBe('assets/images/covers/etkinlik-1.webp');
    expect(subjectCoverUrl('Görsel Sanatlar', 0)).toBe('assets/images/covers/genel-0.webp');
    expect(subjectCoverUrl('Spor ve Fiziki Etkinlikler', 0)).toBe('assets/images/covers/genel-0.webp');
  });
});
