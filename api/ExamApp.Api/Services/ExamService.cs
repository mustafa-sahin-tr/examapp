using ExamApp.Api.Data;
using ExamApp.Api.Helpers;
using ExamApp.Api.Models;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Services.Interfaces;
using ExamApp.Foundation.Contracts;
using ExamApp.Foundation.Persistence;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using System;
using System.Globalization;
using System.Net.Http;
using System.Numerics;
using System.Text.Json;

namespace ExamApp.Api.Services;

public class ExamService : IExamService
{
    private readonly AppDbContext _context;

    private readonly ImageHelper _imageHelper;
    private readonly IMinIoService _minioService;
    private readonly IAuthApiClient _authApiClient;
    private readonly ILogger<ExamService>? _logger;
    public ExamService(AppDbContext context, ImageHelper imageHelper, IMinIoService minioService,
        IAuthApiClient authApiClient, ILogger<ExamService>? logger = null)
    {
        _imageHelper = imageHelper;
        _context = context;
        _minioService = minioService;
        _authApiClient = authApiClient;
        _logger = logger;
    }

    /// <summary>
    /// Admin isteklerinde worksheet listesindeki CreateUserId'leri isimlere çözer.
    /// StudentService.GetStudentLookupsAsync ile aynı desen.
    /// </summary>
    private async Task<Dictionary<int, string>> ResolveCreatorNamesAsync(IEnumerable<int?> creatorIds)
    {
        var ids = creatorIds.Where(id => id.HasValue && id.Value > 0)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();

        if (ids.Count == 0)
        {
            return new Dictionary<int, string>();
        }

        try
        {
            var users = await _authApiClient.GetUsersByIdsAsync(ids);
            return users
                .Where(u => !string.IsNullOrWhiteSpace(u.FullName))
                .GroupBy(u => u.Id)
                .ToDictionary(g => g.Key, g => g.First().FullName);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            // Auth API erişilemez/yavaş — isim çözümü best-effort, istek düşmesin ama sessiz de kalmasın.
            _logger?.LogWarning(ex, "Worksheet oluşturan kullanıcı adları auth-api'den çözülemedi ({Count} id).", ids.Count);
            return new Dictionary<int, string>();
        }
    }

    /// <summary>
    /// WorksheetDto'nun görünürlük + sahiplik alanlarını tek yerden doldurur; tüm liste/detay
    /// projeksiyonları bunu çağırır ki endpoint'ler arası tutarlı olsun (issue #9).
    /// </summary>
    /// <param name="requesterUserId">İstek sahibinin user id'si; öğrenci akışında null.</param>
    /// <param name="ownerName">Çözülmüş sahip/creator adı. Liste akışlarında normalde null geçilir.</param>
    /// <param name="populateOwnerName">
    /// True ise (admin/sahip dışında da) <paramref name="ownerName"/> DTO'ya yazılır. Issue #11 ile
    /// eklendi: bir öğretmen başkasının PublicView/PublicAssignable worksheet'ini görüntülediğinde
    /// (CanView true ama IsOwner/isAdmin false) sahibinin adını yine de görmesi gerekiyor.
    /// </param>
    /// <param name="isTeacher">
    /// True ise (varsayılan) çağıran gerçek bir öğretmen/admin kimliğiyle geliyor demektir ve
    /// CanAssign hesaplanabilir. Öğrenci akışlarında (requesterUserId genelde null geçilir) ve
    /// sahiplik-scope dışı keşif listelerinde (latest/popular; ownerUserId admin/öğrenci için null)
    /// false geçilmeli — aksi halde TeacherSharing=PublicAssignable olan bir worksheet, atama
    /// yapamayacak bir çağıran için CanAssign=true sızdırır (issue #12 review bulgusu).
    /// </param>
    /// <param name="requesterSchoolId">issue #191: istekçinin okulu (SchoolOnly kararı için); öğrenci akışında null.</param>
    /// <param name="ownerSchoolId">issue #191: sahibin okulu; SchoolOnly dışında null geçilebilir.</param>
    private static void ApplyOwnershipAndVisibility(
        WorksheetDto dto, Worksheet w, int? requesterUserId, bool isAdmin, string? ownerName = null,
        bool populateOwnerName = false, bool isTeacher = true, bool hasApprovedGrant = false,
        int? requesterSchoolId = null, int? ownerSchoolId = null, bool inBookAudience = false)
    {
        dto.TeacherSharing = w.TeacherSharing;
        dto.StudentVisibility = w.StudentVisibility;
        dto.Kind = w.Kind; // issue #573: tüm WorksheetDto eşlemeleri bu yardımcıdan geçer

        var isOwner = w.CreateUserId.HasValue && w.CreateUserId.Value > 0
            && requesterUserId.HasValue && w.CreateUserId.Value == requesterUserId.Value;
        dto.IsOwner = isOwner;
        dto.OwnerName = (isAdmin || isOwner || populateOwnerName) ? ownerName : null;
        dto.CanAssign = isTeacher
            && WorksheetAccess.CanAssign(w.CreateUserId, requesterUserId ?? 0, isAdmin, w.TeacherSharing, hasApprovedGrant,
                requesterSchoolId, ownerSchoolId, inBookAudience);
    }

    private static IQueryable<Worksheet> ApplyCommonFilters(IQueryable<Worksheet> query, ExamFilterDto dto)
    {
        if (dto.minQuestionCount.HasValue)
            query = query.Where(t => t.WorksheetQuestions.Count() >= dto.minQuestionCount.Value);
        if (dto.maxQuestionCount.HasValue)
            query = query.Where(t => t.WorksheetQuestions.Count() <= dto.maxQuestionCount.Value);
        if (dto.minDurationSeconds.HasValue)
            query = query.Where(t => t.MaxDurationSeconds >= dto.minDurationSeconds.Value);
        if (dto.maxDurationSeconds.HasValue)
            query = query.Where(t => t.MaxDurationSeconds <= dto.maxDurationSeconds.Value);
        if (dto.isPracticeTest.HasValue)
            query = query.Where(t => t.IsPracticeTest == dto.isPracticeTest.Value);
        // issue #573: tür filtresi (null = hepsi — eski istemciler etkilenmez).
        if (dto.kind.HasValue)
            query = query.Where(t => t.Kind == dto.kind.Value);
        if (dto.bookIds != null && dto.bookIds.Any())
            query = query.Where(t => t.BookTest != null && dto.bookIds.Contains(t.BookTest.BookId));
        return query;
    }

    private static IQueryable<Worksheet> ApplySort(
        IQueryable<Worksheet> query, AppDbContext context,
        WorksheetSortBy sortBy, bool descending, int? studentId)
    {
        IOrderedQueryable<Worksheet> ordered = sortBy switch
        {
            WorksheetSortBy.Popular => descending
                ? query.OrderByDescending(t => context.TestInstances.Count(ti => ti.WorksheetId == t.Id))
                : query.OrderBy(t => context.TestInstances.Count(ti => ti.WorksheetId == t.Id)),
            WorksheetSortBy.Duration => descending
                ? query.OrderByDescending(t => t.MaxDurationSeconds)
                : query.OrderBy(t => t.MaxDurationSeconds),
            WorksheetSortBy.QuestionCount => descending
                ? query.OrderByDescending(t => t.WorksheetQuestions.Count())
                : query.OrderBy(t => t.WorksheetQuestions.Count()),
            WorksheetSortBy.Alphabetical => descending
                ? query.OrderByDescending(t => t.Name)
                : query.OrderBy(t => t.Name),
            WorksheetSortBy.Recent when studentId.HasValue => descending
                ? query.OrderByDescending(t => context.TestInstances
                    .Where(ti => ti.StudentId == studentId.Value && ti.WorksheetId == t.Id)
                    .Max(ti => (DateTime?)ti.StartTime))
                : query.OrderBy(t => context.TestInstances
                    .Where(ti => ti.StudentId == studentId.Value && ti.WorksheetId == t.Id)
                    .Max(ti => (DateTime?)ti.StartTime)),
            WorksheetSortBy.Recent => descending
                ? query.OrderByDescending(t => t.UpdateTime ?? t.CreateTime)
                : query.OrderBy(t => t.UpdateTime ?? t.CreateTime),
            _ => descending
                ? query.OrderByDescending(t => t.CreateTime)
                : query.OrderBy(t => t.CreateTime),
        };

        return ordered.ThenBy(t => t.Id); // stable tiebreaker
    }

    public async Task<Paged<WorksheetDto>> GetWorksheetsForTeacherAsync(ExamFilterDto dto, UserProfileDto userProfile, bool isAdmin)
    {
        var query = _context.Worksheets.AsQueryable();

        if (dto.id > 0)
        {
            query = query.Where(t => t.Id == dto.id);
        }
        else
        {
            if (dto.gradeIds != null && dto.gradeIds.Any())
                query = query.Where(t => dto.gradeIds.Contains(t.GradeId));

            if (dto.subjectIds != null && dto.subjectIds.Any())
                query = query.Where(t => t.SubjectId.HasValue && dto.subjectIds.Contains(t.SubjectId.Value));

            if (dto.bookTestId > 0)
                query = query.Where(t => t.BookTestId == dto.bookTestId);

            if (!string.IsNullOrEmpty(dto.search))
            {
                var normalizedSearch = dto.search.ToLower(new CultureInfo("tr-TR"));
                query = query.Where(t =>
                    EF.Functions.Like(t.Name.ToLower(), $"%{normalizedSearch}%") ||
                    (t.Subtitle != null && EF.Functions.Like(t.Subtitle.ToLower(), $"%{normalizedSearch}%")) ||
                    EF.Functions.Like(t.Description.ToLower(), $"%{normalizedSearch}%"));
            }
        }

        // Öğretmen yalnızca kendi worksheet'lerini görür; admin hepsini.
        // Legacy (CreateUserId null/0) kayıtlar yalnızca admin'e görünür.
        // dto.id > 0 dalı da buna tabidir — başkasının id'siyle çekilemez.
        // includeShared=true ise (issue #11) sahiplik kapısına ek olarak başka öğretmenlerin
        // PublicView/PublicAssignable worksheet'leri de dahil edilir; issue #191: SchoolOnly olanlar
        // yalnızca sahibi istekçiyle aynı okuldaysa (SQL alt sorgusu — WorksheetAccess.VisibleToTeacherPredicate).
        int? requesterSchoolId = null;
        if (!isAdmin)
        {
            if (dto.includeShared)
            {
                // İstekçinin okulu DB'den (Teachers.SchoolId) çözülür; okulsuz öğretmen için SchoolOnly dalı üretilmez.
                // userProfile.SchoolId (Redis'te cache'li, #189) bilinçli olarak KULLANILMIYOR: detay/atama/kopya
                // kapıları (WorksheetSchoolContext) okulu DB'den okur; liste cache'ten okusaydı okul transferi
                // sonrası stale cache penceresinde liste bir satırı gösterip detay 404 verebilirdi. Maliyet:
                // yalnız includeShared=true iken, Teachers.UserId üzerinde tek nokta sorgusu.
                requesterSchoolId = await _context.ResolveTeacherSchoolIdAsync(userProfile.Id);
                query = query.Where(WorksheetAccess.VisibleToTeacherPredicate(_context, userProfile.Id, requesterSchoolId));
            }
            else
            {
                query = query.Where(t => t.CreateUserId != null && t.CreateUserId > 0 && t.CreateUserId == userProfile.Id);
            }
        }

        // Issue #693: deneme oturumu kendi ekranından yönetilir; testler listesinde düzenlenebilir görünmez.
        query = query.Where(t => !_context.MockExamSessions.Any(s => s.WorksheetId == t.Id));

        query = ApplyCommonFilters(query, dto);

        var totalCount = await query.CountAsync(); // Toplam kayıt sayısı
        var tests = await ApplySort(query, _context, dto.SortByParsed, dto.SortDescending, studentId: null)
            .Include(t => t.BookTest)
                .ThenInclude(bt => bt.Book)
            .Include(t => t.WorksheetQuestions)
                .ThenInclude(tq => tq.Question)
            .Skip((dto.pageNumber - 1) * dto.pageSize) // Sayfalama için
            .Take(dto.pageSize)
            .ToListAsync();

        // İsim çözümü: admin için her zaman; öğretmen için yalnız includeShared=true iken (kendi
        // kayıtları zaten adını bildiği için normalde auth-api'ye gitmeye gerek yok).
        var creatorNames = (isAdmin || dto.includeShared)
            ? await ResolveCreatorNamesAsync(tests.Select(t => t.CreateUserId))
            : new Dictionary<int, string>();

        // issue #13: paylaşılan satırlarda bu öğretmene onaylı (aktif) atama izni verilmiş worksheet'ler
        // için CanAssign=true olmalı. Sayfadaki id'ler için tek sorguda çekilir (N+1 yok).
        var grantedWorksheetIds = new HashSet<int>();
        if (!isAdmin && dto.includeShared)
        {
            var pageWorksheetIds = tests.Select(t => t.Id).ToList();
            grantedWorksheetIds = (await _context.WorksheetAccessGrants.AsNoTracking()
                .Where(g => g.TeacherUserId == userProfile.Id && g.RevokedAt == null && pageWorksheetIds.Contains(g.WorksheetId))
                .Select(g => g.WorksheetId)
                .ToListAsync()).ToHashSet();
        }

        var worksheetDtos = tests.Select(t =>
        {
            // Liste akışı: OwnerName admin için, ya da includeShared ile görünür kılınan paylaşılan
            // satırlar için çözülür (issue #11 — kimin worksheet'i olduğu bu özelliğin amacı).
            var isOwnRow = t.CreateUserId.HasValue && t.CreateUserId.Value > 0 && t.CreateUserId.Value == userProfile.Id;
            var isSharedRow = dto.includeShared && !isOwnRow;
            string? ownerName = t.CreateUserId.HasValue
                && creatorNames.TryGetValue(t.CreateUserId.Value, out var on) ? on : null;
            var d = new WorksheetDto
            {
                Id = t.Id,
                Name = t.Name,
                Description = t.Description,
                GradeId = t.GradeId,
                SubjectId = t.SubjectId,
                TopicId = t.TopicId,
                SubTopicId = t.SubTopicId,
                MaxDurationSeconds = t.MaxDurationSeconds,
                IsPracticeTest = t.IsPracticeTest,
                CommentsEnabled = t.CommentsEnabled, // issue #105
                Subtitle = t.Subtitle,
                ImageUrl = t.ImageUrl,
                BadgeText = t.BadgeText,
                BookTestId = t.BookTestId,
                BookId = t.BookTest?.BookId,
                QuestionCount = t.WorksheetQuestions.Count(),
                CanEdit = WorksheetAccess.CanModify(t.CreateUserId, userProfile.Id, isAdmin),
                // İç user id enumerasyonunu önlemek için sadece admin veya sahibine dön.
                CreatedByUserId = (isAdmin || t.CreateUserId == userProfile.Id) ? t.CreateUserId : null,
                CreatedByName = isAdmin && t.CreateUserId.HasValue && creatorNames.TryGetValue(t.CreateUserId.Value, out var name)
                    ? name
                    : null
            };
            // issue #191: sahibi olmadığı bir SchoolOnly satırı sayfaya yalnızca VisibleToTeacherPredicate'in
            // okul eşleşmesi alt sorgusundan geçtiği için gelmiştir → sahibin okulu = istekçinin okulu; satır
            // başına Teachers sorgusu atmadan aynı bilgiyi CanAssign'e taşıyoruz (PublicAssignable ile aynı).
            var ownerSchoolId = isSharedRow && t.TeacherSharing == WorksheetTeacherSharing.SchoolOnly
                ? requesterSchoolId
                : null;
            // Issue #1259: sahibi olmadığı BookAudience satırı da yalnız kitabın erişim listesi alt sorgusundan geçerek gelir.
            ApplyOwnershipAndVisibility(d, t, userProfile.Id, isAdmin, ownerName, populateOwnerName: isSharedRow,
                hasApprovedGrant: grantedWorksheetIds.Contains(t.Id),
                requesterSchoolId: requesterSchoolId, ownerSchoolId: ownerSchoolId,
                inBookAudience: isSharedRow && t.TeacherSharing == WorksheetTeacherSharing.BookAudience);
            return d;
        }).ToList();

        await ExamApp.Api.Services.TopicCovers.CoverTopicResolver.FillAsync(_context, worksheetDtos); // #1406
        return new Paged<WorksheetDto>
        {
            PageNumber = dto.pageNumber,
            PageSize = dto.pageSize,
            TotalCount = totalCount,
            Items = worksheetDtos
        };
    }

    public async Task<Paged<WorksheetDto>> GetWorksheetsForStudentsAsync(ExamFilterDto dto, StudentProfileDto studentProfile)
    {
        var instanceQuery = _context.TestInstances
           .Where(ti => ti.StudentId == studentProfile.Id)
           .Include(ti => ti.WorksheetInstanceQuestions)
           .Include(ti => ti.Worksheet)
           .AsQueryable();


        var query = _context.Worksheets.AsQueryable();

        if (dto.id > 0)
        {
            query = query.Where(t => t.Id == dto.id);
            instanceQuery = instanceQuery.Where(ti => ti.WorksheetId == dto.id);
        }
        else
        {
            if (dto.gradeIds != null && dto.gradeIds.Any())
                query = query.Where(t => dto.gradeIds.Contains(t.GradeId));
            else if (studentProfile != null && studentProfile.GradeId.HasValue)
                query = query.Where(t => t.GradeId == studentProfile.GradeId);

            if (dto.subjectIds != null && dto.subjectIds.Any())
                query = query.Where(t => t.SubjectId.HasValue && dto.subjectIds.Contains(t.SubjectId.Value));

            if (dto.bookTestId > 0)
                query = query.Where(t => t.BookTestId == dto.bookTestId);

            if (!string.IsNullOrEmpty(dto.search))
            {
                var normalizedSearch = dto.search.ToLower(new CultureInfo("tr-TR"));
                query = query.Where(t =>
                    EF.Functions.Like(t.Name.ToLower(), $"%{normalizedSearch}%") ||
                    (t.Subtitle != null && EF.Functions.Like(t.Subtitle.ToLower(), $"%{normalizedSearch}%")) ||
                    EF.Functions.Like(t.Description.ToLower(), $"%{normalizedSearch}%"));
            }
        }

        query = ApplyCommonFilters(query, dto);

        var now = DateTime.UtcNow;

        // Görünürlük kapısı (issue #14): öğrenci yalnızca (a) kendisine/sınıfına aktif ataması
        // olan, VEYA (b) grade uyumlu + StudentVisibility=Normal olan (keşfedilebilir) sınavları
        // görebilir. TeacherSharing bu eksenle ilgisizdir — öğretmenler arası paylaşım öğrencinin
        // kendi öğretmeninin worksheet'lerini görmesini etkilemez.
        query = query.Where(t =>
            _context.ActiveAssignmentsFor(studentProfile.Id, studentProfile.GradeId, studentProfile.SchoolId, now)
                .Any(a => a.WorksheetId == t.Id)
            || (t.StudentVisibility == WorksheetStudentVisibility.Normal
                && studentProfile.GradeId.HasValue && t.GradeId == studentProfile.GradeId.Value));

        if (dto.statuses != null && dto.statuses.Any())
        {
            var studentInstances = _context.TestInstances.Where(ti => ti.StudentId == studentProfile.Id);
            var wantNotStarted = dto.statuses.Contains(-1);
            var wantInProgress = dto.statuses.Contains(0);
            var wantCompleted = dto.statuses.Contains(1);

            query = query.Where(t =>
                (wantNotStarted && !studentInstances.Any(ti => ti.WorksheetId == t.Id)) ||
                (wantInProgress && studentInstances.Any(ti => ti.WorksheetId == t.Id
                    && ti.Status == WorksheetInstanceStatus.Started)) ||
                (wantCompleted && studentInstances.Any(ti => ti.WorksheetId == t.Id
                    && (ti.Status == WorksheetInstanceStatus.Completed
                        || ti.Status == WorksheetInstanceStatus.Expired))));
        }

        // Her worksheet için kaç benzersiz öğrenci instance oluşturmuş
        var worksheetStudentCounts = await _context.TestInstances
            .GroupBy(ti => ti.WorksheetId)
            .Select(g => new
            {
                WorksheetId = g.Key,
                UniqueStudentCount = g.Select(ti => ti.StudentId).Distinct().Count()
            })
            .ToDictionaryAsync(x => x.WorksheetId, x => x.UniqueStudentCount);

        var instances = await instanceQuery.ToListAsync(); // 🔥 Burada `ToListAsync()` çağırarak veriyi hafızaya alıyoruz

        var totalCount = await query.CountAsync(); // Toplam kayıt sayısı
        var tests = await ApplySort(query, _context, dto.SortByParsed, dto.SortDescending, studentProfile.Id)
            .Include(t => t.BookTest)
                .ThenInclude(bt => bt.Book)
            .Include(t => t.WorksheetQuestions)
                .ThenInclude(tq => tq.Question)
            .Skip((dto.pageNumber - 1) * dto.pageSize) // Sayfalama için
            .Take(dto.pageSize)
            .ToListAsync();

        // Bu sayfadaki worksheet'lerden hangileri öğrenciye/sınıfına aktif olarak atanmış
        // (IsAssigned) — kalanlar yalnızca keşfet ile görünüyor demektir.
        var pageWorksheetIds = tests.Select(t => t.Id).ToList();
        var assignedWorksheetIds = (await _context.ActiveAssignmentsFor(studentProfile.Id, studentProfile.GradeId, studentProfile.SchoolId, now)
            .Where(a => pageWorksheetIds.Contains(a.WorksheetId))
            .Select(a => a.WorksheetId)
            .Distinct()
            .ToListAsync())
            .ToHashSet();

        var worksheetDtos = tests.Select(t =>
        {
            var instance = instances.FirstOrDefault(i => i.WorksheetId == t.Id);

            InstanceSummaryDto? instanceDto = null;
            if (instance != null && t.Kind == WorksheetKind.Activity)
            {
                // issue #573: etkinlik puansız — skor/doğru/yanlış hesaplanmaz (0 kalır); yalnız ilerleme (cevaplanan madde).
                instanceDto = new InstanceSummaryDto
                {
                    Id = instance.Id,
                    Name = t.Name,
                    Status = (int)instance.Status,
                    ImageUrl = t.ImageUrl,
                    CompletedDate = instance.EndTime ?? DateTime.UtcNow,
                    DurationMinutes = instance.EndTime.HasValue ?
                (int)(instance.EndTime.Value - instance.StartTime).TotalMinutes : 0,
                    TotalQuestions = instance.WorksheetInstanceQuestions.Count,
                    AnsweredQuestions = instance.WorksheetInstanceQuestions.Count(wiq => wiq.SelectedAnswerId != null || wiq.AnswerPayload != null),
                    CheckCount = instance.CheckCount,
                    FirstCheckCorrectCount = instance.FirstCheckCorrectCount,
                    FirstCheckTotalCount = instance.FirstCheckTotalCount,
                    FirstCompletedAt = instance.FirstCompletedAt // issue #609
                };
            }
            else if (instance != null)
            {
                // issue #571: WorksheetScoring hibrit kuralı (MCQ aynı; etkileşimli cevaplar da sayılır; sorusu silinmiş boş
                // olmayan satır yanlış).
                var correctMap = t.WorksheetQuestions
                    .Where(wq => wq.Question != null)
                    .ToDictionary(wq => wq.Id, wq => wq.Question.CorrectAnswerId);
                // issue #583 (savunma): açık uçlu satır toplama ve sayımlara girmez.
                var openTextIds = t.WorksheetQuestions
                    .Where(wq => wq.Question != null && wq.Question.InteractionType == ExamApp.Api.Services.Interactions.OpenTextGrader.Type)
                    .Select(wq => wq.Id)
                    .ToHashSet();
                WorksheetScoring.AnswerFacts Facts(WorksheetInstanceQuestion wiq) =>
                    new(wiq.SelectedAnswerId, wiq.AnswerPayload != null, wiq.IsCorrect,
                        correctMap.GetValueOrDefault(wiq.WorksheetQuestionId),
                        QuestionKnown: correctMap.ContainsKey(wiq.WorksheetQuestionId),
                        Excluded: openTextIds.Contains(wiq.WorksheetQuestionId));
                var (correct, wrong, _) = WorksheetScoring.Tally(instance.WorksheetInstanceQuestions, Facts);
                var scoredTotal = WorksheetScoring.Total(instance.WorksheetInstanceQuestions, Facts);
                instanceDto = new InstanceSummaryDto
                {
                    Id = instance.Id,
                    Name = t.Name,
                    Status = (int)instance.Status,
                    ImageUrl = t.ImageUrl,
                    CompletedDate = instance.EndTime ?? DateTime.UtcNow,
                    DurationMinutes = instance.EndTime.HasValue ?
                (int)(instance.EndTime.Value - instance.StartTime).TotalMinutes : 0,
                    TotalQuestions = scoredTotal,
                    CorrectAnswers = correct,
                    WrongAnswers = wrong,
                    Score = (correct * 100) / (scoredTotal > 0 ? scoredTotal : 1)
                };
            }

            var d = new WorksheetDto
            {
                Id = t.Id,
                Name = t.Name,
                Description = t.Description,
                GradeId = t.GradeId,
                SubjectId = t.SubjectId,
                TopicId = t.TopicId,
                SubTopicId = t.SubTopicId,
                MaxDurationSeconds = t.MaxDurationSeconds,
                IsPracticeTest = t.IsPracticeTest,
                CommentsEnabled = t.CommentsEnabled, // issue #105
                Subtitle = t.Subtitle,
                ImageUrl = t.ImageUrl,
                BadgeText = t.BadgeText,
                BookTestId = t.BookTestId,
                BookId = t.BookTest?.BookId,
                QuestionCount = t.WorksheetQuestions.Count(),
                Instance = instanceDto, // 💡 Eklenen alan
                InstanceCount = worksheetStudentCounts.TryGetValue(t.Id, out var count) ? count : 0, // 💡 Yeni eklenen alan
                IsAssigned = assignedWorksheetIds.Contains(t.Id)
            };
            // Öğrenci akışı: sahiplik alanları anlamsız (requesterUserId=null, isAdmin=false)
            // → IsOwner=false, OwnerName=null, CanAssign=false (isTeacher=false ile garanti edilir);
            // TeacherSharing/StudentVisibility yine set edilir.
            ApplyOwnershipAndVisibility(d, t, requesterUserId: null, isAdmin: false, isTeacher: false);
            return d;
        }).ToList();

        await ExamApp.Api.Services.TopicCovers.CoverTopicResolver.FillAsync(_context, worksheetDtos); // #1406
        return new Paged<WorksheetDto>
        {
            PageNumber = dto.pageNumber,
            PageSize = dto.pageSize,
            TotalCount = totalCount,
            Items = worksheetDtos
        };
    }

    public async Task<List<WorksheetDto>> GetLatestWorksheetsAsync(int pageNumber, int pageSize, int? ownerUserId = null)
    {
        var query = _context.Worksheets.Where(t => !_context.MockExamSessions.Any(s => s.WorksheetId == t.Id)); // Issue #693
        // Öğretmen (admin değil) yalnızca kendi worksheet'lerini görür.
        if (ownerUserId.HasValue)
            query = query.Where(t => t.CreateUserId == ownerUserId.Value);

        var worksheets = await query
            .OrderByDescending(t => t.CreateTime)
            .ThenByDescending(t => t.Id) // stable tiebreaker when CreateTime collides
            .Skip((pageNumber - 1) * pageSize)
            .Take(pageSize)
            .Include(t => t.BookTest)
            .Include(t => t.WorksheetQuestions)
            .ToListAsync();

        var latest = worksheets.Select(t =>
        {
            var d = new WorksheetDto
            {
                Id = t.Id,
                Name = t.Name,
                Description = t.Description,
                GradeId = t.GradeId,
                SubjectId = t.SubjectId,
                MaxDurationSeconds = t.MaxDurationSeconds,
                IsPracticeTest = t.IsPracticeTest,
                CommentsEnabled = t.CommentsEnabled, // issue #105
                Subtitle = t.Subtitle,
                ImageUrl = t.ImageUrl,
                BadgeText = t.BadgeText,
                BookTestId = t.BookTestId,
                BookId = t.BookTest?.BookId,
                QuestionCount = t.WorksheetQuestions.Count()
            };
            // ownerUserId yalnız admin olmayan öğretmen için dolu → o durumda tüm satırlar sahibinin
            // (bu durumda isOwner=true olduğundan CanAssign zaten CanModify yoluyla true olur).
            // Admin/öğrenci için ownerUserId null: bu bir sahiplik-scope dışı keşif listesi;
            // isTeacher=false ile CanAssign her koşulda false kalır (PublicAssignable sızıntısını önler).
            // OwnerName liste akışında çözülmez.
            ApplyOwnershipAndVisibility(d, t, requesterUserId: ownerUserId, isAdmin: false, isTeacher: ownerUserId.HasValue);
            return d;
        }).ToList();
        await ExamApp.Api.Services.TopicCovers.CoverTopicResolver.FillAsync(_context, latest); // #1406
        return latest;
    }

    public async Task<List<WorksheetDto>> GetPopularWorksheetsAsync(int? gradeId, int pageNumber, int pageSize, int sinceDays, int? ownerUserId = null)
    {
        if (sinceDays <= 0) sinceDays = 30;
        var since = DateTime.UtcNow.AddDays(-sinceDays);

        // Son zamanlarda öğrenciler tarafından çözülen (instance oluşturulan) worksheet'ler
        var popularity = await _context.TestInstances
            .Where(ti => ti.StartTime >= since)
            .GroupBy(ti => ti.WorksheetId)
            .Select(g => new
            {
                WorksheetId = g.Key,
                SolveCount = g.Count(),
                UniqueStudents = g.Select(ti => ti.StudentId).Distinct().Count(),
                LastSolvedAt = g.Max(ti => ti.StartTime)
            })
            .ToListAsync();

        if (popularity.Count == 0)
            return new List<WorksheetDto>();

        var popMap = popularity.ToDictionary(p => p.WorksheetId);
        var worksheetIds = popMap.Keys.ToList();

        var worksheetQuery = _context.Worksheets.Where(w => worksheetIds.Contains(w.Id) && !_context.MockExamSessions.Any(s => s.WorksheetId == w.Id)); // Issue #693
        if (gradeId.HasValue)
            worksheetQuery = worksheetQuery.Where(w => w.GradeId == gradeId.Value);
        // Öğretmen (admin değil) yalnızca kendi worksheet'lerini görür.
        if (ownerUserId.HasValue)
            worksheetQuery = worksheetQuery.Where(w => w.CreateUserId == ownerUserId.Value);

        var worksheets = await worksheetQuery
            .Include(t => t.BookTest)
            .Include(t => t.WorksheetQuestions)
            .ToListAsync();

        var popular = worksheets
            .OrderByDescending(w => popMap[w.Id].SolveCount)
            .ThenByDescending(w => popMap[w.Id].LastSolvedAt)
            .Skip((pageNumber - 1) * pageSize)
            .Take(pageSize)
            .Select(t =>
            {
                var d = new WorksheetDto
                {
                    Id = t.Id,
                    Name = t.Name,
                    Description = t.Description,
                    GradeId = t.GradeId,
                    SubjectId = t.SubjectId,
                    TopicId = t.TopicId,
                    SubTopicId = t.SubTopicId,
                    MaxDurationSeconds = t.MaxDurationSeconds,
                    IsPracticeTest = t.IsPracticeTest,
                    CommentsEnabled = t.CommentsEnabled, // issue #105
                    Subtitle = t.Subtitle,
                    ImageUrl = t.ImageUrl,
                    BadgeText = t.BadgeText,
                    BookTestId = t.BookTestId,
                    BookId = t.BookTest?.BookId,
                    QuestionCount = t.WorksheetQuestions.Count(),
                    InstanceCount = popMap[t.Id].UniqueStudents
                };
                // ownerUserId yalnız admin olmayan öğretmen için dolu (bkz. GetLatestWorksheetsAsync).
                ApplyOwnershipAndVisibility(d, t, requesterUserId: ownerUserId, isAdmin: false, isTeacher: ownerUserId.HasValue);
                return d;
            })
            .ToList();
        await ExamApp.Api.Services.TopicCovers.CoverTopicResolver.FillAsync(_context, popular); // #1406
        return popular;
    }

    public async Task<WorksheetDto?> GetWorksheetByIdAsync(int id, UserProfileDto userProfile, bool isAdmin)
    {
        var worksheet = await _context.Worksheets
            .Include(t => t.BookTest)
                .ThenInclude(bt => bt.Book)
            .Include(t => t.WorksheetQuestions)
                .ThenInclude(tq => tq.Question)
            .FirstOrDefaultAsync(t => t.Id == id);

        if (worksheet == null)
            return null;

        // Öğretmen yalnızca kendi worksheet'ini görebilir; admin hepsini. Yetkisizse "yok" gibi davran.
        // Öğrenci akışı değişmez (öğrenci çözüm için worksheet detayına erişebilir).
        var isStudent = string.Equals(userProfile.Role, UserRole.Student.ToString(), StringComparison.OrdinalIgnoreCase);
        // Legacy (CreateUserId null/0) kayıtlar Public* işaretli olsa bile admin dışında kimseye
        // görünmez — bu kural WorksheetAccess.CanView içinde merkezi olarak uygulanır (issue #11 AC).
        // issue #191: SchoolOnly için sahibin/istekçinin okulu DB'den çözülür (yalnızca gerekiyorsa sorgu atar).
        var (ownerSchoolId, requesterSchoolId) = isStudent
            ? (null, null)
            : await _context.ResolveSchoolContextAsync(worksheet, userProfile.Id, isAdmin);
        // Issue #1259: BookAudience testinde kitabın erişim listesi (yalnız gerekiyorsa sorgu atar).
        var inBookAudience = !isStudent && await _context.ResolveBookAudienceAsync(worksheet, userProfile.Id, isAdmin);
        if (!isStudent && !WorksheetAccess.CanView(worksheet.CreateUserId, userProfile.Id, isAdmin, worksheet.TeacherSharing, worksheet.StudentVisibility,
                requesterSchoolId, ownerSchoolId, inBookAudience))
            return null;

        var isOwner = worksheet.CreateUserId.HasValue && worksheet.CreateUserId.Value > 0
            && worksheet.CreateUserId.Value == userProfile.Id;
        // Bu satır sahiplik/admin dışında yalnızca Public* paylaşım sayesinde görünüyorsa (issue #11),
        // görüntüleyen öğretmenin kimin worksheet'i olduğunu bilmesi gerekir.
        var isSharedRow = !isAdmin && !isOwner && !isStudent;

        string? createdByName = null;
        string? ownerName = null;
        if ((isAdmin || isOwner || isSharedRow) && worksheet.CreateUserId.HasValue && worksheet.CreateUserId.Value > 0)
        {
            var names = await ResolveCreatorNamesAsync(new[] { worksheet.CreateUserId });
            names.TryGetValue(worksheet.CreateUserId.Value, out ownerName);
            if (isAdmin) createdByName = ownerName;
        }

        var result = new WorksheetDto
        {
            Id = worksheet.Id,
            Name = worksheet.Name,
            Description = worksheet.Description,
            GradeId = worksheet.GradeId,
            SubjectId = worksheet.SubjectId,
            MaxDurationSeconds = worksheet.MaxDurationSeconds,
            IsPracticeTest = worksheet.IsPracticeTest,
            CommentsEnabled = worksheet.CommentsEnabled, // issue #105
            Subtitle = worksheet.Subtitle,
            ImageUrl = worksheet.ImageUrl,
            BadgeText = worksheet.BadgeText,
            BookTestId = worksheet.BookTestId,
            BookId = worksheet.BookTest?.BookId,
            QuestionCount = worksheet.WorksheetQuestions.Count(),
            // Issue #693: deneme oturumu testler ekranından değişmez.
            CanEdit = WorksheetAccess.CanModify(worksheet.CreateUserId, userProfile.Id, isAdmin)
                && !await _context.MockExamSessions.AnyAsync(s => s.WorksheetId == worksheet.Id),
            // İç user id enumerasyonunu önlemek için sadece admin veya sahibine dön.
            CreatedByUserId = (isAdmin || worksheet.CreateUserId == userProfile.Id) ? worksheet.CreateUserId : null,
            CreatedByName = createdByName
        };
        // Tekil detay: OwnerName admin, sahip, veya Public* paylaşım sayesinde görülen satır için doldurulur.
        ApplyOwnershipAndVisibility(result, worksheet, userProfile.Id, isAdmin, ownerName, populateOwnerName: isSharedRow,
            requesterSchoolId: requesterSchoolId, ownerSchoolId: ownerSchoolId, inBookAudience: inBookAudience);
        await ExamApp.Api.Services.TopicCovers.CoverTopicResolver.FillAsync(_context, [result]); // #1406: edit screen picker
        return result;
    }

    public async Task<List<WorksheetWithInstanceDto>> GetWorksheetAndInstancesAsync(StudentProfileDto student, int gradeId)
    {
        // Student-scoped worksheet'ler (örn. "Yanlışlarım" practice test'i) yalnızca ilgili
        // öğrenciye görünmeli — sınıf listesine sızmamalı.
        var worksheets = await _context.Worksheets
            .Include(w => w.WorksheetQuestions)
            .Include(w => w.BookTest)
            .Where(w => w.GradeId == gradeId)
            .Where(w => !_context.WorksheetAssignments.Any(a => a.WorksheetId == w.Id && a.StudentId != null)
                || _context.WorksheetAssignments.Any(a => a.WorksheetId == w.Id && a.StudentId == student.Id))
            .ToListAsync();

        var worksheetIds = worksheets.Select(w => w.Id).ToList();

        var instances = await _context.TestInstances
            .Where(i => worksheetIds.Contains(i.WorksheetId) && i.StudentId == student.Id)
            .ToListAsync();

        var result = worksheets.Select(w =>
        {
            var wsDto = new WorksheetDto
            {
                Id = w.Id,
                Name = w.Name,
                Description = w.Description,
                GradeId = w.GradeId,
                SubjectId = w.SubjectId,
                MaxDurationSeconds = w.MaxDurationSeconds,
                IsPracticeTest = w.IsPracticeTest,
                CommentsEnabled = w.CommentsEnabled, // issue #105
                Subtitle = w.Subtitle,
                ImageUrl = w.ImageUrl,
                BadgeText = w.BadgeText,
                BookTestId = w.BookTestId,
                BookId = w.BookTest?.BookId,
                QuestionCount = w.WorksheetQuestions.Count
            };
            // Öğrenci akışı: sahiplik alanları anlamsız → IsOwner=false, OwnerName=null, CanAssign=false
            // (isTeacher=false ile garanti edilir).
            ApplyOwnershipAndVisibility(wsDto, w, requesterUserId: null, isAdmin: false, isTeacher: false);
            return new WorksheetWithInstanceDto
            {
                Worksheet = wsDto,
                Instance = instances.FirstOrDefault(i => i.WorksheetId == w.Id)
            };
        }).ToList();

        return result;
    }

    public async Task<List<WorksheetInstanceQuestionDto>> GetAllCanvasQuestions(bool includeAnswers = false, int maxId = 0)
    {
        var questions = await _context.Questions
            .Include(q => q.Answers)
            .Where(q => q.IsCanvasQuestion && q.Id > maxId)
            .Select(q => new WorksheetInstanceQuestionDto
            {
                Question = new QuestionDto
                {
                    Id = q.Id,
                    X = q.X,
                    Y = q.Y,
                    Width = q.Width,
                    Height = q.Height,
                    SanitizedHeight = q.SanitizedHeight,
                    SourcePageWidth = q.SourcePageWidth,
                    LayoutChoice = q.LayoutChoice,
                    ImageUrl = q.ImageUrl,
                    Answers = includeAnswers ? q.Answers.Select(a => new AnswerDto
                    {
                        X = a.X,
                        Y = a.Y,
                        Width = a.Width,
                        Height = a.Height
                    }).ToList() : new List<AnswerDto>(),
                }
            }
            )
            .ToListAsync();

        foreach (var question in questions)
        {
            var dto = question.Question;
            var fallbackColumns = dto.AnswerColCount > 0
                ? dto.AnswerColCount
                : Math.Max(1, Math.Min(dto.Answers?.Count ?? 0, 4));
        }

        return questions;
    }

    /// <summary>
    /// issue #571: istatistik için tek oturumun doğru/yanlış/boş sayısı (WorksheetScoring hibrit kuralı).
    /// <paramref name="correctMap"/>: WorksheetQuestionId → doğru şık; sorusu silinmiş satır sözlükte yoktur (QuestionKnown=false).
    /// </summary>
    private static (int Correct, int Wrong, int Blank) TallyStatistics(
        WorksheetInstance instance, IReadOnlyDictionary<int, int?> correctMap, IReadOnlySet<int> openTextIds)
        => WorksheetScoring.Tally(instance.WorksheetInstanceQuestions, q =>
        {
            var known = correctMap.TryGetValue(q.WorksheetQuestionId, out var correctAnswerId);
            return new WorksheetScoring.AnswerFacts(q.SelectedAnswerId, q.AnswerPayload != null, q.IsCorrect,
                correctAnswerId, QuestionKnown: known, Excluded: openTextIds.Contains(q.WorksheetQuestionId));
        });

    public async Task<ExamAllStatisticsDto> GetGroupedStudentStatistics(int studentId)
    {
        var testInstances = await _context.TestInstances
            // issue #571: etkinlik (Kind = Activity) puansız — istatistiğe hiç girmez.
            .Where(ti => ti.StudentId == studentId && ti.Worksheet.Kind != WorksheetKind.Activity)
            .Include(ti => ti.Worksheet)
            // review #571: soru zinciri Include EDİLMEZ — zorunlu gezinme + soft-delete filtresi (INNER JOIN) sorusu silinmiş
            // satırı listeden düşürürdü. Doğru şık ayrı sözlükten okunur; sözlükte olmayan soru = bilinmeyen (boş değilse yanlış).
            .Include(ti => ti.WorksheetInstanceQuestions)
            .ToListAsync();

        var worksheetQuestionIds = testInstances
            .SelectMany(ti => ti.WorksheetInstanceQuestions)
            .Select(q => q.WorksheetQuestionId)
            .Distinct()
            .ToList();
        var correctMap = await _context.TestQuestions.AsNoTracking()
            .WithRemovedWorksheetItems() // issue #684: sayfadan kaldırılan madde çözülmüş oturumda puanlanır
            .Where(wq => worksheetQuestionIds.Contains(wq.Id))
            .Select(wq => new { wq.Id, wq.Question.CorrectAnswerId, wq.Question.InteractionType })
            .ToListAsync();
        // issue #583 (savunma): açık uçlu satırlar istatistiğe girmez.
        var openTextIds = correctMap
            .Where(x => x.InteractionType == ExamApp.Api.Services.Interactions.OpenTextGrader.Type)
            .Select(x => x.Id)
            .ToHashSet();
        var correctById = correctMap.ToDictionary(x => x.Id, x => x.CorrectAnswerId);

        // 🔹 Total verileri için
        int totalSolved = testInstances.Count;
        // issue #396: istatistik "puanlı tamamlandı" sayar — süresi dolan (Expired) oturumlar doğru/yanlış/süre toplamına
        // girmez (WorksheetInstanceStatusRules).
        var completedTests = testInstances.Where(ti => ti.Status == WorksheetInstanceStatus.Completed).ToList();
        int completedCount = completedTests.Count;
        int totalCorrect = 0;
        int totalWrong = 0;
        int totalTimeTaken = 0;

        foreach (var instance in completedTests)
        {
            foreach (var question in instance.WorksheetInstanceQuestions)
                totalTimeTaken += question.TimeTaken / 60;

            // issue #571: WorksheetScoring hibrit kuralı (etkileşimli cevaplar da sayılır; doğru şıkkı olmayan sorudaki şık
            // cevabı artık yanlış sayılır — önceden hiç sayılmıyordu).
            var (correct, wrong, _) = TallyStatistics(instance, correctById, openTextIds);
            totalCorrect += correct;
            totalWrong += wrong;
        }

        // 🔹 Gruplama verileri
        var grouped = testInstances
            .GroupBy(ti => new { ti.Worksheet.GradeId, ti.Worksheet.Name })
            .Select(group =>
            {
                var allTests = group.ToList();
                var completed = allTests.Where(ti => ti.Status == WorksheetInstanceStatus.Completed).ToList();

                int groupCorrect = 0;
                int groupWrong = 0;
                int groupTimeTaken = 0;

                foreach (var instance in completed)
                {
                    foreach (var question in instance.WorksheetInstanceQuestions)
                        groupTimeTaken += question.TimeTaken / 60;

                    var (correct, wrong, _) = TallyStatistics(instance, correctById, openTextIds); // issue #571: hibrit kural
                    groupCorrect += correct;
                    groupWrong += wrong;
                }

                return new
                {
                    GradeId = group.Key.GradeId,
                    TestName = group.Key.Name,
                    TotalSolvedTests = allTests.Count,
                    CompletedTests = completed.Count,
                    TotalTimeSpentMinutes = groupTimeTaken,
                    TotalCorrectAnswers = groupCorrect,
                    TotalWrongAnswers = groupWrong
                };
            })
            .ToList();

        // 🔹 Response
        var response = new ExamAllStatisticsDto
        {
            Total = new ExamStatisticsDto
            {
                TotalSolvedTests = totalSolved,
                CompletedTests = completedCount,
                TotalTimeSpentMinutes = totalTimeTaken,
                TotalCorrectAnswers = totalCorrect,
                TotalWrongAnswers = totalWrong
            },
            Grouped = grouped.Select(g => new ExamStatisticsDto
            {
                TotalSolvedTests = g.TotalSolvedTests,
                CompletedTests = g.CompletedTests,
                TotalTimeSpentMinutes = g.TotalTimeSpentMinutes,
                TotalCorrectAnswers = g.TotalCorrectAnswers,
                TotalWrongAnswers = g.TotalWrongAnswers
            }).ToList()
        }; return response;
    }

    public async Task<List<GradeDto>> GetGradesAsync(CancellationToken ct = default)
    {
        var grades = await _context.Grades
            .AsNoTracking()
            .Select(g => new { g.Id, g.Code, g.Name })
            .ToListAsync(ct);
        return GradeOrder.Sort(grades, g => g.Code, g => g.Name, g => g.Id)
            .Select(g => new GradeDto { Id = g.Id, Name = g.Name })
            .ToList();
    }

}
