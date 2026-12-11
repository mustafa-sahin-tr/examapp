using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ExamApp.Api.Data;
using ExamApp.Api.Helpers;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Models.Dtos.Labeling;
using ExamApp.Api.Services.BookImport;
using ExamApp.Api.Services.Entitlements;
using ExamApp.Api.Services.Labeling;
using ExamApp.Api.Services.Teachers.Authorization;
using ExamApp.Foundation.Localization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.Extensions.Localization;

namespace ExamApp.Api.Controllers;

/// <summary>
/// Issue #1018 (epic #1017): kitaptan aktarım — PDF yükle, işleri listele, bir işi takip et. Yükleme #1087'den beri planın
/// <c>book-import</c> hakkına bağlı (Admin ve QuestionTrainer muaf; onaylı öğretmen policy'si). Kullanıcı yalnız kendi işlerini
/// görür, Admin hepsini; başkasının işi 404.
/// </summary>
[ApiController]
[Route("api/book-imports")]
// Issue #1032: demo işleri her öğretmene açık. Issue #1087: gerçek aktarım uçları rol yerine book-import planına bağlı (Admin ve
// QuestionTrainer muaf); yükleme aylık sınıra, yeniden deneme ve düzeltme yalnız "planda var mı"ya bakar.
[Authorize(Roles = "Admin,QuestionTrainer,Teacher")]
[Authorize(Policy = ApprovedTeacherPolicies.TeacherCapability)]
public class BookImportController : BaseController
{
    private readonly IBookImportService _service;
    private readonly IStringLocalizer<Messages> _localizer;

    public BookImportController(IBookImportService service, IStringLocalizer<Messages>? localizer = null)
    {
        _service = service;
        _localizer = localizer ?? FallbackMessageLocalizer.Instance;
    }

    [HttpPost]
    [RequiresEntitlement(EntitlementFeatures.BookImport)]
    [RequestSizeLimit(BookImportService.MaxUploadBytesCeiling + 1_000_000)]
    [RequestFormLimits(MultipartBodyLengthLimit = BookImportService.MaxUploadBytesCeiling + 1_000_000)]
    [Consumes("multipart/form-data")]
    public async Task<IActionResult> Start([FromForm] StartBookImportFormDto request, CancellationToken ct)
    {
        if (request?.File is not { Length: > 0 } file)
            return BadRequest(new { message = _localizer["bookImport.fileRequired"].Value });

        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });

        await using var content = file.OpenReadStream();
        var result = await _service.StartAsync(owner,
            new StartBookImportRequest(request.BookName ?? string.Empty, request.GradeId, request.SubjectId, file.FileName, file.Length, content), ct);

        return result.Error switch
        {
            StartBookImportError.None => Ok(result.Job),
            StartBookImportError.QuotaReached => QuotaReached(result.Quota),
            var error => BadRequest(new { code = $"bookImport.{Camel(error)}", message = _localizer[$"bookImport.{Camel(error)}"].Value }),
        };
    }

    /// <summary>
    /// Issue #1122: büyük PDF'i Cloudflare'in 100 MB istek sınırına takılmadan yüklemek için parçalı oturum açar. Kurallar tek istekli
    /// yüklemeyle aynı (ad, sınıf, ders, boyut, aylık hak); dönüşteki parça boyutuyla dosya bölünüp sırayla gönderilir.
    /// </summary>
    [HttpPost("uploads")]
    [RequiresEntitlement(EntitlementFeatures.BookImport)]
    public async Task<IActionResult> BeginUpload([FromBody] BeginBookImportUploadDto request, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });

        var result = await _service.BeginUploadAsync(owner,
            new BeginBookImportUploadRequest(request.BookName ?? string.Empty, request.GradeId, request.SubjectId, request.FileName,
                request.FileSizeBytes, request.Source, request.ImageCount), ct);
        return result.Error switch
        {
            StartBookImportError.None => Ok(result.Upload),
            StartBookImportError.QuotaReached => QuotaReached(result.Quota),
            var error => BadRequest(new { code = $"bookImport.{Camel(error)}", message = _localizer[$"bookImport.{Camel(error)}"].Value }),
        };
    }

    /// <summary>
    /// Issue #1122: bir parça (gövde ham bayt, 1'den numaralı). Aynı parçayı yeniden göndermek üzerine yazar. Issue #1144: görsel
    /// oturumunda parça = sayfa görseli (en çok 15 MB, JPEG / PNG / WebP, en az 1000 px genişlik).
    /// </summary>
    [HttpPut("uploads/{id:guid}/parts/{partNumber:int}")]
    [RequiresEntitlement(EntitlementFeatures.BookImport)]
    [RequestSizeLimit(BookImportService.UploadPartSizeBytes + 1)]
    public async Task<IActionResult> UploadPart(Guid id, int partNumber, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        if (Request.ContentLength is not { } length || length <= 0 || length > BookImportService.UploadPartSizeBytes)
            return InvalidPart();

        using var content = new MemoryStream((int)length);
        await Request.Body.CopyToAsync(content, ct);
        return await _service.UploadPartAsync(owner, id, partNumber, content, ct) switch
        {
            BookImportUploadPartResult.Ok => NoContent(),
            BookImportUploadPartResult.NotFound => UploadNotFound(),
            BookImportUploadPartResult.NotPdf => BadRequest(new { code = "bookImport.notPdf", message = _localizer["bookImport.notPdf"].Value }),
            // Issue #1144: sayfa görseli.
            BookImportUploadPartResult.NotImage => BadRequest(new { code = "bookImport.notImage", message = _localizer["bookImport.notImage"].Value }),
            BookImportUploadPartResult.ImageTooSmall => BadRequest(new
            {
                code = "bookImport.imageTooSmall",
                message = _localizer["bookImport.imageTooSmall", BookImportService.MinPageImageWidth].Value,
            }),
            BookImportUploadPartResult.LooseImageTooSmall => BadRequest(new
            {
                code = "bookImport.looseImageTooSmall",
                message = _localizer["bookImport.looseImageTooSmall", BookImportService.MinLooseImageWidth].Value,
            }),
            _ => InvalidPart(),
        };
    }

    /// <summary>Issue #1122: parçaları birleştirir ve aktarım işini başlatır (dönüş tek istekli yüklemeyle aynı).</summary>
    [HttpPost("uploads/{id:guid}/complete")]
    [RequiresEntitlement(EntitlementFeatures.BookImport)]
    public async Task<IActionResult> CompleteUpload(Guid id, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });

        var result = await _service.CompleteUploadAsync(owner, id, ct);
        return result.Error switch
        {
            CompleteBookImportUploadError.None => Ok(result.Job),
            CompleteBookImportUploadError.NotFound => UploadNotFound(),
            CompleteBookImportUploadError.QuotaReached => QuotaReached(result.Quota),
            CompleteBookImportUploadError.Incomplete => Conflict(new { code = "bookImport.uploadIncomplete", message = _localizer["bookImport.uploadIncomplete"].Value }),
            _ => BadRequest(new { code = "bookImport.notPdf", message = _localizer["bookImport.notPdf"].Value }),
        };
    }

    /// <summary>Issue #1122: yarım yüklemeyi bırakır; parçalar silinir.</summary>
    [HttpDelete("uploads/{id:guid}")]
    public async Task<IActionResult> AbortUpload(Guid id, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return await _service.AbortUploadAsync(owner, id, ct) ? NoContent() : UploadNotFound();
    }

    [HttpGet]
    [ProducesResponseType(typeof(List<BookImportJobDto>), StatusCodes.Status200OK)]
    public async Task<IActionResult> List([FromQuery] int take = 50, [FromQuery] BookImportJobStatus? status = null,
        [FromQuery] string? q = null, [FromQuery] int? gradeId = null, [FromQuery] int? subjectId = null,
        [FromQuery] BookImportListView view = BookImportListView.All, [FromQuery] BookImportListSort sort = BookImportListSort.Newest,
        [FromQuery] string? tag = null, CancellationToken ct = default)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return Ok(await _service.ListAsync(owner, take, ct, status, new BookImportListFilter(q, gradeId, subjectId, view, sort, tag)));
    }

    /// <summary>Listenin filtre sayıları (onay bekleyen, başarısız, toplam) — yüklenen sayfadan bağımsız.</summary>
    [HttpGet("counts")]
    [ProducesResponseType(typeof(BookImportJobCountsDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> Counts(CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return Ok(await _service.CountsAsync(owner, ct));
    }

    /// <summary>Issue #1231: "Sonra bakılacaklar" — sonraya bırakılan işler ve onaylanmamış testleri.</summary>
    [HttpGet("deferred")]
    [ProducesResponseType(typeof(List<BookImportDeferredJobDto>), StatusCodes.Status200OK)]
    public async Task<IActionResult> Deferred(CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return Ok(await _service.ListDeferredAsync(owner, ct));
    }

    /// <summary>Issue #1032: örnek kitapla demonun durumu.</summary>
    [HttpGet("demo")]
    public async Task<IActionResult> GetDemo(CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return Ok(await _service.GetDemoAsync(owner, ct));
    }

    /// <summary>Issue #1032: demoyu başlatır; bitmemiş demo varsa ona döner. AI çağrısı ve hak kullanımı yok.</summary>
    [HttpPost("demo")]
    public async Task<IActionResult> StartDemo(CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        var result = await _service.StartDemoAsync(owner, ct);
        return result.Error switch
        {
            StartBookImportDemoError.None => Ok(result.Job),
            StartBookImportDemoError.LimitReached => Conflict(new { code = "bookImport.demoLimitReached", message = _localizer["bookImport.demoLimitReached"].Value }),
            _ => NotFound(new { code = "bookImport.demoUnavailable", message = _localizer["bookImport.demoUnavailable"].Value }),
        };
    }

    /// <summary>
    /// #1431: Claude looks at sample test pages of an existing import (original images) for a watermark / printed answer marks
    /// and stores the result; a job awaiting setup confirmation then waits for cleaning. Used to find the books imported while
    /// page cleaning was unavailable. 503 Claude not configured, 429 budget.
    /// </summary>
    [HttpPost("{id:guid}/printed-marks")]
    [Authorize(Roles = "Admin")]
    [ProducesResponseType(typeof(BookImportPrintedMarksDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> CheckPrintedMarks(Guid id, [FromServices] BookPrintedMarksService marks, CancellationToken ct)
    {
        var result = await marks.CheckAsync(id, ct);
        return result.Error switch
        {
            PrintedMarksCheckError.None when result.Marks is not null => Ok(result.Marks),
            PrintedMarksCheckError.None => StatusCode(StatusCodes.Status502BadGateway,
                new { code = "bookImport.keyMatchFailed", message = _localizer["bookImport.keyMatchFailed"].Value }),
            PrintedMarksCheckError.NotFound => NotFound(new { message = _localizer["bookImport.notFound"].Value }),
            PrintedMarksCheckError.Budget => StatusCode(StatusCodes.Status429TooManyRequests,
                new { code = "bookImport.keyMatchBudget", message = _localizer["bookImport.keyMatchBudget"].Value }),
            _ => StatusCode(StatusCodes.Status503ServiceUnavailable,
                new { code = "bookImport.keyMatchNotConfigured", message = _localizer["bookImport.keyMatchNotConfigured"].Value }),
        };
    }

    /// <summary>Issue #1032: öğretmenlere oynatılacak kaynak işi seçer; önceki seçim kalkar.</summary>
    [HttpPut("{id:guid}/demo-source")]
    [Authorize(Roles = "Admin")]
    public async Task<IActionResult> SetDemoSource(Guid id, [FromBody] SetBookImportDemoSourceDto request, CancellationToken ct) =>
        await _service.SetDemoSourceAsync(id, request.IsDemoSource, ct) switch
        {
            SetBookImportDemoSourceResult.Ok => NoContent(),
            SetBookImportDemoSourceResult.NotEligible => BadRequest(new { code = "bookImport.demoSourceNotEligible", message = _localizer["bookImport.demoSourceNotEligible"].Value }),
            _ => NotFound(),
        };

    /// <summary>
    /// Issue #1133: incelenmiş kitap sayfalarının eğitim verisi. <paramref name="dryRun"/> (varsayılan) yalnız özet döner;
    /// false iken sayfa görselleri + <c>manifest.json</c> ZIP olarak iner (question-detector
    /// <c>training/import_book_export.py</c> veri setine yazar). <paramref name="jobId"/> boşsa bütün kitap işleri.
    /// </summary>
    [HttpGet("training-export")]
    [Authorize(Roles = "Admin")]
    [ProducesResponseType(typeof(BookImportTrainingSummaryDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> TrainingExport([FromServices] IBookImportTrainingExport export, [FromQuery] Guid? jobId,
        [FromQuery] bool dryRun = true, CancellationToken ct = default)
    {
        if (dryRun)
            return Ok(await export.SummarizeAsync(jobId, ct));
        // Sayfalar yüzlerce MB olabilir: geçici dosyaya yazılır, yanıt bitince silinir.
        var file = new FileStream(Path.GetTempFileName(), FileMode.Create, FileAccess.ReadWrite, FileShare.None, 81920,
            FileOptions.DeleteOnClose | FileOptions.Asynchronous);
        try
        {
            await export.WriteZipAsync(jobId, file, ct);
            file.Position = 0;
            return File(file, "application/zip", $"book-import-training-{DateTime.UtcNow:yyyyMMdd-HHmm}.zip");
        }
        catch
        {
            await file.DisposeAsync();
            throw;
        }
    }

    [HttpGet("quota")]
    public async Task<IActionResult> Quota(CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return Ok(await _service.GetQuotaAsync(owner, ct));
    }

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        var job = await _service.GetAsync(owner, id, ct);
        return job is null ? NotFound(new { message = _localizer["bookImport.notFound"].Value }) : Ok(job);
    }

    /// <summary>Issue #1265: aktarımın zaman damgalı akışı; ekran <c>afterId</c> / <c>afterCallId</c> ile yalnız yenileri yoklar.</summary>
    [HttpGet("{id:guid}/events")]
    [ProducesResponseType(typeof(BookImportActivityDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetActivity(Guid id, [FromQuery] long afterId = 0, [FromQuery] bool calls = false,
        [FromQuery] long afterCallId = 0, CancellationToken ct = default)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        var activity = await _service.GetActivityAsync(owner, id, afterId, calls, afterCallId, ct);
        return activity is null ? NotFound(new { message = _localizer["bookImport.notFound"].Value }) : Ok(activity);
    }

    /// <summary>
    /// Issue #1266: kurulum onayından sonra testlerin paylaşımını değiştirir (onaylanmamış taslaklara ve sonra alınacaklara);
    /// doğrulama kurulum onayıyla aynı. 409 iş bitti / iptal / onay öncesi.
    /// </summary>
    [HttpPut("{id:guid}/sharing")]
    public async Task<IActionResult> SetSharing(Guid id, [FromBody] SetBookImportSharingDto request, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        var result = await _service.SetSharingAsync(owner, id, request ?? new SetBookImportSharingDto(), ct);
        return result.Error switch
        {
            SetBookImportSharingError.None => Ok(new { updatedDrafts = result.UpdatedDrafts }),
            SetBookImportSharingError.NotFound => NotFound(new { message = _localizer["bookImport.notFound"].Value }),
            SetBookImportSharingError.InvalidState => Conflict(new
            {
                code = "bookImport.sharingLocked", message = _localizer["bookImport.sharingLocked"].Value,
            }),
            _ => BadRequest(new { code = result.Code, message = _localizer[result.Code ?? "bookImport.invalidSharing"].Value }),
        };
    }

    /// <summary>
    /// Issue #1020: işin sayfa görseli (WebP); iş sahibine (ve Admin'e). #1358: <c>width</c> (64–800) verilirse küçük resim döner
    /// (onay ekranında satır başına önizleme).
    /// </summary>
    [HttpGet("{id:guid}/pages/{filePage:int}")]
    public async Task<IActionResult> GetPage(Guid id, int filePage, [FromQuery] bool original = false,
        [FromQuery] int? width = null, CancellationToken ct = default)
    {
        if (width is < ThumbnailMinWidth or > ThumbnailMaxWidth)
            return BadRequest(new { message = $"width must be between {ThumbnailMinWidth} and {ThumbnailMaxWidth}." });
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        var image = await _service.GetPageImageAsync(owner, id, filePage, ct, original);
        if (image is null)
            return NotFound(new { message = _localizer["bookImport.notFound"].Value });
        if (width is not { } w)
            return File(image, "image/webp");

        await using (image)
        {
            using var buffer = new MemoryStream();
            await image.CopyToAsync(buffer, ct);
            return File(SkiaImaging.Thumbnail(buffer.ToArray(), w), "image/webp");
        }
    }

    private const int ThumbnailMinWidth = 64;
    private const int ThumbnailMaxWidth = 800;

    /// <summary>Issue #1021: kurulum onay ekranı (testler, cevap anahtarı, üniteler); kurulum yoksa 404.</summary>
    [HttpGet("{id:guid}/setup")]
    [ProducesResponseType(typeof(BookImportSetupDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetSetup(Guid id, [FromServices] IAudioTranscriber transcriber,
        [FromServices] IEnumerable<IQrKeyReader> qrReaders, [FromServices] IPageCleaner pageCleaner, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        var setup = await _service.GetSetupAsync(owner, id, ct);
        if (setup is null)
            return NotFound(new { message = _localizer["bookImport.notFound"].Value });

        // #1219: QR'ı okuyucusu olan test var mı; varsa ses hizmeti denetlenir ("QR'dan al" yalnız ikisi de varsa görünür).
        var readers = qrReaders.ToList();
        foreach (var test in setup.Tests)
            test.QrReadable = Uri.TryCreate(test.QrLink, UriKind.Absolute, out var link) && readers.Any(r => r.Handles(link));
        setup.QrKeysAvailable = !setup.IsDemo && setup.Tests.Any(t => t.QrReadable) && await transcriber.IsAvailableAsync(ct);
        setup.CleaningAvailable = !setup.IsDemo && await pageCleaner.IsAvailableAsync(ct);
        return Ok(setup);
    }

    /// <summary>
    /// #1234: kurulum onayı beklerken "Sayfaları temizle" (filigran + renkli cevap işaretleri), isteğe bağlı seçilen işaret rengiyle;
    /// arka planda çalışır, kurulum ekranı <c>cleaning</c>'i izler. 202 başladı; 409 onay beklemiyor ya da temizlik sürüyor, 503
    /// hizmet yok.
    /// </summary>
    [HttpPost("{id:guid}/setup/clean")]
    [ProducesResponseType(StatusCodes.Status202Accepted)]
    public async Task<IActionResult> StartCleaning(Guid id, [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] StartBookImportCleaningDto? request,
        [FromServices] BookPageCleaningService cleaning, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        if (await _service.GetSetupAsync(owner, id, ct) is null)
            return NotFound(new { message = _localizer["bookImport.notFound"].Value });
        var colour = request?.MarkColour;
        if (colour is not null && (colour.Length != 3 || colour.Any(c => c is < 0 or > 255)))
            return BadRequest(new { code = "bookImport.invalidColour", message = _localizer["bookImport.invalidSetup"].Value });
        return CleaningResult(await cleaning.StartAsync(id, colour, ct), Accepted());
    }

    /// <summary>#1234: "Orijinal sayfaları kullan" — soru aktarımı orijinal ya da temiz sayfalardan.</summary>
    [HttpPut("{id:guid}/setup/clean")]
    public async Task<IActionResult> SetCleaning(Guid id, [FromBody] SetBookImportCleaningDto request,
        [FromServices] BookPageCleaningService cleaning, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        if (await _service.GetSetupAsync(owner, id, ct) is null)
            return NotFound(new { message = _localizer["bookImport.notFound"].Value });
        return CleaningResult(await cleaning.SetUseOriginalAsync(id, request?.UseOriginal ?? false, ct), NoContent());
    }

    private IActionResult CleaningResult(PageCleaningError error, IActionResult ok) => error switch
    {
        PageCleaningError.None => ok,
        PageCleaningError.Running => Conflict(new { code = "bookImport.cleaningRunning", message = _localizer["bookImport.cleaningRunning"].Value }),
        PageCleaningError.NotAvailable => StatusCode(StatusCodes.Status503ServiceUnavailable,
            new { code = "bookImport.cleaningUnavailable", message = _localizer["bookImport.cleaningUnavailable"].Value }),
        _ => Conflict(new { code = "bookImport.notAwaitingSetup", message = _localizer["bookImport.notAwaitingSetup"].Value }),
    };

    /// <summary>
    /// Issue #1021: kurulumu onayla — hak düşer, kitap kaydı yazılır, soru aktarımı başlar. 409: aynı adlı kitap var
    /// (<c>existingBook</c>; mevcut kitabı kullan ya da yeni ad), 429: aylık hak doldu.
    /// </summary>
    [HttpPost("{id:guid}/setup/confirm")]
    public async Task<IActionResult> ConfirmSetup(Guid id, [FromBody] ConfirmBookImportSetupDto request, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });

        var result = await _service.ConfirmSetupAsync(owner, id, request ?? new ConfirmBookImportSetupDto(), ct);
        return result.Error switch
        {
            ConfirmSetupError.None => Ok(result.Job),
            ConfirmSetupError.NotFound => NotFound(new { message = _localizer["bookImport.notFound"].Value }),
            ConfirmSetupError.InvalidState => Conflict(new { code = "bookImport.notAwaitingSetup", message = _localizer["bookImport.notAwaitingSetup"].Value }),
            ConfirmSetupError.NameTaken => Conflict(new
            {
                code = "bookImport.bookNameTaken",
                existingBook = result.ExistingBook,
                message = _localizer["bookImport.bookNameTaken"].Value,
            }),
            ConfirmSetupError.QuotaReached => QuotaReached(result.Quota),
            ConfirmSetupError.CleaningRequired => Conflict(new
            {
                code = "bookImport.cleaningRequired",
                message = _localizer["bookImport.cleaningRequired"].Value,
            }),
            _ => BadRequest(new { code = result.Code, message = _localizer[result.Code ?? "bookImport.invalidSetup"].Value }),
        };
    }

    /// <summary>
    /// Onay ekranında anahtarsız testte "AI ile bul": testi bulunamamış anahtar satırlarından ya da anahtar sayfalarından testin anahtarını
    /// önerir; kaydetmez (öneri ekranda doldurulur, onayla gider). Bulunamazsa <c>match</c> null. 409 kurulum onayı beklemiyor, 429
    /// bütçe doldu, 502 Claude yanıtı alınamadı.
    /// </summary>
    [HttpPost("{id:guid}/setup/tests/{order:int}/ai-key")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    [ProducesResponseType(typeof(BookImportKeyMatchResponseDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> FindKeyWithAi(Guid id, int order, [FromServices] BookKeyMatchService matcher, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        // Görünürlük (sahip / admin) kurulum okumasıyla denetlenir.
        if (await _service.GetSetupAsync(owner, id, ct) is null)
            return NotFound(new { message = _localizer["bookImport.notFound"].Value });

        var result = await matcher.FindAsync(id, order, ct);
        return result.Error switch
        {
            KeyMatchError.None => Ok(new BookImportKeyMatchResponseDto { Match = result.Match, AiCostUsd = result.AiCostUsd }),
            KeyMatchError.NotFound => NotFound(new { message = _localizer["bookImport.notFound"].Value }),
            KeyMatchError.InvalidState => Conflict(new { code = "bookImport.notAwaitingSetup", message = _localizer["bookImport.notAwaitingSetup"].Value }),
            KeyMatchError.Budget => StatusCode(StatusCodes.Status429TooManyRequests,
                new { code = "bookImport.keyMatchBudget", message = _localizer["bookImport.keyMatchBudget"].Value }),
            KeyMatchError.NotConfigured => StatusCode(StatusCodes.Status503ServiceUnavailable,
                new { code = "bookImport.keyMatchNotConfigured", message = _localizer["bookImport.keyMatchNotConfigured"].Value }),
            _ => StatusCode(StatusCodes.Status502BadGateway,
                new { code = "bookImport.keyMatchFailed", message = _localizer["bookImport.keyMatchFailed"].Value }),
        };
    }

    /// <summary>
    /// #1219 onay ekranında "QR'dan al": anahtarı olmayan testlerin (<paramref name="order"/> verilirse yalnız onun) sayfasındaki QR
    /// bağlantısından yayıncının çözümlerini arka planda okur (ses kayıtları yazıya çevrilir, harf öğretmenin söylediği); okunan
    /// anahtar test satırına <c>Qr</c> kaynağıyla yazılır, onay ekranı ilerlemeyi (<c>qrRun</c>) izler. 202 başladı; 404 QR'ı
    /// okunabilir anahtarsız test yok, 409 kurulum onayı beklemiyor ya da okuma zaten sürüyor, 503 ses hizmeti yok.
    /// </summary>
    [HttpPost("{id:guid}/setup/qr-keys")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    [ProducesResponseType(typeof(BookImportQrRunDto), StatusCodes.Status202Accepted)]
    public async Task<IActionResult> StartQrKeys(Guid id, [FromQuery] int? order, [FromServices] BookQrKeyService qrKeys,
        CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        if (await _service.GetSetupAsync(owner, id, ct) is null)
            return NotFound(new { message = _localizer["bookImport.notFound"].Value });

        var result = await qrKeys.StartAsync(id, order, ct);
        return result.Error switch
        {
            QrKeyError.None => Accepted(new BookImportQrRunDto { Running = true, Total = result.Run!.Orders.Count }),
            QrKeyError.NotFound or QrKeyError.NoQr => NotFound(new { code = "bookImport.qrKeyNoQr", message = _localizer["bookImport.qrKeyNoQr"].Value }),
            QrKeyError.Running => Conflict(new { code = "bookImport.qrKeysRunning", message = _localizer["bookImport.qrKeysRunning"].Value }),
            QrKeyError.NotAvailable => StatusCode(StatusCodes.Status503ServiceUnavailable,
                new { code = "bookImport.qrKeyNotAvailable", message = _localizer["bookImport.qrKeyNotAvailable"].Value }),
            _ => Conflict(new { code = "bookImport.notAwaitingSetup", message = _localizer["bookImport.notAwaitingSetup"].Value }),
        };
    }

    /// <summary>
    /// İşi iptal et (#1021 onay bekleyen, ör. cevap anahtarı bulunamadı; #1025 kuyrukta / çalışan / bekleyen / hatalı).
    /// <paramref name="deleteDrafts"/>: onaylanmamış taslak testler ve soruları da silinir.
    /// </summary>
    [HttpPost("{id:guid}/cancel")]
    public async Task<IActionResult> Cancel(Guid id, [FromQuery] bool deleteDrafts = false, CancellationToken ct = default)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return await _service.CancelAsync(owner, id, deleteDrafts, ct) switch
        {
            CancelBookImportResult.Cancelled => NoContent(),
            CancelBookImportResult.NotFound => NotFound(new { message = _localizer["bookImport.notFound"].Value }),
            _ => Conflict(new { code = "bookImport.notCancellable", message = _localizer["bookImport.notCancellable"].Value }),
        };
    }

    /// <summary>Issue #1025: hatalı ya da takılmış işi kaldığı yerden yeniden dene.</summary>
    [HttpPost("{id:guid}/retry")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    public async Task<IActionResult> Retry(Guid id, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return RetryResult(await _service.RetryAsync(owner, id, ct));
    }

    /// <summary>
    /// Kurulum onayındaki işin kurulumunu baştan çalıştır (tarama + anahtar okuma; sayfalar ve temizlik kalır, onay ekranındaki
    /// düzenlemeler gider). 204 kuyrukta; 409 onay beklemiyor, temizlik sürüyor ya da kitap aktarımı değil.
    /// <paramref name="model"/> (#1417): kurulumu bu güçlü modelle çalıştır (yeniden sorma modellerinden biri); boş: işin modeli kalır.
    /// </summary>
    [HttpPost("{id:guid}/setup/rerun")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    public async Task<IActionResult> RerunSetup(Guid id, [FromQuery] string? model = null, CancellationToken ct = default)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return await _service.RerunSetupAsync(owner, id, ct, model) switch
        {
            RetryBookImportResult.Queued => NoContent(),
            RetryBookImportResult.NotFound => NotFound(new { message = _localizer["bookImport.notFound"].Value }),
            _ => Conflict(new { code = "bookImport.notAwaitingSetup", message = _localizer["bookImport.notAwaitingSetup"].Value }),
        };
    }

    /// <summary>Issue #1025: hatalı testi yeniden aktar.</summary>
    [HttpPost("{id:guid}/tests/{testId:int}/retry")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    public async Task<IActionResult> RetryTest(Guid id, int testId, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return RetryResult(await _service.RetryTestsAsync(owner, id, testId, ct));
    }

    /// <summary>Issue #1025: bütün hatalı testleri yeniden aktar.</summary>
    [HttpPost("{id:guid}/tests/retry")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    public async Task<IActionResult> RetryFailedTests(Guid id, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return RetryResult(await _service.RetryTestsAsync(owner, id, null, ct));
    }

    private IActionResult RetryResult(RetryBookImportResult result) => result switch
    {
        RetryBookImportResult.Queued => NoContent(),
        RetryBookImportResult.NotFound => NotFound(new { message = _localizer["bookImport.notFound"].Value }),
        _ => Conflict(new { code = "bookImport.notRetryable", message = _localizer["bookImport.notRetryable"].Value }),
    };

    /// <summary>Issue #1024: Admin — maliyet tavanında bekleyen işi sürdür (tavan yükselir, iş yeniden kuyruğa girer).</summary>
    [HttpPost("{id:guid}/continue")]
    [Authorize(Roles = "Admin")]
    public async Task<IActionResult> Continue(Guid id, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return await _service.ContinueAsync(owner, id, ct) switch
        {
            ContinueBookImportResult.Continued => NoContent(),
            ContinueBookImportResult.NotFound => NotFound(new { message = _localizer["bookImport.notFound"].Value }),
            _ => Conflict(new { code = "bookImport.notPaused", message = _localizer["bookImport.notPaused"].Value }),
        };
    }

    /// <summary>Issue #1023: incelemedeki testin soruları (numara, sayfa, cevap; cevapsızlar için A–D seçici).</summary>
    [HttpGet("{id:guid}/tests/{testId:int}/questions")]
    [ProducesResponseType(typeof(List<BookImportReviewQuestionDto>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetReviewQuestions(Guid id, int testId, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        var questions = await _service.GetReviewQuestionsAsync(owner, id, testId, ct);
        return questions is null ? NotFound(new { message = _localizer["bookImport.notFound"].Value }) : Ok(questions);
    }

    /// <summary>Issue #1023: taslak sorunun doğru şıkkı (A = 0).</summary>
    [HttpPut("{id:guid}/tests/{testId:int}/questions/{questionId:int}/answer")]
    public async Task<IActionResult> SetAnswer(Guid id, int testId, int questionId, [FromBody] SetBookImportAnswerDto request, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return ReviewResult(await _service.SetAnswerAsync(owner, id, testId, questionId, request?.OptionIndex ?? -1, ct));
    }

    /// <summary>#1169: hatalı tespit edilmiş taslak soruyu testten çıkar; testin son sorusuysa 409 <c>bookImport.lastQuestion</c>.</summary>
    [HttpDelete("{id:guid}/tests/{testId:int}/questions/{questionId:int}")]
    public async Task<IActionResult> RemoveQuestion(Guid id, int testId, int questionId, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return ReviewResult(await _service.RemoveQuestionAsync(owner, id, testId, questionId, ct));
    }

    /// <summary>#1303: soru sayısı doğru (anahtar fazla / eksik okunmuş); sayı uyuşmazlığı işareti kalkar.</summary>
    [HttpPost("{id:guid}/tests/{testId:int}/accept-count")]
    public async Task<IActionResult> AcceptQuestionCount(Guid id, int testId, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return ReviewResult(await _service.AcceptQuestionCountAsync(owner, id, testId, ct));
    }

    /// <summary>Issue #1023: testi onayla; cevapsız soru varsa 409 <c>bookImport.answerless</c>.</summary>
    [HttpPost("{id:guid}/tests/{testId:int}/approve")]
    public async Task<IActionResult> ApproveTest(Guid id, int testId, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return ReviewResult(await _service.ApproveTestAsync(owner, id, testId, ct));
    }

    /// <summary>Issue #1023: onaylanabilen bütün testleri onayla; atlananlar nedeniyle döner.</summary>
    [HttpPost("{id:guid}/approve")]
    [ProducesResponseType(typeof(ApproveAllBookImportResultDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> ApproveAll(Guid id, [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] ApproveAllBookImportDto? body, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        var result = await _service.ApproveAllAsync(owner, id, ct, body?.CollectTestName);
        return result is null ? NotFound(new { message = _localizer["bookImport.notFound"].Value }) : Ok(result);
    }

    /// <summary>İncelemedeki onaylanmamış testi baştan aktar (taslakları silinir, sayfa tespitleri önbellekten).</summary>
    [HttpPost("{id:guid}/tests/{testId:int}/reimport")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    public async Task<IActionResult> ReimportTest(Guid id, int testId, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return RetryResult(await _service.ReimportTestAsync(owner, id, testId, ct));
    }

    /// <summary>Issue #1413: testte yapay zekâ ile bir tur daha (hatalı görünen sayfalar sıradaki güçlü modele; taslaklar yenilenir).</summary>
    [HttpPost("{id:guid}/tests/{testId:int}/recheck")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    public async Task<IActionResult> RecheckTest(Guid id, int testId, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return RetryResult(await _service.RecheckAsync(owner, id, testId, null, ct));
    }

    /// <summary>
    /// Issue #1413: verilen turu kitabın bu turu görmemiş, işaretli ve elle düzeltilmemiş bütün incelemedeki testlerine uygula.
    /// </summary>
    [HttpPost("{id:guid}/recheck")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    public async Task<IActionResult> RecheckBook(Guid id, [FromQuery] int round, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return RetryResult(await _service.RecheckAsync(owner, id, null, round, ct));
    }

    /// <summary>
    /// Issue #1423: aktarımın kayıtlı sorularında şık kesimi taraması; <paramref name="apply"/> false ise yalnız rapor, true ise
    /// düzeltilebilen şıklar yeniden kesilir, kalanlar <c>optionCut</c> ile işaretlenir.
    /// </summary>
    [HttpPost("{id:guid}/option-cuts")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    public async Task<IActionResult> ScanOptionCuts(Guid id, [FromQuery] bool apply, [FromServices] BookOptionCutScanner scanner,
        CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        if (await _service.GetAsync(owner, id, ct) is null)
            return NotFound();
        return Ok(await scanner.ScanAsync(id, apply, ct));
    }

    /// <summary>Issue #1023: testi sil — yalnız o testin taslak testi ve taslak soruları.</summary>
    [HttpDelete("{id:guid}/tests/{testId:int}")]
    public async Task<IActionResult> RemoveTest(Guid id, int testId, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return ReviewResult(await _service.RemoveTestAsync(owner, id, testId, ct));
    }

    /// <summary>#1440: the import's tags (replaces all); 400 too many / too long.</summary>
    [HttpPut("{id:guid}/tags")]
    [ProducesResponseType(typeof(List<string>), StatusCodes.Status200OK)]
    public async Task<IActionResult> SetTags(Guid id, [FromBody] SetBookImportTagsDto body, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        var result = await _service.SetTagsAsync(owner, id, body.Tags ?? new(), ct);
        if (result is null)
            return NotFound(new { message = _localizer["bookImport.notFound"].Value });
        return result.Error is { } code
            ? BadRequest(new { code, message = _localizer[code].Value })
            : Ok(result.Tags);
    }

    /// <summary>Issue #1231: kalan testleri sonraya bırak; iş aktarım listesinden "Sonra bakılacaklar"a geçer.</summary>
    [HttpPost("{id:guid}/defer")]
    public async Task<IActionResult> Defer(Guid id, CancellationToken ct) => await SetDeferred(id, true, ct);

    /// <summary>Issue #1231: sonraya bırakılan işi aktarım listesine geri al.</summary>
    [HttpDelete("{id:guid}/defer")]
    public async Task<IActionResult> Undefer(Guid id, CancellationToken ct) => await SetDeferred(id, false, ct);

    private async Task<IActionResult> SetDeferred(Guid id, bool deferred, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        return ReviewResult(await _service.SetDeferredAsync(owner, id, deferred, ct));
    }

    /// <summary>Issue #1173: düzeltilecek sayfanın taslakları (numara, kutu, doğru şık); tuval bunlarla işaretlenir.</summary>
    [HttpGet("{id:guid}/tests/{testId:int}/pages/{filePage:int}/questions")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    [ProducesResponseType(typeof(IReadOnlyList<BookImportPageDraftDto>), StatusCodes.Status200OK)]
    public async Task<IActionResult> PageDrafts(Guid id, int testId, int filePage, [FromServices] IBookImportPageFixService fix,
        CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        var (error, drafts) = await fix.GetPageDraftsAsync(owner, id, testId, filePage, ct);
        return error switch
        {
            BookImportPageFixError.None => Ok(drafts),
            BookImportPageFixError.NotFound => NotFound(new { message = _localizer["bookImport.notFound"].Value }),
            _ => Conflict(new { code = "bookImport.notInReview", message = _localizer["bookImport.notInReview"].Value }),
        };
    }

    /// <summary>#1429: düzeltme tuvali sayfanın kayıtlı taslaklarıyla açılır (Claude'a gidilmez); <c>null</c> = taslaklardan kurulamadı.</summary>
    [HttpGet("{id:guid}/tests/{testId:int}/pages/{filePage:int}/layout")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    [ProducesResponseType(typeof(PredictionListDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> PageLayout(Guid id, int testId, int filePage, [FromServices] IBookImportPageFixService fix,
        CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        var (error, layout) = await fix.GetPageLayoutAsync(owner, id, testId, filePage, ct);
        return error switch
        {
            BookImportPageFixError.None => Ok(new PredictionListDto { Success = layout is not null, Predictions = layout?.ToList() ?? [] }),
            BookImportPageFixError.NotFound => NotFound(new { message = _localizer["bookImport.notFound"].Value }),
            _ => Conflict(new { code = "bookImport.notInReview", message = _localizer["bookImport.notInReview"].Value }),
        };
    }

    /// <summary>
    /// Issue #1023 "İşaretlemede düzelt": testin bir sayfasının taslak sorularını işaretleme ekranında düzeltilenlerle değiştirir
    /// (görsel işin sayfa görseli; cevap verilmezse anahtardan).
    /// </summary>
    [HttpPut("{id:guid}/tests/{testId:int}/pages/{filePage:int}/questions")]
    [RequiresEntitlement(EntitlementFeatures.BookImport, InPlanOnly = true)]
    [ProducesResponseType(typeof(BookImportPageFixDto), StatusCodes.Status200OK)]
    public async Task<IActionResult> ReplacePage(Guid id, int testId, int filePage, [FromBody] ReplaceBookImportPageDto request,
        [FromServices] IBookImportPageFixService fix, CancellationToken ct)
    {
        var owner = await ResolveOwnerAsync(ct);
        if (owner is null)
            return UserNotResolved(new { message = _localizer["bookImport.userNotResolved"].Value });
        try
        {
            var activities = request?.Activities?.Select(b => new LayoutBox(b.X, b.Y, b.Width, b.Height)).ToList();
            var result = await fix.ReplacePageAsync(owner, id, testId, filePage, request?.Questions ?? [], ct, activities,
                request?.Passages);
            return result.Error switch
            {
                BookImportPageFixError.None => Ok(result.Page),
                BookImportPageFixError.NotFound => NotFound(new { message = _localizer["bookImport.notFound"].Value }),
                _ => Conflict(new { code = "bookImport.notInReview", message = _localizer["bookImport.notInReview"].Value }),
            };
        }
        catch (LabelingValidationException ex)
        {
            var message = ex.Args is { Length: > 0 } ? _localizer[ex.Message, ex.Args] : _localizer[ex.Message];
            return BadRequest(new { code = ex.Message, message = message.Value });
        }
        catch (Exception ex) when (ex is LabelingBankSaveException or BookImportFailure)
        {
            return StatusCode(StatusCodes.Status500InternalServerError, new { message = _localizer["bookImport.fixFailed"].Value });
        }
    }

    private IActionResult ReviewResult(BookImportReviewResult result) => result switch
    {
        BookImportReviewResult.Ok => NoContent(),
        BookImportReviewResult.NotFound => NotFound(new { message = _localizer["bookImport.notFound"].Value }),
        BookImportReviewResult.Answerless => Conflict(new { code = "bookImport.answerless", message = _localizer["bookImport.answerless"].Value }),
        BookImportReviewResult.InvalidOption => BadRequest(new { code = "bookImport.invalidOption", message = _localizer["bookImport.invalidOption"].Value }),
        BookImportReviewResult.LastQuestion => Conflict(new { code = "bookImport.lastQuestion", message = _localizer["bookImport.lastQuestion"].Value }),
        BookImportReviewResult.Flagged => Conflict(new { code = "bookImport.testFlagged", message = _localizer["bookImport.testFlagged"].Value }),
        _ => Conflict(new { code = "bookImport.notInReview", message = _localizer["bookImport.notInReview"].Value }),
    };

    private NotFoundObjectResult UploadNotFound() =>
        NotFound(new { code = "bookImport.uploadNotFound", message = _localizer["bookImport.uploadNotFound"].Value });

    private BadRequestObjectResult InvalidPart() =>
        BadRequest(new { code = "bookImport.invalidPart", message = _localizer["bookImport.invalidPart"].Value });

    private ObjectResult QuotaReached(EntitlementCheck? quota) =>
        EntitlementLimitResponse.Create(EntitlementFeatures.BookImport, quota, _localizer["bookImport.quotaReached"].Value);

    private async Task<BookImportOwner?> ResolveOwnerAsync(CancellationToken ct)
    {
        var user = await GetAuthenticatedUserAsync(ct);
        return IsResolvedUser(user) ? new BookImportOwner(EntitlementSubject.FromPrincipal(user.Id, User)) : null;
    }

    private static string Camel(StartBookImportError error)
    {
        var name = error.ToString();
        return char.ToLowerInvariant(name[0]) + name[1..];
    }
}
