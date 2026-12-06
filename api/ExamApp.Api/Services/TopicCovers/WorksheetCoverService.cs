using ExamApp.Api.Data;
using ExamApp.Api.Helpers;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Services.Interfaces;
using ExamApp.Api.Services.Storage;
using ExamApp.Foundation.Localization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Localization;

namespace ExamApp.Api.Services.TopicCovers;

public interface IWorksheetCoverService
{
    /// <summary>
    /// Issue #1406: sets a ready-made cover (<paramref name="coverKey"/>) or, with null, clears the test image so the card
    /// picks the automatic cover. An uploaded image it replaces is deleted from storage.
    /// </summary>
    Task<UpdateWorksheetBackgroundImageDto> SetCoverAsync(int worksheetId, string? coverKey, int userId, bool isAdmin, CancellationToken ct = default);
}

public sealed class WorksheetCoverService(
    AppDbContext db,
    ITopicCoverCatalog catalog,
    IMinIoService minio,
    ILogger<WorksheetCoverService> logger,
    IStringLocalizer<Messages>? localizer = null) : IWorksheetCoverService
{
    private readonly IStringLocalizer<Messages> _localizer = localizer ?? FallbackMessageLocalizer.Instance;

    public async Task<UpdateWorksheetBackgroundImageDto> SetCoverAsync(int worksheetId, string? coverKey, int userId, bool isAdmin, CancellationToken ct = default)
    {
        string? newImageUrl = null;
        if (coverKey != null && !catalog.TryGetAssetPath(coverKey, out newImageUrl))
        {
            return new UpdateWorksheetBackgroundImageDto { Success = false, Message = _localizer["worksheets.authoring.cover.unknown"] };
        }

        var worksheet = await db.Worksheets.FirstOrDefaultAsync(w => w.Id == worksheetId && !w.IsDeleted, ct);
        if (worksheet == null || !await CanViewAsync(worksheet, userId, isAdmin, ct))
        {
            return new UpdateWorksheetBackgroundImageDto
            {
                Success = false,
                NotFound = true,
                Message = _localizer["worksheets.authoring.background.worksheetNotFound"]
            };
        }
        if (!WorksheetAccess.CanModify(worksheet.CreateUserId, userId, isAdmin))
        {
            return new UpdateWorksheetBackgroundImageDto
            {
                Success = false,
                Forbidden = true,
                Message = _localizer["worksheets.authoring.background.editForbidden"]
            };
        }

        var previous = worksheet.ImageUrl;
        worksheet.ImageUrl = newImageUrl;
        await db.SaveChangesAsync(ct);

        // Only an uploaded MinIO object is deleted; copies made before #1406 may share it, same as a new upload.
        if (MinioObjectUrl.TryParse(previous, out _, out _) &&
            !await db.Worksheets.AnyAsync(w => w.ImageUrl == previous && !w.IsDeleted, ct))
        {
            try
            {
                await minio.DeleteFileByUrlAsync(previous!);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Old cover {Url} of worksheet {Id} could not be deleted.", previous, worksheetId);
            }
        }

        return new UpdateWorksheetBackgroundImageDto
        {
            Success = true,
            Message = _localizer["worksheets.authoring.cover.updated"],
            ObjectId = worksheetId,
            ImageUrl = newImageUrl
        };
    }

    private async Task<bool> CanViewAsync(Worksheet worksheet, int userId, bool isAdmin, CancellationToken ct)
    {
        var (ownerSchoolId, requesterSchoolId) = await db.ResolveSchoolContextAsync(worksheet, userId, isAdmin, ct);
        var inBookAudience = await db.ResolveBookAudienceAsync(worksheet, userId, isAdmin, ct);
        return WorksheetAccess.CanView(worksheet.CreateUserId, userId, isAdmin, worksheet.TeacherSharing, worksheet.StudentVisibility,
            requesterSchoolId, ownerSchoolId, inBookAudience);
    }
}
