import { Observable } from 'rxjs';
import { WorksheetTeacherSharing } from './test-instance';

/** Issue #1018 (epic #1017): kitaptan aktarım işi. Sunucu enum'ları adlarıyla gelir. */
export type BookImportStatus =
  | 'Queued'
  | 'Running'
  | 'AwaitingConfirmation'
  | 'ReadyForReview'
  | 'Completed'
  | 'Failed'
  | 'Cancelled'
  /** #1024: günlük Claude bütçesi doldu ya da Claude hız sınırında / yoğun; `resumeAt`'te kendiliğinden devam eder. */
  | 'AwaitingBudget'
  /** #1024: işin maliyet tavanı aşıldı; Admin sürdürür. */
  | 'AwaitingCostApproval';

/** Takip ekranındaki adımlar; sıra sunucudaki `BookImportStage` ile aynı. */
export const BOOK_IMPORT_STAGES = [
  'Upload',
  'Pages',
  'Setup',
  'SetupConfirmation',
  'Questions',
  'Classification',
  'Review',
  'Approval',
] as const;
export type BookImportStage = (typeof BOOK_IMPORT_STAGES)[number];

export type BookImportTestStatus = 'Pending' | 'Running' | 'Done' | 'NeedsReview' | 'Failed' | 'Approved' | 'Removed';

/** Issue #1032: örnek kitapla demo durumu. */
export interface BookImportDemo {
  available: boolean;
  bookName: string | null;
  used: number;
  limit: number;
  activeJobId: string | null;
}

/** Liste filtrelerinin sayıları: bütün görünür işler. */
export interface BookImportJobCounts {
  total: number;
  awaitingConfirmation: number;
  /** #1431: kurulum onayı bekleyip sayfa temizliği bekleyenler (`awaitingConfirmation`'a dahil). */
  awaitingCleaning?: number;
  failed: number;
  /** #1432: durum adına göre sayılar (sonraya bırakılanlar hariç). */
  byStatus?: Partial<Record<BookImportStatus, number>>;
  /** #1231: sonraya bırakılan, incelemesi süren işler (`total`'a dahil değil). */
  deferred?: number;
  /** #1440: görünür işlerde kullanılan etiketler ve kaç işte oldukları. */
  tags?: Record<string, number>;
}

export interface BookImportJob {
  isDemo?: boolean;
  isDemoSource?: boolean;
  /** #1260: sayfalar temizlendi; düzeltmede orijinal sayfa ayrıca gösterilir. */
  hasOriginalPages?: boolean;
  /** #1431: kurulumda filigran / basılı cevap işareti görüldü, sayfalar temizlenmedi ("Temizlik bekliyor"). */
  cleaningRequired?: boolean;
  /** #1440: sahibin aktarıma koyduğu etiketler. */
  tags?: string[];
  /** #1432: yalnız liste satırında — test sayısı ve incelemede işaretli testler. */
  testCount?: number | null;
  flaggedTests?: number | null;
  /** #1259 / #1266: aktarılan testlerin öğretmen paylaşımı (kurulum onayında seçilir). */
  teacherSharing?: WorksheetTeacherSharing;
  id: string;
  bookName: string;
  gradeId: number;
  subjectId: number | null;
  bookId: number | null;
  status: BookImportStatus;
  stage: BookImportStage;
  /** Issue #1144: `Pdf`, `Images` (kitap sayfaları) ya da `LooseImages` (karışık sorular). */
  source?: 'Pdf' | 'Images' | 'LooseImages';
  fileName: string | null;
  fileSizeBytes: number;
  pageCount: number | null;
  stageTotal: number;
  stageProcessed: number;
  message: string | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  ownerId: number | null;
  /** #1024: bütçe beklenirken yeniden deneme zamanı. */
  resumeAt: string | null;
  /** #1231: kalan testler sonraya bırakıldı; iş incelemede kaldıkça listede değil "Sonra bakılacaklar"da. */
  deferredAt?: string | null;
  /** #1025: kuyrukta / çalışıyor görünüyor ama uzun süredir ilerlemedi; "Yeniden dene" gösterilir. */
  stalled: boolean;
  /** #1024: yalnız Admin'e dolu — toplam Claude maliyeti ve tavan (null: tavan yok). */
  aiCostUsd: number | null;
  costCeilingUsd: number | null;
}

export interface BookImportJobTest {
  /** #1023: inceleme işlemleri bu id ile. */
  id: number;
  order: number;
  unit: number;
  testNo: number;
  title: string | null;
  status: BookImportTestStatus;
  questionsFound: number;
  keyAnswers: number;
  flags: string[];
  /** #1022: taslak kaydedilen ve kırpması bankada olduğu için atlanan sorular. */
  questionsSaved: number;
  duplicatesSkipped: number;
  reviewFlags: BookImportReviewFlag[];
  /** #1023: taslak test, dosya sayfaları ve cevapsız soru sayısı (onayı engeller). */
  worksheetId: number | null;
  fileFrom: number | null;
  fileTo: number | null;
  answerless: number;
  /** #1270: işaretlemede (ya da incelemede) elle düzeltildiyse ilk düzeltmenin zamanı. */
  fixedAt?: string | null;
  /** #1413: yapılmış yapay zekâ ek turu (0 = yalnız ilk tespit; 1 = ilk ek model, 2 = ikinci). */
  recheckRound?: number;
  /** #1176: cevap anahtarının okunduğu dosya sayfası; eski kurulumda kitabın bütün anahtar sayfaları. Anahtar yoksa boş. */
  keyPages?: number[];
  /** #1024: yalnız Admin'e — testin soru aktarımı maliyeti. */
  costUsd: number | null;
  error: string | null;
}

/** #1231: "Sonra bakılacaklar" — sonraya bırakılan iş ve onaylanmamış testleri. */
export interface BookImportDeferredJob {
  id: string;
  bookName: string;
  pageCount: number | null;
  deferredAt: string;
  ownerId: number | null;
  tests: BookImportDeferredTest[];
}

export type BookImportDeferredTest = Pick<
  BookImportJobTest,
  'id' | 'order' | 'unit' | 'testNo' | 'title' | 'status' | 'fileFrom' | 'fileTo' | 'flags' | 'reviewFlags' | 'error'
>;

/** #1023: incelemedeki testin sorusu; `answerIndex` A = 0, cevapsızsa null. */
export interface BookImportReviewQuestion {
  id: number;
  number: string | null;
  filePage: number;
  optionCount: number;
  imageUrl: string | null;
  passageImageUrl?: string | null;
  answerIndex: number | null;
  /** #1134: etkinlik taslağının etkileşim tipi (`slotFill`, `match` …); çoktan seçmeli soruda yok. Etkinlik cevapsız onaylanır. */
  interactionType?: string | null;
}

/** #1023: "Sorunsuz testleri onayla" sonucu; atlananların nedeni `answerless` ya da `failed`. */
export interface ApproveAllBookImportResult {
  approved: number[];
  skipped: { id: number; reason: 'answerless' | 'failed' | 'flagged' }[];
  /** Issue #1144: karışık soruların toplandığı yeni test. */
  collectedTestId?: number | null;
}

/** #1023: onaylanabilir test — aktarımı bitmiş, taslak testi var ve cevapsız sorusu yok. */
export function isApprovable(test: BookImportJobTest): boolean {
  // #1269: işaretli (kontrol gerekli) test onaylanmaz; düzeltilip işaretleri kalkınca hazır olur.
  return test.status === 'Done' && test.worksheetId != null && test.answerless === 0;
}

/** Toplu onaya girer: onaylanabilir ve işaretsiz (işaretli test bakılıp tek tek onaylanır). */
export function isBulkApprovable(test: BookImportJobTest): boolean {
  return isApprovable(test) && test.status !== 'NeedsReview';
}

/** #1023: incelemede bakılması gereken: işaretli, hatalı ya da cevapsız sorusu olan (onaylanmamış / silinmemiş). */
export function needsAttention(test: BookImportJobTest): boolean {
  return test.status === 'NeedsReview' || test.status === 'Failed' || (test.status === 'Done' && test.answerless > 0);
}

/** #1022: aktarım inceleme işareti; `pages` dosya sayfaları, `numbers` soru numaraları. */
export interface BookImportReviewFlag {
  code: string;
  pages: number[];
  numbers: number[] | null;
  found: number | null;
  expected: number | null;
  /** Sayfa → o sayfadaki numaralar; uyarılar sayfaya göre gruplanır (eski kayıtlarda yok). */
  byPage?: Record<string, number[]> | null;
}

/** Bir sayfanın uyarıları: numara başına kodlar, numarasız (sayfanın bütünü) `number: null`. */
export interface BookImportPageFlags {
  page: number;
  items: { number: number | null; codes: string[] }[];
}

/**
 * Uyarıları sayfaya göre gruplar: her sayfa ve soru bir kez yazılır. "Kaydedilemedi" olan soruda "şık sayısı" tekrar edilmez.
 * Eşlemesi olmayan işaretler (eski kayıt, sayı uyuşmazlığı) `rest`te kalır.
 */
export function groupReviewFlags(flags: readonly BookImportReviewFlag[]): {
  pages: BookImportPageFlags[];
  rest: BookImportReviewFlag[];
} {
  const byPage = new Map<number, Map<number | null, string[]>>();
  const rest: BookImportReviewFlag[] = [];
  for (const flag of flags) {
    if (!flag.byPage) {
      rest.push(flag);
      continue;
    }
    for (const [key, numbers] of Object.entries(flag.byPage)) {
      const page = Number(key);
      const items = byPage.get(page) ?? new Map<number | null, string[]>();
      byPage.set(page, items);
      for (const number of numbers.length > 0 ? numbers : [null]) {
        items.set(number, [...(items.get(number) ?? []), flag.code]);
      }
    }
  }
  const pages = [...byPage.entries()]
    .sort(([a], [b]) => a - b)
    .map(([page, items]) => ({
      page,
      items: [...items.entries()]
        .sort(([a], [b]) => (a ?? -1) - (b ?? -1))
        .map(([number, codes]) => ({
          number,
          codes: codes.includes('notSaved') ? codes.filter((c) => c !== 'optionCount') : codes,
        })),
    }));
  return { pages, rest };
}

export interface BookImportJobDetail extends BookImportJob {
  tests: BookImportJobTest[];
  /** #1413: ek turların modelleri, tur sırasıyla (boş: ek tur yok). */
  recheckModels?: string[];
  /** #1266: kurulum onayından sonra paylaşım değiştirilebilir (iş bitmedi, demo değil); seçenekler onaydakiyle aynı. */
  canChangeSharing?: boolean;
  canShareWithSchool?: boolean;
  canShareWithAudience?: boolean;
  /** #1024: yalnız Admin'e — aşama ve model bazında maliyet. */
  costs: BookImportCost[];
}

/** #1024: bir aşamanın bir modelle yaptığı Claude çağrılarının toplamı. */
export interface BookImportCost {
  stage: BookImportStage;
  modelId: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/** `limit` null = sınırsız (Admin, QuestionTrainer ya da sınırsız plan; kart gizlenir), 0 = planda yok (#1019). */
export interface BookImportQuota {
  limit: number | null;
  used: number;
  resetsAtUtc: string | null;
  allowed: boolean;
  planKey: string | null;
}

/** PDF için `file`, sayfa görselleri için (#1144) sırasıyla `images`; `loose` görseller bağımsız sorular. */
export interface StartBookImportRequest {
  file?: File;
  images?: File[];
  loose?: boolean;
  bookName: string;
  gradeId: number;
  subjectId: number | null;
}

/** Issue #1122: parçalı yükleme oturumu (`POST /book-imports/uploads`). */
export interface BookImportUploadSession {
  id: string;
  partSizeBytes: number;
  partCount: number;
}

/**
 * Issue #1122: yükleme ilerlemesi (`part` biten parça sayısı, `sentBytes` sunucuya ulaşan bayt; parça içinde de artar),
 * parçalar bitince sunucuda birleştirme (`assembling`), sonunda başlayan iş.
 */
export type BookImportUploadEvent =
  | { type: 'progress'; part: number; parts: number; sentBytes: number; totalBytes: number }
  | { type: 'assembling' }
  | { type: 'done'; job: BookImportJob };

/** İş hâlâ ilerliyor mu (takip ekranı yoklamaya devam eder). */
export function isBookImportActive(status: BookImportStatus): boolean {
  return status === 'Queued' || status === 'Running';
}

/** Durum çipi rengi (maket: Sırada nötr, çalışıyor bilgi, onay bekliyor uyarı, hazır/tamam başarı, hata tehlike). */
export function bookImportStatusTone(status: BookImportStatus): 'neutral' | 'info' | 'warning' | 'success' | 'danger' {
  switch (status) {
    case 'Queued':
    case 'Cancelled':
      return 'neutral';
    case 'Running':
      return 'info';
    case 'AwaitingConfirmation':
    case 'AwaitingBudget':
    case 'AwaitingCostApproval':
      return 'warning';
    case 'ReadyForReview':
    case 'Completed':
      return 'success';
    case 'Failed':
      return 'danger';
  }
}

/** Adımın durumu: tamamlandı, şu an, bekliyor; kurulum onayında bekleyen iş sarı gösterilir. */
export function stageState(
  job: Pick<BookImportJob, 'stage' | 'status'>,
  stage: BookImportStage,
): 'done' | 'current' | 'waiting' | 'failed' | 'todo' {
  const index = BOOK_IMPORT_STAGES.indexOf(stage);
  const current = BOOK_IMPORT_STAGES.indexOf(job.stage);
  if (job.status === 'Completed' || index < current) return 'done';
  if (index > current) return 'todo';
  if (job.status === 'Failed') return 'failed';
  if (job.status === 'AwaitingConfirmation' || job.status === 'AwaitingBudget' || job.status === 'AwaitingCostApproval') {
    return 'waiting';
  }
  return 'current';
}

/** Issue #1021: kurulum onay ekranı. Anahtar: soru sırasıyla harf (A–E, okunamayan "?"); null = anahtar yok. */
export interface BookImportSetup {
  isDemo?: boolean;
  /** #1417: kurulumun çalıştığı model (boş: varsayılan) ve yeniden çalıştırırken seçilebilecek güçlü modeller. */
  setupModel?: string | null;
  setupModels?: string[];
  jobId: string;
  bookName: string;
  pageCount: number | null;
  /** Basılı = dosya + ofset; null: basılı sayfa no okunamadı. */
  offset: number | null;
  answerKeyRanges: { fileFrom: number; fileTo: number }[];
  selfAssessmentPages: number[];
  units: BookImportSetupUnit[];
  orphanKeys: string[];
  noAnswerKey: boolean;
  /** #1421: the AI repair step (problems before / after); null when the plan needed none. */
  repair?: { before: number; after: number; applied: boolean; inputTokens: number; outputTokens: number; costUsd: number } | null;
  /** #1219: "QR'dan al" kullanılabilir (QR'ı okunabilir test var ve ses hizmeti çalışıyor). */
  qrKeysAvailable?: boolean;
  /** #1219: son "QR'dan al" okuması; hiç başlatılmadıysa null. */
  qrRun?: BookImportQrRun | null;
  /** #1234: sayfa temizliği (filigran + renkli cevap işaretleri); denenmediyse null. */
  cleaning?: BookImportCleaning | null;
  /** #1234: "Sayfaları temizle" kullanılabilir (temizlik hizmeti çalışıyor). */
  cleaningAvailable?: boolean;
  /** #1431: Claude'un filigran / basılı cevap işareti denetimi; yapılmadıysa null. */
  printedMarks?: BookImportPrintedMarks | null;
  /** #1431: sayfalar temizlenmeden onaylanamaz ("Temizlemeden devam et" hariç). */
  cleaningRequired?: boolean;
  aiCostUsd: number;
  schemaRevision: number;
  existingBook: BookImportBookRef | null;
  tests: BookImportSetupTest[];
  /** #1259: "Yalnız okulum" seçilebilir (aktaran öğretmenin okulu var). */
  canShareWithSchool?: boolean;
  /** #1259: "Seçili okul ve öğretmenler" seçilebilir (yalnız admin). */
  canShareWithAudience?: boolean;
}

/** #1259: kitabın erişim listesindeki okul. */
export interface BookAudienceSchool {
  id: number;
  name: string;
}

/** #1259: kitabın erişim listesindeki öğretmen; `id` Teacher kaydının id'si. */
export interface BookAudienceTeacher {
  id: number;
  name: string | null;
  schoolName: string | null;
}

export interface BookAudienceSave {
  schoolIds: number[];
  teacherIds: number[];
}

export interface BookImportBookRef {
  id: number;
  name: string;
}

export interface BookImportSetupUnit {
  unit: number;
  title: string | null;
  fileFrom: number;
  fileTo: number;
  topicId: number | null;
  topicName: string | null;
}

export interface BookImportSetupTest {
  order: number;
  unit: number;
  testNo: number;
  title: string | null;
  minutes: number | null;
  fileFrom: number | null;
  fileTo: number | null;
  expectedQuestions: number | null;
  answerKey: string | null;
  /** "." uyumlu, harf ikinci okumanın değeri, "-" ikinci okumada yok. */
  keyConflicts: string | null;
  /** #1219: anahtarın kaynağı; anahtar yoksa null. */
  keySource?: BookKeySource | null;
  /** #1219: testin sayfalarındaki ilk QR bağlantısı (yayıncının çözümleri). */
  qrLink?: string | null;
  /** #1219: bağlantının okuyucusu var ("QR'dan al" denenebilir). */
  qrReadable?: boolean;
  flags: string[];
}

/** #1219: cevap anahtarının kaynağı — kitabın anahtar sayfası, QR çözümleri, "AI ile bul" ya da elle. */
export type BookKeySource = 'Book' | 'Qr' | 'Ai' | 'Manual' | 'Marks';

/** #1219 "QR'dan al" arka plan okumasının ilerlemesi; okunan anahtarlar test satırlarına QR kaynağıyla yazılır. */
export interface BookImportQrRun {
  running: boolean;
  total: number;
  done: number;
  /** Çözüm sayfası / ses alınamayan test sayısı. */
  failed: number;
}

/** #1234: sayfa temizliğinin sonucu. */
export interface BookImportCleaning {
  status: 'Running' | 'Done' | 'NothingFound' | 'Unavailable' | 'Failed';
  /** Sürüyor (yarıda kaldıysa false; yeniden başlatılabilir). */
  running: boolean;
  watermark: boolean;
  /** İşaret rengi (RGB); bulunamadıysa null. */
  markColour?: number[] | null;
  /** Kullanıcının seçtiği renkle mi temizlendi. */
  colourPicked: boolean;
  marks: number;
  pages: number;
  processed: number;
  /** "Orijinal sayfaları kullan" açık. */
  useOriginal: boolean;
}

/** "AI ile bul" önerisi: anahtarsız testin (sıra) anahtarı; kaydedilmez, onayla gider. */
export interface BookImportKeyMatch {
  order: number;
  /** Testi bulunamamış anahtar satırından geldiyse etiketi ("5-36"); anahtar sayfasından okunduysa null. */
  label: string | null;
  answerKey: string;
  keyConflicts: string | null;
}

export interface BookImportKeyMatchResponse {
  /** Bulunamadıysa null. */
  match: BookImportKeyMatch | null;
  aiCostUsd: number;
}

/** #1431: kurulumda örnek test sayfalarında filigran / basılı cevap işareti denetimi. */
export interface BookImportPrintedMarks {
  watermark: boolean;
  answerMarks: boolean;
  checkedPages: number[];
  watermarkPages: number[];
  answerMarkPages: number[];
  cleaningStatus: string | null;
  needsCleaning: boolean;
}

/** #1432: liste görünümü ve sıralama (sunucudaki `BookImportListView` / `BookImportListSort`). */
export type BookImportListView = 'All' | 'Cleaning' | 'Attention';
export type BookImportListSort = 'Newest' | 'Name' | 'Flagged';
export interface BookImportListQuery {
  status?: BookImportStatus;
  q?: string;
  gradeId?: number;
  subjectId?: number;
  view?: BookImportListView;
  sort?: BookImportListSort;
  /** #1440 */
  tag?: string;
}

export interface ConfirmBookImportSetup {
  bookName: string;
  /** #1431: filigran / basılı cevap işareti olan kitabı temizlemeden onayla. */
  skipCleaning?: boolean;
  existingBookId: number | null;
  tests: {
    order: number;
    title: string | null;
    minutes: number | null;
    fileFrom: number;
    fileTo: number;
    answerKey: string | null;
    keySource: BookKeySource | null;
  }[];
  /** #1259: aktarılan testlerin öğretmen paylaşımı; yoksa Özel. */
  teacherSharing?: WorksheetTeacherSharing;
  /** #1259: yalnız `BookAudience` ile; kitabın erişim listesine eklenir. */
  audience?: BookAudienceSave;
}

/** Issue #1023: sayfa düzeltmesinin sonucu (kaydedilen, kırpması bankada olduğu için atlanan, silinen eski taslak, cevapsız). */
export interface BookImportPageFix {
  saved: number;
  duplicates: number;
  removed: number;
  answerless: number;
}

/** Issue #1173: düzeltilen sayfanın taslağı; kutu sayfa pikseli (bilinmiyorsa null), doğru şık yoksa -1. */
export interface BookImportPageDraft {
  questionId: number;
  number: number;
  x: number | null;
  y: number | null;
  width: number | null;
  height: number | null;
  correctOptionIndex: number;
  /** Taslağın pasajı (sayfa pikseli); aynı pasajı paylaşan taslaklarda `id` aynı. */
  passage?: { id: number; x: number; y: number; width: number; height: number } | null;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Issue #1173: tuvaldeki kutular taslaklarla örtüşmeye göre eşlenir (kesişim / küçük kutunun alanı ≥ 0.6, sunucudaki
 * numaralamayla aynı ölçü); en iyi örtüşen önce. Sonuç kutu sırası → taslak.
 */
export function matchPageDrafts(boxes: Box[], drafts: BookImportPageDraft[]): Map<number, BookImportPageDraft> {
  const overlap = (a: Box, b: Box): number => {
    const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    const smaller = Math.min(a.width * a.height, b.width * b.height);
    return w <= 0 || h <= 0 || smaller <= 0 ? 0 : (w * h) / smaller;
  };
  const pairs: { box: number; draft: BookImportPageDraft; score: number }[] = [];
  boxes.forEach((box, i) => {
    for (const draft of drafts) {
      if (draft.x == null || draft.y == null || draft.width == null || draft.height == null) {
        continue;
      }
      const score = overlap(box, { x: draft.x, y: draft.y, width: draft.width, height: draft.height });
      if (score >= 0.6) {
        pairs.push({ box: i, draft, score });
      }
    }
  });
  const result = new Map<number, BookImportPageDraft>();
  const used = new Set<number>();
  for (const { box, draft } of pairs.sort((a, b) => b.score - a.score)) {
    if (!result.has(box) && !used.has(draft.questionId)) {
      result.set(box, draft);
      used.add(draft.questionId);
    }
  }
  return result;
}

/** Ardışık sayıları aralık olarak yazar: [8, 9, 10, 12] → "8–10, 12" (uzun sayfa / soru listeleri okunur kalsın). */
export function compactNumbers(numbers: readonly number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++;
    parts.push(sorted[i] - start >= 2 ? `${start}–${sorted[i]}` : sorted[i] === start ? `${start}` : `${start}, ${sorted[i]}`);
  }
  return parts.join(', ');
}

/** Testin sayfaları; inceleme işaretinde geçenler `flagged` (sayı uyuşmazlığı bütün testi kapsar, sayılmaz). */
export function bookImportTestPages(
  test: Pick<BookImportJobTest, 'fileFrom' | 'fileTo' | 'reviewFlags'>,
): { page: number; flagged: boolean }[] {
  if (test.fileFrom == null || test.fileTo == null) return [];
  const from = test.fileFrom;
  const flagged = new Set(test.reviewFlags.filter((f) => f.code !== 'countMismatch').flatMap((f) => f.pages));
  return Array.from({ length: test.fileTo - from + 1 }, (_, i) => from + i).map((page) => ({ page, flagged: flagged.has(page) }));
}

/** İşaretleme ekranını aktarımın bir sayfasında açan sorgu parametreleri (`/labeling?bookImport=…&test=…&page=…`). */
export function labelingFixParams(
  jobId: string,
  testId: number,
  filePage: number,
  kind: BookImportJobKind = 'Book',
): Record<string, string | number> {
  const params = { bookImport: jobId, test: testId, page: filePage };
  return kind === 'QuickAdd' ? { ...params, kind } : params;
}

/** Issue #1054: iş türü; inceleme ekranı iki türde de aynıdır, uçlar ve metinler türe göre değişir. */
export type BookImportJobKind = 'Book' | 'QuickAdd';

/** Issue #1023 / #1054: inceleme ekranının kullandığı uçlar (`BookImportService`, `QuickAddService`). */
export interface BookImportReviewApi {
  reviewQuestions(id: string, testId: number): Observable<BookImportReviewQuestion[]>;
  setAnswer(id: string, testId: number, questionId: number, optionIndex: number): Observable<void>;
  approveTest(id: string, testId: number): Observable<void>;
  /** `collectTestName`: karışık sorularda onaylananları bu adla yeni teste topla (#1144). */
  approveAll(id: string, collectTestName?: string): Observable<ApproveAllBookImportResult>;
  removeTest(id: string, testId: number): Observable<void>;
  /** Kitap aktarımı: onaylanmamış testi baştan aktar (hızlı eklemede yok). */
  reimportTest?(id: string, testId: number): Observable<void>;
  /** #1413 Kitap aktarımı: testte yapay zekâ ile bir tur daha (hatalı görünen sayfalar sıradaki modele). */
  recheckTest?(id: string, testId: number): Observable<void>;
  /** #1413 Kitap aktarımı: `round`. turu kitabın bu turu görmemiş, uygun ve elle düzeltilmemiş testlerine uygula. */
  recheckBook?(id: string, round: number): Observable<void>;
  /** #1169 Kitap aktarımı: hatalı tespit edilmiş taslak soruyu testten çıkar (hızlı eklemede yok). */
  removeQuestion?(id: string, testId: number, questionId: number): Observable<void>;
  /** #1303 Kitap aktarımı: soru sayısı doğru (anahtar fazla / eksik okunmuş); sayı uyuşmazlığı işareti kalkar. */
  acceptCount?(id: string, testId: number): Observable<void>;
  /** #1190 Kitap aktarımı: sayfanın görseli (hızlı eklemede yok); #1263 `original`: temizlenmemiş hali. */
  pageImage?(id: string, filePage: number, original?: boolean): Observable<Blob>;
}

/** #1413: yeniden sormanın düzeltebileceği inceleme işaretleri (sunucuda `BookImportService.CanRecheck`). */
export const RECHECK_FLAGS: readonly string[] = [
  'missingNumbers', 'extraQuestions', 'countMismatch', 'optionCount', 'optionCut', 'notSaved', 'detectionFailed',
];

/** #1413: model kimliğinden kısa ad ("claude-sonnet-5-5" → "Sonnet"). */
export function modelShortName(id: string): string {
  const family = /(haiku|sonnet|opus|fable)/i.exec(id)?.[1];
  return family ? family[0].toUpperCase() + family.slice(1).toLowerCase() : id;
}

/** #1134: kurulumun etkinlik bölümü olarak planladığı satır (çoktan seçmeli test değil; anahtar beklenmez). */
export function isActivitySection(test: { flags?: readonly string[] | null }): boolean {
  return test.flags?.includes('activity') === true;
}

/** Kurulumun deneme sınavı satırı ("1. Sınav"; sunucuda `BookSetupPlanner.FlagExam`). */
export function isExamSection(test: { flags?: readonly string[] | null }): boolean {
  return test.flags?.includes('exam') === true;
}

/** Testin kodu: "1-03"; etkinlik bölümünde "1-E03" (#1134), denemede "2-S01" (sunucudaki `BookTestName` ile aynı). */
export function bookImportTestCode(test: Pick<BookImportJobTest, 'unit' | 'testNo'> & { flags?: readonly string[] | null }): string {
  const prefix = isActivitySection(test) ? 'E' : isExamSection(test) ? 'S' : '';
  return `${test.unit}-${prefix}${String(test.testNo).padStart(2, '0')}`;
}

/** Testin kısa adı: "1-03 · Kesirler"; etkinlik bölümü "1-E01 · Etkinlikler", deneme "2-S01 · Deneme Sınavı". */
export function bookImportTestName(
  test: Pick<BookImportJobTest, 'unit' | 'testNo' | 'title'> & { flags?: readonly string[] | null },
): string {
  const title = test.title || (isActivitySection(test) ? 'Etkinlikler' : isExamSection(test) ? 'Deneme Sınavı' : '');
  return `${bookImportTestCode(test)}${title ? ' · ' + title : ''}`;
}

// ---- Issue #1056: admin maliyet raporu ----
export type BookImportCostKind = 'Book' | 'QuickAdd';

export interface BookImportCostFilter {
  from: string;
  to: string;
  kind: BookImportCostKind | null;
  userId: number | null;
}

export interface BookImportCostTotals {
  jobs: number;
  pages: number;
  questionsSaved: number;
  costUsd: number;
  costPerQuestionUsd: number | null;
}

export interface BookImportCostUser {
  userId: number;
  fullName: string | null;
  role: string | null;
  planKey: string | null;
  planName: string | null;
  jobs: number;
  costUsd: number;
}

export interface BookImportCostJob {
  id: string;
  kind: BookImportCostKind;
  bookName: string;
  ownerId: number;
  ownerName: string | null;
  createdAt: string;
  status: string;
  pages: number;
  questionsSaved: number;
  costUsd: number;
}

export interface BookImportCostStage {
  stage: string;
  modelId: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface BookImportCostReport {
  from: string;
  to: string;
  totals: BookImportCostTotals;
  users: BookImportCostUser[];
  jobCount: number;
  jobs: BookImportCostJob[];
  stages: BookImportCostStage[];
}

/** Issue #1133: eğitim verisi dışa aktarımının özeti (kuru çalıştırma). */
export interface BookImportTrainingSummary {
  pages: number;
  completePages: number;
  emptyPages: number;
  questions: number;
  /** Şık sayısı → soru sayısı. */
  choiceCounts: Record<string, number>;
  books: { jobId: string; bookName: string; pages: number; questions: number; manualPages: number }[];
  skipped: { jobId: string; bookName: string; filePage: number; reason: BookImportTrainingSkip }[];
}

export type BookImportTrainingSkip = 'openTest' | 'flagged' | 'noDetection' | 'fewChoices' | 'imageMissing';

/** Issue #1265: aktarım akışının bir olayı; `code` çeviri anahtarı (`activity.*`), `data` değerleri. */
export interface BookImportEvent {
  id: number;
  at: string;
  stage: BookImportStage;
  code: string;
  data: Record<string, unknown> | null;
}

/** Issue #1265: akışta gösterilen yapay zekâ çağrısı (maliyet kaydı). */
export interface BookImportCall {
  id: number;
  at: string;
  stage: BookImportStage;
  testId: number | null;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface BookImportActivity {
  events: BookImportEvent[];
  calls: BookImportCall[] | null;
}
