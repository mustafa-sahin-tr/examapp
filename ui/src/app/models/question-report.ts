export type QuestionReportReason = 'wrongAnswer' | 'unreadable' | 'wrongContent' | 'other';

/** #1425: listede görünen nedenler; `optionCut` sistem bulgusu (öğrenci seçemez). */
export type QuestionReportListReason = QuestionReportReason | 'optionCut';

export const QUESTION_REPORT_REASONS: readonly QuestionReportReason[] = [
  'wrongAnswer',
  'unreadable',
  'wrongContent',
  'other',
];

export const QUESTION_REPORT_NOTE_MAX_LENGTH = 500;

export type QuestionReportListStatus = 'Open' | 'Reviewed';

export interface CreateQuestionReport {
  testInstanceId: number;
  reason: QuestionReportReason;
  note: string | null;
}

export interface QuestionReportCreated {
  alreadyReported: boolean;
}

export type QuestionReportOutcome = 'fixed' | 'noIssue';

/** #865: bir satır bir sorudur; aynı sorunun bildirimleri birleşir, `id` en yeni bildirim. */
export interface QuestionReportItem {
  id: number;
  questionId: number;
  questionImageUrl: string | null;
  reason: QuestionReportListReason;
  reasons: QuestionReportListReason[];
  note: string | null;
  notes: string[];
  reportCount: number;
  testNames: string[];
  testCount: number;
  answeredCount: number;
  status: 'open' | 'reviewed';
  createTime: string;
  outcome: QuestionReportOutcome | null;
  outcomeNote: string | null;
  reviewedAt: string | null;
  reviewedByMe: boolean;
  /** #1425: satırda sistem bulgusu var. */
  fromSystem: boolean;
  /** #1425: kitap sorusu, şık kutuları sayfada düzenlenebilir. */
  canEditLayout: boolean;
}

export interface ReviewQuestionReport {
  outcome: QuestionReportOutcome;
  note: string | null;
}

export interface QuestionReportPage {
  totalCount: number;
  items: QuestionReportItem[];
}

/** #1425: sayfa pikseli kutu. */
export interface PageBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** #1425: kitap sorusunun sayfadaki düzeni; `suggested` mürekkebe göre önerilen şık kutuları (kenarlar temizse null). */
export interface QuestionLayout {
  questionId: number;
  bookId: number;
  filePage: number;
  number: string | null;
  pageWidth: number;
  pageHeight: number;
  question: PageBox;
  choices: PageBox[];
  suggested: PageBox[] | null;
  suggestionCut: boolean;
  cut: boolean;
}

export interface SaveQuestionLayout {
  question: PageBox;
  choices: PageBox[];
}
