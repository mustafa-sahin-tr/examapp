/**
 * Issue #85/#86 — GET /api/exam/admin/dashboard/summary yanıtı.
 * Backend karşılığı: api/ExamApp.Api/Models/Dtos/Admin/DashboardDtos.cs (DashboardSummaryDto)
 *
 * Yalnızca anlık toplamlar içerir; zaman serisi / trend alanları ayrı DTO'da (AdminDashboardTrends).
 */
export interface AdminDashboardSummary {
  teacherCount: number;
  studentCount: number;
  worksheetCount: number;
  questionCount: number;
  aiClassifiedQuestionCount: number;
  /** aiClassifiedQuestionCount / questionCount, 0..1 aralığında. Soru yoksa 0. */
  aiClassifiedRatio: number;
  /** Issue #441 hedef kümesi: Active velisi ve aktivasyon bekleyen daveti olmayan öğrenciler. Eski yanıtta yok. */
  studentsWithoutParent?: number;
  /** Issue #441: hedef kümeden hoşgörü süresi içinde olanlar. */
  studentsInParentGrace?: number;
  /** Issue #441: hedef kümeden süresi dolmuş olanlar (yalnız "veli bilgisi ekle" ekranı). */
  studentsParentGraceExpired?: number;
  /** Issue #440: velisi henüz aktive etmemiş (açık davetli) öğrenciler — kısıtlı mod. */
  studentsAwaitingParentActivation?: number;
  /** Issue #887: AI'ın sınıflandırdığı son sorunun zamanı (UTC ISO); hiç yoksa null. */
  lastAiClassificationAt?: string | null;
  /** Issue #887: hata alıp yayımlanamamış outbox mesajı sayısı. */
  failedOutboxCount?: number;
  /** Issue #1315: sınıflandırma kırılımı. Eski yanıtta yok. */
  classification?: AdminClassificationBreakdown;
}

/**
 * Issue #1315 — ClassificationBreakdownDto. "Sınıflandırılmış" = ders + konusu var (soru bankasının `classified` filtresi);
 * kaynağa göre AI / Book / Teacher (Human ya da boş). Konusuz: kaynak AI ise `aiNoTopic`, değilse `notClassified`.
 */
export interface AdminClassificationBreakdown {
  ai: number;
  book: number;
  teacher: number;
  aiNoTopic: number;
  notClassified: number;
  /** #690 ile yayından kaldırılmış / lisansı bitmiş sorular; beş gruba girmez. */
  unpublished: number;
  /** (ai + book + teacher) / beş grubun toplamı, 0..1. */
  classifiedRatio: number;
}

/** Issue #1315 — yeniden sınıflandırılabilen gruplar (POST dashboard/classification/retry?group=). */
export type AdminClassificationRetryGroup = 'notClassified' | 'aiNoTopic';

/** Issue #1315 — ClassificationRetryResultDto. */
/** ClassificationTopicCountDto: panodaki "Sınıflandırılmış" sayısının konu başına payı. */
export interface AdminClassificationTopicCount {
  gradeId: number;
  gradeName: string;
  subjectId: number;
  subjectName: string;
  topicId: number;
  topicName: string;
  count: number;
}

export interface AdminClassificationRetryResult {
  queued: number;
  remaining: number;
}

/**
 * Issue #87/#88 — günlük zaman serisinde tek nokta (DailyPointDto).
 * `date` ISO `yyyy-MM-dd` (saat bileşeni yok). Gün kovası Türkiye yerel günüdür (issue #265; backend
 * `Dashboard:TimeZone`, varsayılan Europe/Istanbul — UI tarafı `DASHBOARD_TIME_ZONE` ile eşleşmeli).
 */
export interface AdminDashboardTrendPoint {
  date: string;
  count: number;
}

/**
 * Issue #87/#88/#89 — GET /api/exam/admin/dashboard/trends?days=N yanıtı (DashboardTrendsDto).
 * Her seri tam olarak N eleman içerir, tarihe göre artan, veri olmayan günler 0 ile doldurulmuş.
 * `questionSolved` practice + worksheet toplamı olarak tek seridir.
 * `studentLogin` (Issue #89) yalnızca Success=true ve Role=Student login olaylarını sayar.
 */
export interface AdminDashboardTrends {
  questionCreated: AdminDashboardTrendPoint[];
  questionSolved: AdminDashboardTrendPoint[];
  studentLogin: AdminDashboardTrendPoint[];
}
