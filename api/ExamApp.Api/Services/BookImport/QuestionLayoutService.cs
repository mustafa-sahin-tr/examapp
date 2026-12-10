using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using ExamApp.Api.Data;
using ExamApp.Api.Helpers;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using SkiaSharp;

namespace ExamApp.Api.Services.BookImport;

/// <summary>Sayfa pikseli kutu (#1425).</summary>
public sealed record PageBox(int X, int Y, int Width, int Height)
{
    internal LayoutBox ToLayout() => new(X, Y, Width, Height);
    internal static PageBox Of(LayoutBox b) => new(b.X, b.Y, b.Width, b.Height);
}

/// <summary>
/// #1425: kitaptan gelen sorunun sayfadaki düzeni. <c>Suggested</c>: mürekkebe göre önerilen şık kutuları (#1423), kenar zaten
/// temizse null; <c>SuggestionCut</c>: öneri de bir kenarı düzeltemedi.
/// </summary>
public sealed record QuestionLayoutDto(
    int QuestionId, int BookId, int FilePage, string? Number, int PageWidth, int PageHeight,
    PageBox Question, IReadOnlyList<PageBox> Choices, IReadOnlyList<PageBox>? Suggested, bool SuggestionCut, bool Cut);

public sealed record SaveQuestionLayoutDto(PageBox Question, IReadOnlyList<PageBox> Choices);

public enum QuestionLayoutSaveResult { Saved, NotFound, Invalid }

/// <summary>
/// #1425: yayımlanmış kitap sorusunun soru ve şık görsellerini kitap sayfasından yeniden keser. Görseller YENİ klasöre yazılır
/// (<c>questions/{guid}/question.jpg</c>, <c>question-v2.jpg</c>, şıklar): tarayıcı ve CDN önbelleği eski görseli vermez,
/// v2 adı kuralı (<see cref="QuestionImageVariant.ToV2"/>) korunur. Kırpma hash'i (<see cref="QuestionSource.CropSha256"/>)
/// değişmez: kitap yeniden aktarılınca soru yine atlanır.
/// </summary>
public sealed class QuestionLayoutService(AppDbContext db, IMinIoService minio, ImageHelper images, ILogger<QuestionLayoutService> logger)
{
    private const int MinBox = 8;

    /// <summary>Düzenlenecek soru: kaynak satırı, kutulu şıklar (sırayla) ve sayfa görseli adresi.</summary>
    internal sealed record Target(Question Question, QuestionSource Source, List<Answer> Answers, string PageUrl, LayoutBox Box);

    public async Task<QuestionLayoutDto?> GetAsync(int questionId, CancellationToken ct)
    {
        if (await LoadAsync(questionId, tracking: false, ct) is not { } target)
            return null;
        if (await ReadAsync(target.PageUrl) is not { } bytes)
            return null;
        using var page = images.LoadImage(bytes, out _);
        var ink = PageInk.FromBitmap(page);
        var choices = ChoiceBoxes(target);
        var cut = OptionEdges.AnyCut(choices, ink.Counter, ink.Width, ink.Height);
        IReadOnlyList<PageBox>? suggested = null;
        var suggestionCut = false;
        if (cut)
        {
            var (snapped, stillCut) = OptionEdges.Snap(choices, ink.Counter, ink.Width, ink.Height);
            suggested = snapped.Select(PageBox.Of).ToList();
            suggestionCut = stillCut;
        }
        return new QuestionLayoutDto(questionId, target.Source.BookId!.Value, target.Source.FilePage, target.Source.ItemLabel,
            page.Width, page.Height, PageBox.Of(target.Box), choices.Select(PageBox.Of).ToList(), suggested, suggestionCut, cut);
    }

    public async Task<QuestionLayoutSaveResult> SaveAsync(int questionId, SaveQuestionLayoutDto dto, CancellationToken ct)
    {
        if (await LoadAsync(questionId, tracking: true, ct) is not { } target)
            return QuestionLayoutSaveResult.NotFound;
        if (dto.Choices.Count != target.Answers.Count)
            return QuestionLayoutSaveResult.Invalid;
        if (await ReadAsync(target.PageUrl) is not { } bytes)
            return QuestionLayoutSaveResult.NotFound;
        using var page = images.LoadImage(bytes, out var format);
        var box = dto.Question.ToLayout();
        var choices = dto.Choices.Select(c => c.ToLayout()).ToList();
        if (!Valid(box, choices, page.Width, page.Height))
            return QuestionLayoutSaveResult.Invalid;
        await RecutAsync(target, page, format, box, choices);
        await db.SaveChangesAsync(ct);
        logger.LogInformation("Question {QuestionId}: layout re-cut from book page {Page}", questionId, target.Source.FilePage);
        return QuestionLayoutSaveResult.Saved;
    }

    internal static bool Valid(LayoutBox box, IReadOnlyList<LayoutBox> choices, int pageWidth, int pageHeight) =>
        box.Width >= MinBox && box.Height >= MinBox && box.X >= 0 && box.Y >= 0 && box.Right <= pageWidth && box.Bottom <= pageHeight
        && choices.All(c => c.Width >= MinBox && c.Height >= MinBox
                            && c.X >= box.X && c.Y >= box.Y && c.Right <= box.Right && c.Bottom <= box.Bottom);

    internal static List<LayoutBox> ChoiceBoxes(Target target) =>
        target.Answers.Select(a => new LayoutBox(target.Box.X + (int)a.X!.Value, target.Box.Y + (int)a.Y!.Value, a.Width!.Value, a.Height!.Value))
            .ToList();

    /// <summary>Kitap sorusu: kaynağında kitap + kutu, en az iki kutulu şık ve aktarılmış sayfa görseli. Yoksa null.</summary>
    internal async Task<Target?> LoadAsync(int questionId, bool tracking, CancellationToken ct)
    {
        var questions = db.Questions.IgnoreQueryFilters([DraftQueryFilter.Key]);
        var question = await (tracking ? questions.AsTracking() : questions)
            .FirstOrDefaultAsync(q => q.Id == questionId && (q.InteractionType == null || q.InteractionType == "mcq"), ct);
        if (question is null)
            return null;
        var sources = db.QuestionSources.Where(s => s.QuestionId == questionId).OrderByDescending(s => s.Id);
        var source = await (tracking ? sources.AsTracking() : sources).FirstOrDefaultAsync(ct);
        if (source is not { BookId: not null, BoxX: { } x, BoxY: { } y, BoxWidth: { } w, BoxHeight: { } h })
            return null;
        var answers = db.Answers.Where(a => a.QuestionId == questionId && !a.IsDeleted && a.IsCanvasQuestion);
        var list = await (tracking ? answers.AsTracking() : answers).OrderBy(a => a.Order).ThenBy(a => a.Id).ToListAsync(ct);
        if (list.Count < 2 || list.Any(a => a.X is null || a.Y is null || a.Width is not > 0 || a.Height is not > 0))
            return null;
        var pageUrl = await db.BookImportPages.AsNoTracking()
            .Where(p => p.Job.BookId == source.BookId && p.FilePage == source.FilePage)
            .OrderByDescending(p => p.Job.CreateTime)
            .Select(p => p.ImageUrl)
            .FirstOrDefaultAsync(ct);
        return pageUrl is null ? null : new Target(question, source, list, pageUrl, new LayoutBox(x, y, w, h));
    }

    /// <summary>Soru, v2 (en üst şıkkın üstü) ve şık görsellerini sayfadan yeni klasöre keser; varlıkları günceller (kaydetmez).</summary>
    internal async Task RecutAsync(Target target, SKBitmap page, SKEncodedImageFormat format, LayoutBox box, IReadOnlyList<LayoutBox> choices)
    {
        var folder = $"questions/{Guid.NewGuid()}";
        using var question = images.CropBitmap(page, box.X, box.Y, box.Width, box.Height);
        var questionUrl = await UploadAsync(question, format, $"{folder}/question.jpg");
        var top = choices.Min(c => c.Y) - box.Y;
        var stemHeight = top > 0 && top < box.Height ? top : box.Height;
        using (var stem = images.CropBitmap(question, 0, 0, box.Width, stemHeight))
            await UploadAsync(stem, format, $"{folder}/question-v2.jpg");
        for (var i = 0; i < target.Answers.Count; i++)
        {
            var answer = target.Answers[i];
            var c = choices[i];
            using var crop = images.CropBitmap(page, c.X, c.Y, c.Width, c.Height);
            answer.ImageUrl = await UploadAsync(crop, format, $"{folder}/{answer.Id}.jpg");
            answer.X = c.X - box.X;
            answer.Y = c.Y - box.Y;
            answer.Width = c.Width;
            answer.Height = c.Height;
        }
        target.Question.ImageUrl = questionUrl;
        target.Question.Width = box.Width;
        target.Question.Height = box.Height;
        target.Question.SanitizedHeight = stemHeight;
        target.Source.BoxX = box.X;
        target.Source.BoxY = box.Y;
        target.Source.BoxWidth = box.Width;
        target.Source.BoxHeight = box.Height;
    }

    private async Task<string> UploadAsync(SKBitmap bitmap, SKEncodedImageFormat format, string name)
    {
        await using var stream = new MemoryStream(images.EncodeImage(bitmap, format));
        return await minio.UploadFileAsync(stream, name);
    }

    internal async Task<byte[]?> ReadAsync(string url)
    {
        await using var stream = await minio.GetFileStreamAsync(url);
        if (stream is null)
            return null;
        using var buffer = new MemoryStream();
        await stream.CopyToAsync(buffer);
        return buffer.ToArray();
    }
}
