using ExamApp.Api.Data;
using ExamApp.Api.Services.Interfaces;
using ExamApp.Api.Services.TopicCovers;
using ExamApp.Api.Tests.Support;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Shouldly;

namespace ExamApp.Api.Tests.Services;

/// <summary>Issue #1406: ready-made topic covers — manifest, id map by code, picking a cover on a test.</summary>
public class TopicCoverTests : IDisposable
{
    private const int Owner = 61406;
    private readonly TestDb _db = TestDb.Create();
    private readonly IMinIoService _minio = Substitute.For<IMinIoService>();
    private readonly string _manifestPath = Path.Combine(Path.GetTempPath(), $"topic-covers-{Guid.NewGuid():N}.json");

    public TopicCoverTests()
    {
        File.WriteAllText(_manifestPath, """
            {"version":1,"covers":[
              {"key":"subtopic-924","kind":"subtopic","subject":"Sosyal Bilgiler","name":"Göreceli Konum","id":924},
              {"key":"subtopic-4360","kind":"subtopic","subject":"Sosyal Bilgiler","name":"Komşular","id":4360,"code":"5-sinif.sos.komsu"},
              {"key":"topic-277","kind":"topic","subject":"Sosyal Bilgiler","name":"Evimiz Dünya","id":277},
              {"key":"general-deneme-0","kind":"deneme","subject":"Genel","name":"Deneme"},
              {"key":"../evil","kind":"general","subject":"x","name":"x"}
            ]}
            """);
    }

    public void Dispose()
    {
        _db.Dispose();
        File.Delete(_manifestPath);
    }

    private TopicCoverCatalog Catalog() => new(_manifestPath, NullLogger<TopicCoverCatalog>.Instance);

    [Fact]
    public void Catalog_KnownKey_GivesAssetPath_UnsafeOrUnknownKeyIsRejected()
    {
        var catalog = Catalog();

        catalog.TryGetAssetPath("subtopic-924", out var path).ShouldBeTrue();
        path.ShouldBe("assets/images/topic-covers/subtopic-924.webp");
        TopicCoverCatalog.IsCoverAssetPath(path).ShouldBeTrue();
        TopicCoverCatalog.IsCoverAssetPath("/img/worksheets/1-background.png").ShouldBeFalse();

        catalog.TryGetAssetPath("../evil", out _).ShouldBeFalse();
        catalog.TryGetAssetPath("subtopic-1", out _).ShouldBeFalse();
        catalog.Entries.Count.ShouldBe(4);
    }

    [Fact]
    public void Catalog_MissingManifest_HasNoCovers()
    {
        var catalog = new TopicCoverCatalog(Path.Combine(Path.GetTempPath(), "nope.json"), NullLogger<TopicCoverCatalog>.Instance);
        catalog.Entries.ShouldBeEmpty();
        catalog.TryGetAssetPath("subtopic-924", out _).ShouldBeFalse();
    }

    [Fact]
    public void Match_CatalogRowsByCode_SeedRowsByIdOnlyWhenUncoded()
    {
        var covers = Catalog().Entries.Where(e => e.Kind == "subtopic").ToList();
        var rows = new List<TopicCoverMapService.Row>
        {
            new(924, null),                  // seed row: matched by its fixed id
            new(9001, "5-sinif.sos.komsu"),  // catalog row with another id in this environment: matched by code
            new(4360, "something-else"),     // same id as the cover but a different catalog row: not matched
        };

        var map = TopicCoverMapService.Match(covers, rows);

        map.ShouldBe(new Dictionary<int, string> { [924] = "subtopic-924", [9001] = "subtopic-4360" }, ignoreOrder: true);
    }

    private async Task<int> SeedWorksheetAsync(string? imageUrl)
    {
        await using var ctx = _db.NewContext();
        var grade = new Grade { Name = "5" };
        ctx.Add(grade);
        await ctx.SaveChangesAsync();
        ctx.SetCurrentUser(Owner);
        var ws = new Worksheet { Name = "Test", Description = "", GradeId = grade.Id, ImageUrl = imageUrl };
        ctx.Add(ws);
        await ctx.SaveChangesAsync();
        return ws.Id;
    }

    private async Task<string?> ImageOf(int id)
    {
        await using var ctx = _db.NewContext();
        return await ctx.Worksheets.Where(w => w.Id == id).Select(w => w.ImageUrl).SingleAsync();
    }

    private WorksheetCoverService Service(AppDbContext ctx) =>
        new(ctx, Catalog(), _minio, NullLogger<WorksheetCoverService>.Instance);

    [Fact]
    public async Task SetCover_ReplacesUpload_AndDeletesTheOldObject()
    {
        var id = await SeedWorksheetAsync("/img/worksheets/1-background.png");

        await using (var ctx = _db.NewContext())
        {
            var result = await Service(ctx).SetCoverAsync(id, "subtopic-924", Owner, isAdmin: false);
            result.Success.ShouldBeTrue();
            result.ImageUrl.ShouldBe("assets/images/topic-covers/subtopic-924.webp");
        }

        (await ImageOf(id)).ShouldBe("assets/images/topic-covers/subtopic-924.webp");
        await _minio.Received(1).DeleteFileByUrlAsync("/img/worksheets/1-background.png");
    }

    [Fact]
    public async Task SetCover_Null_ClearsTheImage_AndAnAssetPathIsNeverDeleted()
    {
        var id = await SeedWorksheetAsync("assets/images/topic-covers/topic-277.webp");

        await using (var ctx = _db.NewContext())
        {
            (await Service(ctx).SetCoverAsync(id, null, Owner, isAdmin: false)).Success.ShouldBeTrue();
        }

        (await ImageOf(id)).ShouldBeNull();
        await _minio.DidNotReceive().DeleteFileByUrlAsync(Arg.Any<string>());
    }

    [Fact]
    public async Task SetCover_UploadSharedWithACopy_IsKept()
    {
        var id = await SeedWorksheetAsync("/img/worksheets/1-background.png");
        await SeedWorksheetAsync("/img/worksheets/1-background.png"); // a copy refers to the same object

        await using (var ctx = _db.NewContext())
        {
            (await Service(ctx).SetCoverAsync(id, "topic-277", Owner, isAdmin: false)).Success.ShouldBeTrue();
        }

        await _minio.DidNotReceive().DeleteFileByUrlAsync(Arg.Any<string>());
    }

    [Fact]
    public async Task SetCover_UnknownKey_OrStranger_ChangesNothing()
    {
        var id = await SeedWorksheetAsync("/img/worksheets/1-background.png");

        await using (var ctx = _db.NewContext())
        {
            var unknown = await Service(ctx).SetCoverAsync(id, "subtopic-1", Owner, isAdmin: false);
            unknown.Success.ShouldBeFalse();

            var stranger = await Service(ctx).SetCoverAsync(id, "topic-277", Owner + 1, isAdmin: false);
            stranger.Success.ShouldBeFalse();
            stranger.NotFound.ShouldBeTrue(); // private test: not visible to others
        }

        (await ImageOf(id)).ShouldBe("/img/worksheets/1-background.png");
        await _minio.DidNotReceive().DeleteFileByUrlAsync(Arg.Any<string>());
    }
}
