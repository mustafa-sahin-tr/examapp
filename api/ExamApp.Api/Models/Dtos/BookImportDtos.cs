using ExamApp.Api.Data;
using System;
using System.Collections.Generic;
using Microsoft.AspNetCore.Http;

namespace ExamApp.Api.Models.Dtos;

/// <summary>Issue #1018: kitap PDF'i yükleme formu.</summary>
public class StartBookImportFormDto
{
    public IFormFile? File { get; set; }

    public string? BookName { get; set; }

    public int GradeId { get; set; }

    public int? SubjectId { get; set; }
}

/// <summary>Issue #1122: parçalı yüklemeyi açar; dosya sonra parça parça gelir.</summary>
public class BeginBookImportUploadDto
{
    public string? BookName { get; set; }

    public int GradeId { get; set; }

    public int? SubjectId { get; set; }

    public string? FileName { get; set; }

    public long FileSizeBytes { get; set; }

    /// <summary>Issue #1144: <c>Images</c> ise sayfa başına bir görsel gelir (<see cref="ImageCount"/>; <see cref="FileSizeBytes"/> yok sayılır).</summary>
    public BookImportSource Source { get; set; } = BookImportSource.Pdf;

    public int ImageCount { get; set; }
}

/// <summary>Issue #1052: hızlı ekleme formu; <see cref="Answers"/>[i] i. fotoğrafın isteğe bağlı cevap anahtarı.</summary>
public class StartQuickAddFormDto
{
    public List<IFormFile>? Photos { get; set; }

    public List<string?>? Answers { get; set; }

    public int GradeId { get; set; }

    public int? SubjectId { get; set; }
}

/// <summary>Issue #1018: aktarımlar listesi satırı ve takip ekranının başlığı.</summary>
/// <summary>#1432: list view shortcuts.</summary>
public enum BookImportListView
{
    All,
    /// <summary>#1431: waiting for page cleaning.</summary>
    Cleaning,
    /// <summary>Setup to confirm, failed, cost approval, or review with flagged tests.</summary>
    Attention,
}

public enum BookImportListSort
{
    Newest,
    Name,
    Flagged,
}

/// <summary>#1432: book imports list filters (all optional).</summary>
public sealed record BookImportListFilter(
    string? Search = null, int? GradeId = null, int? SubjectId = null,
    BookImportListView View = BookImportListView.All, BookImportListSort Sort = BookImportListSort.Newest, string? Tag = null);

/// <summary>Aktarım listesinin filtre sayıları (bütün görünür işler).</summary>
public class BookImportJobCountsDto
{
    public int Total { get; set; }
    public int AwaitingConfirmation { get; set; }
    /// <summary>#1431: awaiting confirmation and waiting for page cleaning (included in <see cref="AwaitingConfirmation"/>).</summary>
    public int AwaitingCleaning { get; set; }
    public int Failed { get; set; }
    /// <summary>#1432: listed jobs per status name (deferred ones excluded).</summary>
    public Dictionary<string, int> ByStatus { get; set; } = new();
    /// <summary>Issue #1231: sonraya bırakılan, incelemesi süren işler (<see cref="Total"/>'a dahil değil).</summary>
    public int Deferred { get; set; }
    /// <summary>#1440: tags used on the visible imports, with how many imports carry each (for the tag filter).</summary>
    public Dictionary<string, int> Tags { get; set; } = new();
}

/// <summary>#1440: the import's tags (replaces all).</summary>
public class SetBookImportTagsDto
{
    public List<string> Tags { get; set; } = new();
}

public class BookImportJobDto
{
    public Guid Id { get; set; }

    /// <summary>Issue #1052: <c>Book</c> ya da <c>QuickAdd</c>.</summary>
    public string Kind { get; set; } = string.Empty;

    /// <summary>Issue #1144: <c>Pdf</c> ya da <c>Images</c> (klasörden sayfa görselleri).</summary>
    public string Source { get; set; } = nameof(BookImportSource.Pdf);
    public string BookName { get; set; } = string.Empty;
    public int GradeId { get; set; }
    public int? SubjectId { get; set; }
    public int? BookId { get; set; }
    public string Status { get; set; } = string.Empty;
    public string Stage { get; set; } = string.Empty;
    /// <summary>Issue #1032: örnek kitapla demo; AI çağrısı ve hak yok.</summary>
    public bool IsDemo { get; set; }
    /// <summary>Issue #1032: öğretmenlere oynatılan demo kaynağı.</summary>
    public bool IsDemoSource { get; set; }
    /// <summary>Issue #1260: sayfalar temizlendi ve temiz görseller kullanılıyor; düzeltmede orijinal sayfa ayrıca gösterilir.</summary>
    public bool HasOriginalPages { get; set; }

    /// <summary>#1431: setup found a watermark / printed answer marks and the pages are not cleaned ("Awaiting cleaning").</summary>
    public bool CleaningRequired { get; set; }

    /// <summary>#1440: the owner's labels.</summary>
    public List<string> Tags { get; set; } = new();

    /// <summary>#1432: list rows only — the job's test count and tests waiting for review (flagged).</summary>
    public int? TestCount { get; set; }
    public int? FlaggedTests { get; set; }

    /// <summary>Issue #1259 / #1266: aktarımın açtığı testlerin öğretmen paylaşımı (kurulum onayında seçilir).</summary>
    public WorksheetTeacherSharing TeacherSharing { get; set; }
    public string? FileName { get; set; }
    public long FileSizeBytes { get; set; }
    public int? PageCount { get; set; }
    public int StageTotal { get; set; }
    public int StageProcessed { get; set; }
    public string? Message { get; set; }
    public string? Error { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? StartedAt { get; set; }
    public DateTime? FinishedAt { get; set; }
    /// <summary>İşin sahibi (Admin listesinde başkalarının işlerini ayırmak için).</summary>
    public int? OwnerId { get; set; }

    /// <summary>Issue #1024: bütçe beklenirken yeniden deneme zamanı.</summary>
    public DateTime? ResumeAt { get; set; }

    /// <summary>Issue #1231: kalan testler sonraya bırakıldı.</summary>
    public DateTime? DeferredAt { get; set; }

    /// <summary>
    /// Issue #1025: iş kuyrukta / çalışıyor görünüyor ama <c>BookImport:StallMinutes</c>'tan uzun süredir ilerlemedi
    /// (ör. API yeniden başlatıldı ve Hangfire işi geri almadı); takip ekranı "Yeniden dene" gösterir.
    /// </summary>
    public bool Stalled { get; set; }

    /// <summary>Issue #1024: yalnız Admin'e — işin toplam Claude maliyeti ve geçerli tavanı (null: tavan yok).</summary>
    public decimal? AiCostUsd { get; set; }
    public decimal? CostCeilingUsd { get; set; }
}

/// <summary>Issue #1018: takip ekranı — iş + test satırları.</summary>
public class BookImportJobDetailDto : BookImportJobDto
{
    /// <summary>Issue #1413: ek turların modelleri, tur sırasıyla (boş: kapalı).</summary>
    public IReadOnlyList<string> RecheckModels { get; set; } = [];

    public List<BookImportJobTestDto> Tests { get; set; } = new();

    /// <summary>Issue #1266: kurulum onayından sonra testlerin paylaşımı değiştirilebilir mi (iş bitmemiş, demo değil, kitap).</summary>
    public bool CanChangeSharing { get; set; }

    /// <summary>Issue #1266: paylaşım seçenekleri (kurulum onayındakiyle aynı kural).</summary>
    public bool CanShareWithSchool { get; set; }
    public bool CanShareWithAudience { get; set; }

    /// <summary>Issue #1024: yalnız Admin'e — aşama ve model bazında maliyet (Admin değilse boş).</summary>
    public List<BookImportCostDto> Costs { get; set; } = new();
}

/// <summary>Issue #1024: bir aşamanın bir modelle yaptığı Claude çağrılarının toplamı.</summary>
public class BookImportCostDto
{
    public string Stage { get; set; } = string.Empty;
    public string ModelId { get; set; } = string.Empty;
    public int Calls { get; set; }
    public long InputTokens { get; set; }
    public long OutputTokens { get; set; }
    public decimal CostUsd { get; set; }
}

public class BookImportJobTestDto
{
    /// <summary>Issue #1023: inceleme işlemleri (onay, silme, cevap) bu id ile.</summary>
    public int Id { get; set; }
    public int Order { get; set; }
    public int Unit { get; set; }
    public int TestNo { get; set; }
    public string? Title { get; set; }
    public string Status { get; set; } = string.Empty;
    public int QuestionsFound { get; set; }
    public int KeyAnswers { get; set; }
    public List<string> Flags { get; set; } = new();

    /// <summary>Issue #1022: taslak kaydedilen ve kırpma tekrarı olduğu için atlanan soru sayısı.</summary>
    public int QuestionsSaved { get; set; }
    public int DuplicatesSkipped { get; set; }

    /// <summary>Issue #1022: aktarım inceleme işaretleri (kod, dosya sayfaları, soru numaraları).</summary>
    public IReadOnlyList<Services.BookImport.BookImportReviewFlag> ReviewFlags { get; set; } = [];

    /// <summary>Issue #1023: taslak test (önizleme / işaretleme bağlantısı), dosya sayfaları ve cevapsız soru sayısı (onayı engeller).</summary>
    public int? WorksheetId { get; set; }
    public int? FileFrom { get; set; }
    public int? FileTo { get; set; }
    public int Answerless { get; set; }

    /// <summary>Issue #1270: işaretlemede elle düzeltildiyse ilk düzeltmenin zamanı.</summary>
    public DateTime? FixedAt { get; set; }

    /// <summary>Issue #1413: yapılmış yapay zekâ ek turu (0 = yalnız ilk tespit; 1 = Sonnet, 2 = Opus).</summary>
    public int RecheckRound { get; set; }

    /// <summary>
    /// Issue #1176: cevap anahtarının okunduğu dosya sayfası; eski kurulumda kitabın bütün anahtar sayfaları. Anahtar yoksa boş.
    /// </summary>
    public List<int> KeyPages { get; set; } = new();

    /// <summary>Issue #1024: yalnız Admin'e — testin soru aktarımı maliyeti.</summary>
    public decimal? CostUsd { get; set; }

    public string? Error { get; set; }
}

/// <summary>Issue #1023: incelemedeki testin sorusu (cevapsızlar için satır içi A–D seçici).</summary>
/// <summary>Issue #1231: "Sonra bakılacaklar" — sonraya bırakılan iş ve onaylanmamış testleri.</summary>
public class BookImportDeferredJobDto
{
    public Guid Id { get; set; }
    public string BookName { get; set; } = string.Empty;
    public int? PageCount { get; set; }
    public DateTime DeferredAt { get; set; }
    public int? OwnerId { get; set; }
    public List<BookImportDeferredTestDto> Tests { get; set; } = new();
}

public class BookImportDeferredTestDto
{
    public int Id { get; set; }
    public int Order { get; set; }
    public int Unit { get; set; }
    public int TestNo { get; set; }
    public string? Title { get; set; }
    public string Status { get; set; } = string.Empty;
    public int? FileFrom { get; set; }
    public int? FileTo { get; set; }
    public List<string> Flags { get; set; } = new();
    public IReadOnlyList<Services.BookImport.BookImportReviewFlag> ReviewFlags { get; set; } = [];
    public string? Error { get; set; }
}

public class BookImportReviewQuestionDto
{
    public int Id { get; set; }
    public string? Number { get; set; }
    public int FilePage { get; set; }
    public int OptionCount { get; set; }
    /// <summary>Önizleme: kırpılmış soru görseli.</summary>
    [Services.Storage.StorageUrl(Services.Storage.StorageArea.QuestionImage)]
    public string? ImageUrl { get; set; }
    /// <summary>Issue #1062: sorunun pasaj görseli (kitaptaki uyaran kutusu); yoksa null.</summary>
    [Services.Storage.StorageUrl(Services.Storage.StorageArea.QuestionImage)]
    public string? PassageImageUrl { get; set; }
    /// <summary>Doğru şıkkın sırası (A = 0); cevapsızsa null.</summary>
    public int? AnswerIndex { get; set; }
    /// <summary>
    /// Issue #1134: etkinlik taslağının etkileşim tipi (<c>matrixChoice</c>, <c>slotFill</c> …); çoktan seçmeli soruda null.
    /// Etkinliğin şıkkı ve anahtar cevabı yoktur; cevapsız onaylanır.
    /// </summary>
    public string? InteractionType { get; set; }
}

/// <summary>Issue #1032: öğretmenin demo durumu; <c>Available</c> kaynak seçili ve hak kaldıysa ya da süren demo varsa true.</summary>
public class BookImportDemoDto
{
    public bool Available { get; set; }
    public string? BookName { get; set; }
    public int Used { get; set; }
    public int Limit { get; set; }
    /// <summary>Bitmemiş demo: yeni başlatmak yerine buna dönülür.</summary>
    public Guid? ActiveJobId { get; set; }
}

public class SetBookImportDemoSourceDto
{
    public bool IsDemoSource { get; set; }
}

public class SetBookImportAnswerDto
{
    public int OptionIndex { get; set; }
}

/// <summary>Issue #1023: "Sorunsuz testleri onayla" sonucu; atlananlar ve nedeni (answerless / failed / notDraft).</summary>
public class ApproveAllBookImportResultDto
{
    public List<int> Approved { get; set; } = new();
    public List<BookImportSkippedTestDto> Skipped { get; set; } = new();

    /// <summary>Issue #1144: karışık soruların toplandığı yeni testin id'si (istenmediyse ya da onaylanan yoksa null).</summary>
    public int? CollectedTestId { get; set; }
}

/// <summary>Issue #1144: "hepsini onayla" gövdesi (isteğe bağlı); karışık sorularda <see cref="CollectTestName"/> yeni test adı.</summary>
public class ApproveAllBookImportDto
{
    [System.ComponentModel.DataAnnotations.MaxLength(200)]
    public string? CollectTestName { get; set; }
}

public record BookImportSkippedTestDto(int Id, string Reason);

/// <summary>Issue #1018 / #1019: başlangıç ekranındaki "Bu ay N/M kitap" kartı (Limit null = sınırsız).</summary>
public class BookImportQuotaDto
{
    public int? Limit { get; set; }
    public int Used { get; set; }
    public DateTime? ResetsAtUtc { get; set; }
    public bool Allowed { get; set; }

    /// <summary>Kullanıcının planı (#1019; ör. <c>free</c>). Sınır 0 ise arayüz demoya (#1032) yönlendirir.</summary>
    public string? PlanKey { get; set; }
}

/// <summary>Issue #1021: kurulum onay ekranı — kurulum özeti, üniteler ve düzenlenebilir test tablosu.</summary>
/// <summary>#1421: what the AI repair step did to the setup plan.</summary>
public class BookImportSetupRepairDto
{
    public int Before { get; set; }
    public int After { get; set; }
    public bool Applied { get; set; }
    public long InputTokens { get; set; }
    public long OutputTokens { get; set; }
    public decimal CostUsd { get; set; }
}

public class BookImportSetupDto
{
    /// <summary>Issue #1032: düzenlemeler kaydedilmez, kitap kaydı yazılmaz.</summary>
    public bool IsDemo { get; set; }

    /// <summary>#1417: kurulumun çalıştığı model (boş: varsayılan) ve kurulumu yeniden çalıştırırken seçilebilecek güçlü modeller.</summary>
    public string? SetupModel { get; set; }
    public IReadOnlyList<string> SetupModels { get; set; } = [];

    public Guid JobId { get; set; }
    public string BookName { get; set; } = string.Empty;
    public int? PageCount { get; set; }

    /// <summary>Basılı = dosya + ofset; null: basılı sayfa no okunamadı.</summary>
    public int? Offset { get; set; }

    public List<BookImportPageRangeDto> AnswerKeyRanges { get; set; } = new();
    public List<int> SelfAssessmentPages { get; set; } = new();
    public List<BookImportSetupUnitDto> Units { get; set; } = new();
    public List<string> OrphanKeys { get; set; } = new();

    /// <summary>Kitapta cevap anahtarı bulunamadı: sorular cevapsız aktarılır (devam / iptal).</summary>
    public bool NoAnswerKey { get; set; }

    /// <summary>#1421: the AI repair step (problems before / after, applied); null when the plan needed none.</summary>
    public BookImportSetupRepairDto? Repair { get; set; }

    /// <summary>#1219: "QR'dan al" kullanılabilir (ses hizmeti ayarlı ve çalışıyor).</summary>
    public bool QrKeysAvailable { get; set; }

    /// <summary>#1219: son "QR'dan al" okumasının ilerlemesi; hiç başlatılmadıysa null.</summary>
    public BookImportQrRunDto? QrRun { get; set; }

    /// <summary>#1234: sayfa temizliğinin sonucu; denenmediyse null.</summary>
    public BookImportCleaningDto? Cleaning { get; set; }

    /// <summary>#1431: watermark / printed answer marks seen in setup; null when not checked.</summary>
    public BookImportPrintedMarksDto? PrintedMarks { get; set; }

    /// <summary>#1431: the setup cannot be confirmed before cleaning (or with "go on without cleaning").</summary>
    public bool CleaningRequired { get; set; }

    /// <summary>#1234: "Sayfaları temizle" kullanılabilir (temizlik hizmeti ayarlı ve çalışıyor).</summary>
    public bool CleaningAvailable { get; set; }

    public decimal AiCostUsd { get; set; }
    public int SchemaRevision { get; set; }

    /// <summary>Aynı adlı mevcut kitap (onayda "mevcut kitabı kullan" ya da yeni ad seçilir).</summary>
    public BookImportBookRefDto? ExistingBook { get; set; }

    public List<BookImportSetupTestDto> Tests { get; set; } = new();

    /// <summary>Issue #1259: "Yalnız okulum" seçilebilir mi (aktaranın okulu var).</summary>
    public bool CanShareWithSchool { get; set; }

    /// <summary>Issue #1259: "Seçili okul ve öğretmenler" seçilebilir mi (admin).</summary>
    public bool CanShareWithAudience { get; set; }
}

public record BookImportPageRangeDto(int FileFrom, int FileTo);

/// <summary>#1431: Claude's watermark / printed answer mark check of sample test pages.</summary>
public class BookImportPrintedMarksDto
{
    public bool Watermark { get; set; }
    public bool AnswerMarks { get; set; }
    public List<int> CheckedPages { get; set; } = new();
    public List<int> WatermarkPages { get; set; } = new();
    public List<int> AnswerMarkPages { get; set; } = new();
    /// <summary>The job's page cleaning status (<see cref="BookImportCleaningDto.Status"/>); null when never tried.</summary>
    public string? CleaningStatus { get; set; }
    /// <summary>The book needs cleaning and it has not completed.</summary>
    public bool NeedsCleaning { get; set; }
}

/// <summary>#1234: sayfa temizliği; <c>Status</c>: Running, Done, NothingFound, Unavailable, Failed.</summary>
public class BookImportCleaningDto
{
    public string Status { get; set; } = string.Empty;
    /// <summary>Temizlik sürüyor (yarıda kalmışsa false; yeniden başlatılabilir).</summary>
    public bool Running { get; set; }
    public bool Watermark { get; set; }
    public int[]? MarkColour { get; set; }
    public bool ColourPicked { get; set; }
    public int Marks { get; set; }
    public int Pages { get; set; }
    public int Processed { get; set; }
    public bool UseOriginal { get; set; }
}

/// <summary>#1234: "Sayfaları temizle"; işaret rengi verilirse öğrenilmez, bu renk kullanılır.</summary>
public class StartBookImportCleaningDto
{
    public int[]? MarkColour { get; set; }
}

public class SetBookImportCleaningDto
{
    public bool UseOriginal { get; set; }
}

public record BookImportBookRefDto(int Id, string Name);

public class BookImportSetupUnitDto
{
    public int Unit { get; set; }
    public string? Title { get; set; }
    public int FileFrom { get; set; }
    public int FileTo { get; set; }
    public int? TopicId { get; set; }
    public string? TopicName { get; set; }
}

public class BookImportSetupTestDto
{
    public int Order { get; set; }
    public int Unit { get; set; }
    public int TestNo { get; set; }
    public string? Title { get; set; }
    public int? Minutes { get; set; }
    public int? FileFrom { get; set; }
    public int? FileTo { get; set; }
    public int? ExpectedQuestions { get; set; }

    /// <summary>Soru sırasıyla harf (A–E, okunamayan "?"); null anahtar yok.</summary>
    public string? AnswerKey { get; set; }

    /// <summary>"." uyumlu; harf ikinci okumanın değeri; "-" ikinci okumada yok.</summary>
    public string? KeyConflicts { get; set; }

    /// <summary>#1219: anahtarın kaynağı (<c>Book</c>, <c>Qr</c>, <c>Ai</c>, <c>Manual</c>); anahtar yoksa null.</summary>
    public string? KeySource { get; set; }

    /// <summary>#1219: testin sayfalarındaki ilk QR bağlantısı (yayıncının çözümleri); yoksa null.</summary>
    public string? QrLink { get; set; }

    /// <summary>#1219: QR bağlantısının okuyucusu var ("QR'dan al" bu testte denenebilir).</summary>
    public bool QrReadable { get; set; }

    public List<string> Flags { get; set; } = new();
}

/// <summary>#1219 "QR'dan al" arka plan okumasının ilerlemesi; okunan anahtarlar test satırlarına <c>Qr</c> kaynağıyla yazılır.</summary>
public class BookImportQrRunDto
{
    public bool Running { get; set; }
    public int Total { get; set; }
    public int Done { get; set; }

    /// <summary>Çözüm sayfası / ses alınamayan test sayısı.</summary>
    public int Failed { get; set; }
}

/// <summary>"AI ile bul" önerisi: anahtarsız testin (onay tablosundaki sıra) anahtarı. Kaydedilmez.</summary>
public class BookImportKeyMatchDto
{
    public int Order { get; set; }

    /// <summary>Sahipsiz anahtar satırından geldiyse etiketi ("5-36"); anahtar sayfasından okunduysa null.</summary>
    public string? Label { get; set; }

    public string AnswerKey { get; set; } = string.Empty;
    public string? KeyConflicts { get; set; }
}

public class BookImportKeyMatchResponseDto
{
    /// <summary>Bulunamadıysa null (öğretmen "Anahtar gir" ile yazar).</summary>
    public BookImportKeyMatchDto? Match { get; set; }

    /// <summary>İşin güncel toplam Claude maliyeti.</summary>
    public decimal AiCostUsd { get; set; }
}

/// <summary>Issue #1021: kurulum onayı. Listede olmayan test aktarılmaz; anahtar boş/null ise test cevapsız aktarılır.</summary>
public class ConfirmBookImportSetupDto
{
    public string? BookName { get; set; }

    /// <summary>#1431: confirm although setup found a watermark / printed answer marks and the pages are not cleaned.</summary>
    public bool SkipCleaning { get; set; }

    /// <summary>Aynı adlı mevcut kitabı kullan (kayıt kümeleri boşsa kurulumla doldurulur).</summary>
    public int? ExistingBookId { get; set; }

    public List<ConfirmBookImportTestDto> Tests { get; set; } = new();

    /// <summary>
    /// Issue #1259: aktarımın açtığı testlerin öğretmen paylaşımı (boşsa Private). <c>BookAudience</c> yalnız admin; seçilen
    /// okul / öğretmenler (<see cref="Audience"/>) kitabın erişim listesine eklenir. <c>SchoolOnly</c> aktaranın okulunu ister.
    /// </summary>
    public WorksheetTeacherSharing? TeacherSharing { get; set; }

    public ExamApp.Api.Models.Dtos.Labeling.BookAudienceSaveDto? Audience { get; set; }
}

/// <summary>Issue #1266: kurulum onayından sonra testlerin paylaşımını değiştirme (onaylanmamış testlere ve sonrakilere uygulanır).</summary>
public class SetBookImportSharingDto
{
    public WorksheetTeacherSharing TeacherSharing { get; set; }

    public ExamApp.Api.Models.Dtos.Labeling.BookAudienceSaveDto? Audience { get; set; }
}

public class ConfirmBookImportTestDto
{
    public int Order { get; set; }
    public string? Title { get; set; }
    public int? Minutes { get; set; }
    public int FileFrom { get; set; }
    public int FileTo { get; set; }
    public string? AnswerKey { get; set; }

    /// <summary>#1219: anahtarın kaynağı (<c>Book</c>, <c>Qr</c>, <c>Ai</c>, <c>Manual</c>); boşsa kurulumdaki anahtar değişmediyse onun kaynağı, değiştiyse elle.</summary>
    public string? KeySource { get; set; }
}

/// <summary>Issue #1023 "İşaretlemede düzelt": sayfanın işaretleme ekranında düzeltilen soruları (boş = sayfanın taslaklarını sil).</summary>
public class ReplaceBookImportPageDto
{
    [System.ComponentModel.DataAnnotations.MaxLength(Services.Labeling.LabelingBankService.MaxQuestions)]
    public List<Labeling.LabelingBankQuestionDto> Questions { get; set; } = new();

    /// <summary>
    /// Issue #1293: tuvalde kalan etkinlik kutuları (sayfa pikseli). Verilirse sayfanın bunlarla örtüşmeyen etkinlik taslakları
    /// silinir; verilmezse (eski istemci) etkinlik taslaklarına dokunulmaz.
    /// </summary>
    [System.ComponentModel.DataAnnotations.MaxLength(Services.Labeling.LabelingBankService.MaxQuestions)]
    public List<Labeling.LabelingBankBoxDto>? Activities { get; set; }

    /// <summary>
    /// Tuvalde çizilip sorulara bağlanan pasajlar (<see cref="Questions"/> sırasıyla); yeni taslaklar pasajla kaydedilir.
    /// Verilmezse sorular pasajsız kaydedilir.
    /// </summary>
    [System.ComponentModel.DataAnnotations.MaxLength(Services.Labeling.LabelingBankService.MaxQuestions)]
    public List<Labeling.LabelingBankPassageDto>? Passages { get; set; }
}

/// <summary>Issue #1023: sayfa düzeltmesinin sonucu — kaydedilen, kırpması bankada olduğu için atlanan, silinen eski taslak ve cevapsız soru sayısı.</summary>
public class BookImportPageFixDto
{
    public int Saved { get; set; }
    public int Duplicates { get; set; }
    public int Removed { get; set; }
    public int Answerless { get; set; }
}

/// <summary>
/// Issue #1173: düzeltilen sayfanın yaşayan taslağı. Kutu sayfa pikseli (bilinmiyorsa null); doğru şık sırası, yoksa -1.
/// </summary>
public class BookImportPageDraftDto
{
    public int QuestionId { get; set; }
    public int Number { get; set; }
    public int? X { get; set; }
    public int? Y { get; set; }
    public int? Width { get; set; }
    public int? Height { get; set; }
    public int CorrectOptionIndex { get; set; } = -1;

    /// <summary>Taslağın bağlı olduğu pasaj kutusu (sayfa pikseli); yoksa null. Aynı pasajı paylaşan taslaklarda Id aynıdır.</summary>
    public BookImportPageDraftPassageDto? Passage { get; set; }
}

public class BookImportPageDraftPassageDto
{
    public int Id { get; set; }
    public int X { get; set; }
    public int Y { get; set; }
    public int Width { get; set; }
    public int Height { get; set; }
}

/// <summary>Issue #1056: kitap aktarımı ve hızlı ekleme maliyet raporu (yalnız Admin).</summary>
public class BookImportCostReportDto
{
    public DateOnly From { get; set; }
    public DateOnly To { get; set; }
    public BookImportCostTotalsDto Totals { get; set; } = new();
    public List<BookImportCostUserDto> Users { get; set; } = [];
    public int JobCount { get; set; }
    public List<BookImportCostJobDto> Jobs { get; set; } = [];
    public List<BookImportCostDto> Stages { get; set; } = [];
}

public class BookImportCostTotalsDto
{
    public int Jobs { get; set; }
    public int Pages { get; set; }
    public int QuestionsSaved { get; set; }
    public decimal CostUsd { get; set; }

    /// <summary>Kaydedilen soru yoksa null.</summary>
    public decimal? CostPerQuestionUsd { get; set; }
}

public class BookImportCostUserDto
{
    public int UserId { get; set; }

    /// <summary>auth-api çözemezse null; ekran kullanıcı id'sini gösterir.</summary>
    public string? FullName { get; set; }
    public string? Role { get; set; }
    public string? PlanKey { get; set; }
    public string? PlanName { get; set; }
    public int Jobs { get; set; }
    public decimal CostUsd { get; set; }
}

public class BookImportCostJobDto
{
    public Guid Id { get; set; }
    public string Kind { get; set; } = string.Empty;
    public string BookName { get; set; } = string.Empty;
    public int OwnerId { get; set; }
    public string? OwnerName { get; set; }
    public DateTime CreatedAt { get; set; }
    public string Status { get; set; } = string.Empty;
    public int Pages { get; set; }
    public int QuestionsSaved { get; set; }

    /// <summary>İşin yalnız seçilen aralıktaki çağrılarının maliyeti.</summary>
    public decimal CostUsd { get; set; }
}

/// <summary>Issue #1265: aktarım akışı; <c>afterId</c> / <c>afterCallId</c> ile yalnız yeni satırlar döner.</summary>
public class BookImportActivityDto
{
    public List<BookImportEventDto> Events { get; set; } = new();

    /// <summary>Yapay zekâ çağrıları (<c>calls=true</c> istenince); yoksa null.</summary>
    public List<BookImportCallDto>? Calls { get; set; }
}

public class BookImportEventDto
{
    public long Id { get; set; }
    public DateTime At { get; set; }
    public string Stage { get; set; } = string.Empty;
    public string Code { get; set; } = string.Empty;

    /// <summary>Olayın değerleri (camelCase JSON nesnesi); değersiz olayda null.</summary>
    public System.Text.Json.JsonElement? Data { get; set; }
}

public class BookImportCallDto
{
    public long Id { get; set; }
    public DateTime At { get; set; }
    public string Stage { get; set; } = string.Empty;
    public int? TestId { get; set; }
    public string ModelId { get; set; } = string.Empty;
    public long InputTokens { get; set; }
    public long OutputTokens { get; set; }
    public decimal CostUsd { get; set; }
}
