using System;
using System.Linq.Expressions;
using ExamApp.Foundation.Persistence;
using Microsoft.EntityFrameworkCore;

namespace ExamApp.Api.Data;

public class AppDbContext : DbContext
{
    private int? _currentUserId = 0;  // Varsayılan olarak 0
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
    {
    }
    // BaseController'dan çağrılacak metod
    public void SetCurrentUser(int userId)
    {
        _currentUserId = userId;
    }

    // issue #342: audit/soft-delete hook'u bool overload'larda. EF'in parametresiz SaveChanges() ve
    // SaveChangesAsync(ct) overload'ları bunlara (acceptAllChangesOnSuccess: true) delege eder; böylece
    // SaveChangesAsync(acceptAllChangesOnSuccess: false) dahil HER overload ApplyAuditInfo'dan geçer ve
    // hook tek bir kez çalışır (soft-delete edilen satıra ikinci geçişte UpdateTime yazılmaz).
    public override int SaveChanges(bool acceptAllChangesOnSuccess)
    {
        ApplyAuditInfo();
        return base.SaveChanges(acceptAllChangesOnSuccess);
    }

    public override Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        ApplyAuditInfo();
        return base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
    }

    private static readonly string[] QuestionHashedProperties =
    [
        nameof(Question.ImageUrl), nameof(Question.Text), nameof(Question.SubText), nameof(Question.InteractionType),
        nameof(Question.InteractionPlan), nameof(Question.InteractionSolution), nameof(Question.CorrectAnswerId),
        nameof(Question.PracticeCorrectAnswer), nameof(Question.PassageId),
    ];

    private static readonly string[] AnswerHashedProperties =
    [
        nameof(Answer.Text), nameof(Answer.Tag), nameof(Answer.Order), nameof(Answer.IsDeleted), nameof(Answer.ImageUrl),
    ];

    /// <summary>
    /// Soru hangi yoldan değişirse değişsin eski hash kalmaz; Hangfire işi yeniden hesaplar. Şık değişikliğinde soru bu kayıtta
    /// izlenmiyorsa sıfırlanamaz: şıkları soruyu yüklemeden değiştiren bir yazma yolu eklenirse hash'i de sıfırlamalıdır.
    /// Değer karşılaştırılır: <c>DbSet.Update()</c> her alanı değişmiş işaretlediği için IsModified tek başına bir şey söylemez.
    /// </summary>
    private void ResetQuestionContentHashes()
    {
        var questions = ChangeTracker.Entries<Question>().ToList();
        foreach (var entry in questions.Where(e => e.State == EntityState.Modified))
        {
            if (!ValueChanged(entry, nameof(Question.ContentFingerprint))
                && QuestionHashedProperties.Any(name => ValueChanged(entry, name)))
            {
                entry.Entity.ContentHash = null;
                entry.Entity.ContentFingerprint = null;
            }
        }

        var changedQuestionIds = ChangeTracker.Entries<Answer>()
            .Where(e => e.State is EntityState.Added or EntityState.Deleted
                || (e.State == EntityState.Modified && AnswerHashedProperties.Any(name => ValueChanged(e, name))))
            .Select(e => e.Entity.QuestionId)
            .ToHashSet();
        if (changedQuestionIds.Count == 0)
            return;

        foreach (var entry in questions.Where(e => changedQuestionIds.Contains(e.Entity.Id)))
        {
            if (!ValueChanged(entry, nameof(Question.ContentFingerprint)))
            {
                entry.Entity.ContentHash = null;
                entry.Entity.ContentFingerprint = null;
            }
        }
    }

    private static bool ValueChanged(Microsoft.EntityFrameworkCore.ChangeTracking.EntityEntry entry, string name)
    {
        var property = entry.Property(name);
        return property.IsModified && !Equals(property.OriginalValue, property.CurrentValue);
    }

    private void ApplyAuditInfo()
    {
        ResetQuestionContentHashes();
        SanitizeRichText();

        var entries = ChangeTracker.Entries<BaseEntity>();

        foreach (var entry in entries)
        {
            if (entry.State == EntityState.Added)
            {
                entry.Entity.CreateTime = DateTime.UtcNow;
                entry.Entity.CreateUserId = _currentUserId;
            }
            else if (entry.State == EntityState.Modified)
            {
                // issue #342 review: bu kayıtta soft-delete edilen satır (retry'da hook ikinci kez çalışırken Deleted→Modified
                // olmuş ya da servis IsDeleted=true'yu elle yazmış) güncelleme olarak damgalanmaz; eksik silme alanları doldurulur.
                if (entry.Entity.IsDeleted && entry.Property(e => e.IsDeleted).IsModified)
                {
                    entry.Entity.DeleteTime ??= DateTime.UtcNow;
                    entry.Entity.DeleteUserId ??= _currentUserId;
                    continue;
                }
                entry.Entity.UpdateTime = DateTime.UtcNow;
                entry.Entity.UpdateUserId = _currentUserId;
            }
            else if (entry.State == EntityState.Deleted)
            {
                entry.State = EntityState.Modified; // Soft delete yap
                entry.Entity.IsDeleted = true;
                entry.Entity.DeleteTime = DateTime.UtcNow;
                entry.Entity.DeleteUserId = _currentUserId;
            }
        }
    }
    // #552 security review L2: soru/pasaj HTML'i hangi yoldan yazılırsa yazılsın (oluştur, güncelle, toplu kayıt,
    // soru aktarımı) kayıt anında izin listesiyle temizlenir; yalnız eklenen ya da değişen alanlar.
    private void SanitizeRichText()
    {
        foreach (var entry in ChangeTracker.Entries<Question>())
        {
            SanitizeIfChanged(entry, q => q.Text, (q, v) => q.Text = v);
            SanitizeIfChanged(entry, q => q.SubText, (q, v) => q.SubText = v);
            SanitizeIfChanged(entry, q => q.PracticeCorrectAnswer, (q, v) => q.PracticeCorrectAnswer = v);
        }

        foreach (var entry in ChangeTracker.Entries<Passage>())
        {
            SanitizeIfChanged(entry, p => p.Title, (p, v) => p.Title = v);
            SanitizeIfChanged(entry, p => p.Text, (p, v) => p.Text = v);
        }

        // Issue #699: bilgi kartı metni kullanıcı içeriğidir, aynı kuralla temizlenir.
        foreach (var entry in ChangeTracker.Entries<FlashcardDeck>())
        {
            SanitizeIfChanged(entry, d => d.Title, (d, v) => d.Title = v ?? string.Empty);
        }

        foreach (var entry in ChangeTracker.Entries<Flashcard>())
        {
            SanitizeIfChanged(entry, c => c.Front, (c, v) => c.Front = v ?? string.Empty);
            SanitizeIfChanged(entry, c => c.Back, (c, v) => c.Back = v ?? string.Empty);
        }

        // Issue #700: koçun yazdığı hedef öğrenciye ve veliye gider; not da aynı kuralla temizlenir.
        foreach (var entry in ChangeTracker.Entries<CoachWeeklyGoal>())
        {
            SanitizeIfChanged(entry, g => g.Title, (g, v) => g.Title = v ?? string.Empty);
        }

        foreach (var entry in ChangeTracker.Entries<CoachNote>())
        {
            SanitizeIfChanged(entry, n => n.Body, (n, v) => n.Body = v ?? string.Empty);
        }
    }

    private static void SanitizeIfChanged<T>(
        Microsoft.EntityFrameworkCore.ChangeTracking.EntityEntry<T> entry,
        Expression<Func<T, string?>> property,
        Action<T, string?> set) where T : class
    {
        if (entry.State != EntityState.Added && !(entry.State == EntityState.Modified && entry.Property(property).IsModified))
        {
            return;
        }

        var value = entry.Property(property).CurrentValue;
        var sanitized = Helpers.RichTextSanitizer.Sanitize(value);
        if (!string.Equals(value, sanitized, StringComparison.Ordinal))
        {
            set(entry.Entity, sanitized);
        }
    }

    public DbSet<Student> Students { get; set; } // Öğrenci tablosu
    public DbSet<Teacher> Teachers { get; set; } // Öğretmen tablosu
    public DbSet<Parent> Parents { get; set; } // Veli tablosu
    public DbSet<Worksheet> Worksheets { get; set; }
    public DbSet<Question> Questions { get; set; }
    public DbSet<Answer> Answers { get; set; }
    public DbSet<WorksheetQuestion> TestQuestions { get; set; }
    public DbSet<Grade> Grades { get; set; }
    public DbSet<Subject> Subjects { get; set; }
    public DbSet<GradeSubject> GradeSubjects { get; set; }
    public DbSet<TeacherSubject> TeacherSubjects { get; set; } // Bağımsız öğretmen ↔ ders (issue #95)
    public DbSet<Topic> Topics { get; set; }
    public DbSet<SubTopic> SubTopics { get; set; }
    public DbSet<ClassifierCacheConfig> ClassifierCacheConfigs { get; set; }
    public DbSet<AppliedDataPackage> AppliedDataPackages { get; set; }
    public DbSet<QuestionTransferOrigin> QuestionTransferOrigins { get; set; }
    public DbSet<WorksheetInstance> TestInstances { get; set; }
    public DbSet<WorksheetInstanceQuestion> TestInstanceQuestions { get; set; }
    public DbSet<WorksheetInstanceQuestionDrawing> TestInstanceQuestionDrawings { get; set; }
    public DbSet<WorksheetPrototype> TestPrototypes { get; set; }
    public DbSet<WorksheetPrototypeDetail> TestPrototypeDetail { get; set; }
    public DbSet<WorksheetAssignment> WorksheetAssignments { get; set; }
    public DbSet<StudentPoint> StudentPoints { get; set; }
    public DbSet<StudentPointHistory> StudentPointHistories { get; set; }
    public DbSet<Reward> Rewards { get; set; }
    public DbSet<StudentReward> StudentRewards { get; set; }
    public DbSet<Leaderboard> Leaderboards { get; set; }
    public DbSet<SpecialEvent> SpecialEvents { get; set; }
    public DbSet<StudentSpecialEvent> StudentSpecialEvents { get; set; }
    public DbSet<StudentBadge> StudentBadges { get; set; }
    public DbSet<Book> Books { get; set; }
    public DbSet<BookTest> BookTests { get; set; }
    public DbSet<Passage> Passage { get; set; }
    public DbSet<QuestionSubTopic> QuestionSubTopics { get; set; }
    public DbSet<OutboxMessage> OutboxMessages { get; set; }
    public DbSet<ProgramStep> ProgramSteps { get; set; } // ProgramStep tablosu
    public DbSet<ProgramStepOption> ProgramStepOptions { get; set; } // ProgramStepOption tablosu
    public DbSet<ProgramStepAction> ProgramStepActions { get; set; } // ProgramStepAction tablosu
    public DbSet<UserProgram> UserPrograms { get; set; } // UserProgram tablosu
    public DbSet<UserProgramSchedule> UserProgramSchedules { get; set; } // UserProgramSchedule tablosu
    public DbSet<UserProgramStudyPageSchedule> UserProgramStudyPageSchedules { get; set; } // UserProgramStudyPageSchedule tablosu
    public DbSet<StudyItem> StudyItems { get; set; } // StudyItem tablosu
    public DbSet<StudyItemImage> StudyItemImages { get; set; } // StudyItemImage tablosu
    public DbSet<StudyItemBlock> StudyItemBlocks { get; set; } // Issue #933: sayfa içerik blokları
    public DbSet<TopicStudyLink> TopicStudyLinks { get; set; } // Konu/alt konu harici çalışma linkleri (issue #61)
    public DbSet<TopicStudyLinkAudit> TopicStudyLinkAudits { get; set; } // Çalışma linki denetim kaydı (issue #61)
    public DbSet<LearningOutcomeDetail> LearningOutcomeDetails { get; set; } // LearningOutcomeDetail tablosu
    public DbSet<LearningOutcome> LearningOutcomes { get; set; } // LearningOutcome tablosu
    public DbSet<QuestionLearningOutcome> QuestionLearningOutcomes { get; set; } // Issue #692
    public DbSet<Skill> Skills { get; set; } // Issue #703
    public DbSet<QuestionSkill> QuestionSkills { get; set; } // Issue #703

    public DbSet<QuestionTransferJob> QuestionTransferJobs { get; set; }
    public DbSet<QuestionTransferImportMap> QuestionTransferImportMaps { get; set; }
    public DbSet<WorksheetTransferImportMap> WorksheetTransferImportMaps { get; set; }

    // Issue #1018 (epic #1017): kitaptan aktarım işleri.
    public DbSet<BookImportJob> BookImportJobs { get; set; }
    public DbSet<BookImportJobTest> BookImportJobTests { get; set; }
    public DbSet<BookImportUpload> BookImportUploads { get; set; }
    public DbSet<BookImportPage> BookImportPages { get; set; } // issue #1020
    public DbSet<BookImportCost> BookImportCosts { get; set; } // issue #1024
    public DbSet<BookImportJobEvent> BookImportJobEvents { get; set; } // issue #1265
    public DbSet<SubscriptionPlan> SubscriptionPlans { get; set; } // issue #1019
    public DbSet<SubscriptionPlanFeatureLimit> SubscriptionPlanFeatureLimits { get; set; }
    public DbSet<UserSubscriptionPlan> UserSubscriptionPlans { get; set; }
    public DbSet<StudentGradePromotion> StudentGradePromotions { get; set; }
    public DbSet<SubscriptionPlanPrice> SubscriptionPlanPrices { get; set; } // issue #1108
    public DbSet<SubscriptionPlanChangeAudit> SubscriptionPlanChangeAudits { get; set; } // issue #1086
    public DbSet<SubscriptionPlanAssignmentAudit> SubscriptionPlanAssignmentAudits { get; set; } // issue #1030
    public DbSet<EntitlementUsage> EntitlementUsages { get; set; }
    public DbSet<OfflineSync> OfflineSyncs { get; set; } // #1378
    public DbSet<SchoolLicense> SchoolLicenses { get; set; } // issue #1092
    public DbSet<SchoolSection> SchoolSections { get; set; } // issue #1279
    public DbSet<SchoolSectionMembership> SchoolSectionMemberships { get; set; } // issue #1279
    public DbSet<SchoolAnnouncement> SchoolAnnouncements { get; set; } // issue #1281
    public DbSet<SchoolHomework> SchoolHomeworks { get; set; } // issue #1282
    public DbSet<SchoolHomeworkStudent> SchoolHomeworkStudents { get; set; } // issue #1282
    public DbSet<SchoolHomeworkProgress> SchoolHomeworkProgress { get; set; } // issue #1282
    public DbSet<TeacherSponsorship> TeacherSponsorships { get; set; } // issue #1115
    public DbSet<QuestionHintSet> QuestionHintSets { get; set; } // issue #1113
    public DbSet<QuestionHintStep> QuestionHintSteps { get; set; } // issue #1113
    public DbSet<StudentHintReveal> StudentHintReveals { get; set; } // issue #1113
    public DbSet<WeeklyStudyPlan> WeeklyStudyPlans { get; set; } // issue #1113
    public DbSet<WeeklyStudyPlanTask> WeeklyStudyPlanTasks { get; set; } // issue #1113
    public DbSet<PlacementTest> PlacementTests { get; set; } // issue #1114
    public DbSet<PlacementTestQuestion> PlacementTestQuestions { get; set; } // issue #1114
    public DbSet<PlacementAttempt> PlacementAttempts { get; set; } // issue #1114
    public DbSet<SchoolLicenseAudit> SchoolLicenseAudits { get; set; }

    // Issue #693: deneme sınavları.
    public DbSet<ExamTemplate> ExamTemplates { get; set; }
    public DbSet<ExamTemplateSession> ExamTemplateSessions { get; set; }
    public DbSet<ExamTemplateSection> ExamTemplateSections { get; set; }
    public DbSet<MockExam> MockExams { get; set; }
    public DbSet<MockExamSession> MockExamSessions { get; set; }
    public DbSet<MockExamQuestion> MockExamQuestions { get; set; }
    public DbSet<TargetProgram> TargetPrograms { get; set; }
    public DbSet<StudentTargetGoal> StudentTargetGoals { get; set; }

    public DbSet<QuestionTransferExportBundle> QuestionTransferExportBundles { get; set; }
    public DbSet<QuestionTransferExportMap> QuestionTransferExportMaps { get; set; }

    public DbSet<WorksheetReminder> WorksheetReminders { get; set; }

    public DbSet<WorksheetAccessRequest> WorksheetAccessRequests { get; set; }
    public DbSet<WorksheetAccessGrant> WorksheetAccessGrants { get; set; }

    // Worksheet / soru yorum-soru thread'leri (issue #105)
    public DbSet<WorksheetComment> WorksheetComments { get; set; }
    public DbSet<WorksheetCommentReport> WorksheetCommentReports { get; set; } // issue #305
    public DbSet<WorksheetCommentModerationEvent> WorksheetCommentModerationEvents { get; set; } // issue #335

    // Öğrenci ↔ öğretmen doğrudan mesajlaşma (issue #106)
    public DbSet<Conversation> Conversations { get; set; }
    public DbSet<DirectMessage> DirectMessages { get; set; }
    public DbSet<DirectMessageBlock> DirectMessageBlocks { get; set; }
    public DbSet<DirectMessageReport> DirectMessageReports { get; set; }
    public DbSet<QuestionReport> QuestionReports { get; set; } // issue #781

    // Veli–öğrenci bağlantısı ve davet kodları (issue #419)
    public DbSet<ParentStudentLink> ParentStudentLinks { get; set; }
    public DbSet<ParentInviteCode> ParentInviteCodes { get; set; }
    public DbSet<ParentAccessAudit> ParentAccessAudits { get; set; } // issue #420
    public DbSet<ParentConsent> ParentConsents { get; set; } // issue #438
    public DbSet<StudentBadgeProjection> StudentBadgeProjections { get; set; } // issue #422
    public DbSet<StudentDailyXp> StudentDailyXps { get; set; } // issue #422
    public DbSet<StudentStudyIntention> StudentStudyIntentions { get; set; } // issue #1450
    public DbSet<StudentFollowedSubject> StudentFollowedSubjects { get; set; } // issue #1447
    public DbSet<QuestionAnswerStat> QuestionAnswerStats { get; set; } // issue #526
    public DbSet<QuestionChoiceStat> QuestionChoiceStats { get; set; } // issue #528
    public DbSet<TopicAnswerStat> TopicAnswerStats { get; set; } // issue #533
    public DbSet<ParentHomeworkOverdueMarker> ParentHomeworkOverdueMarkers { get; set; } // issue #423
    public DbSet<ParentInvitation> ParentInvitations { get; set; } // issue #440
    public DbSet<ParentInvitationAttempt> ParentInvitationAttempts { get; set; } // issue #440
    public DbSet<StudentParentGraceReminder> StudentParentGraceReminders { get; set; } // issue #441

    // Ders planlama / randevu (issue #96)
    public DbSet<TeacherAvailabilitySlot> TeacherAvailabilitySlots { get; set; }
    public DbSet<Booking> Bookings { get; set; }
    public DbSet<AskTeacherQuestion> AskTeacherQuestions { get; set; } // issue #1111
    public DbSet<StudentLoginSession> StudentLoginSessions { get; set; } // issue #1372
    public DbSet<QuestionSolutionRecording> QuestionSolutionRecordings { get; set; } // issue #1226

    // Tekrarlayan haftalık müsaitlik kuralı (issue #178)
    public DbSet<RecurringAvailabilityRule> RecurringAvailabilityRules { get; set; }

    public DbSet<School> Schools { get; set; }

    // İl / ilçe referans tabloları (issue #91) — ReferenceDataSeed ile doldurulur.
    public DbSet<Province> Provinces { get; set; }
    public DbSet<District> Districts { get; set; }

    // "Soru Çöz" pratik oturumu (issue #62)
    public DbSet<PracticeSession> PracticeSessions { get; set; }
    public DbSet<PracticeSessionQuestion> PracticeSessionQuestions { get; set; }
    public DbSet<StudentMistakeReason> StudentMistakeReasons { get; set; }
    public DbSet<QuestionSourceActionLog> QuestionSourceActionLogs { get; set; }
    public DbSet<SavedQuestion> SavedQuestions { get; set; }

    // Bilgi kartları (issue #699)
    public DbSet<FlashcardDeck> FlashcardDecks { get; set; }
    public DbSet<Flashcard> Flashcards { get; set; }
    public DbSet<FlashcardDeckAssignment> FlashcardDeckAssignments { get; set; }
    public DbSet<FlashcardReview> FlashcardReviews { get; set; }

    // Koç paneli (issue #700)
    public DbSet<CoachWeeklyGoal> CoachWeeklyGoals { get; set; }
    public DbSet<CoachNote> CoachNotes { get; set; }

    // "Günün soruları" (issue #99)
    public DbSet<DailyQuestionSet> DailyQuestionSets { get; set; }
    public DbSet<DailyQuestionSetItem> DailyQuestionSetItems { get; set; }

    // Login denemeleri (issue #84) — BadgeService servis-to-servis yazar, admin dashboard (issue #6) okur.
    public DbSet<LoginEvent> LoginEvents { get; set; }
    public DbSet<AdminDataAccessLog> AdminDataAccessLogs { get; set; } // issue #246
    public DbSet<AdminUserActionLog> AdminUserActionLogs { get; set; } // issue #156
    public DbSet<LabelingPage> LabelingPages { get; set; }
    public DbSet<LabelingResult> LabelingResults { get; set; }
    public DbSet<LabelingPromptVersion> LabelingPromptVersions { get; set; }

    // Issue #579: etkinlik yapısı — tip başına talimat sürümleri ve kırpma + tip + model önbelleği.
    public DbSet<LabelingActivityPromptVersion> LabelingActivityPromptVersions { get; set; }
    public DbSet<LabelingActivityResult> LabelingActivityResults { get; set; }

    // Issue #577: kitap kaydı (ofset, cevap anahtarı, içindekiler) ve soru kaynağı (kırpma SHA-256 tekrar engeli).
    public DbSet<BookPageOffset> BookPageOffsets { get; set; }
    public DbSet<BookAnswerKeyRange> BookAnswerKeyRanges { get; set; }
    public DbSet<BookTocEntry> BookTocEntries { get; set; }
    public DbSet<BookAudienceMember> BookAudienceMembers { get; set; }
    public DbSet<QuestionSource> QuestionSources { get; set; }

    // Issue #583: açık uçlu cevap değerlendirmesi (öğretmen kuyruğu; puansız).
    public DbSet<OpenTextReview> OpenTextReviews { get; set; }



    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.Entity<Student>()
            .HasMany(s => s.StudentPoints)  // 🟢 Bir Student'in birden fazla StudentPoints kaydı vardır.
            .WithOne(sp => sp.Student)  // 🟢 Bir StudentPoints yalnızca bir Student'e bağlıdır.
            .HasForeignKey(s => s.StudentId);  // 🟢 Foreign Key tanımlaması

        modelBuilder.Entity<Question>()
            .HasOne(q => q.Subject)
            .WithMany(c => c.Questions)
            .HasForeignKey(q => q.SubjectId);

        // issue #471: soru bankası "kendi sorularım" (varsayılan kapsam) CreateUserId ile süzer.
        modelBuilder.Entity<Question>()
            .HasIndex(q => q.CreateUserId);

        // Issue #826: havuzda paylaşılan sorular (Okulum / Herkes) azınlık; kısmi index "Görebildiğim tüm sorular"ı tarama yapmadan besler.
        modelBuilder.Entity<Question>()
            .HasIndex(q => q.BankSharing)
            .HasFilter("\"BankSharing\" <> 0");

        modelBuilder.Entity<Answer>()
            .HasOne(a => a.Question)
            .WithMany(q => q.Answers)
            .HasForeignKey(a => a.QuestionId);

        modelBuilder.Entity<WorksheetQuestion>()
            .HasOne(tq => tq.Worksheet)
            .WithMany(t => t.WorksheetQuestions)
            .HasForeignKey(tq => tq.TestId);

        modelBuilder.Entity<WorksheetQuestion>()
            .HasOne(tq => tq.Question)
            .WithMany(q => q.WorksheetQuestions)
            .HasForeignKey(tq => tq.QuestionId);

        modelBuilder.Entity<Worksheet>()
            .HasMany(w => w.WorksheetQuestions)
            .WithOne(wq => wq.Worksheet)
            .HasForeignKey(wq => wq.TestId);

        // Görünürlük eksenleri (issue #9): non-null, mevcut kayıtlar Private + Normal.
        modelBuilder.Entity<Worksheet>()
            .Property(w => w.TeacherSharing)
            .HasDefaultValue(WorksheetTeacherSharing.Private);

        modelBuilder.Entity<Worksheet>()
            .Property(w => w.StudentVisibility)
            .HasDefaultValue(WorksheetStudentVisibility.Normal);

        modelBuilder.Entity<Worksheet>()
            .HasIndex(w => new { w.TeacherSharing, w.StudentVisibility, w.GradeId, w.CreateUserId });

        // issue #105: yorum-soru anahtarı varsayılan AÇIK; mevcut satırlar true doldurulur. Sentinel = true: aksi halde EF
        // CLR default'u (false) "ayarlanmamış" sayıp insert'te DB default'unu (true) yazardı ve öğretmen worksheet'i
        // kapalı oluşturamazdı. false her zaman açıkça gönderilir, yalnızca true atlanır (DB default'u da true).
        modelBuilder.Entity<Worksheet>()
            .Property(w => w.CommentsEnabled)
            .HasDefaultValue(true)
            .HasSentinel(true);

        // issue #105: yorum thread'leri. Liste sorgusu (WorksheetId, QuestionId) kapsamında CreateTime'a göre sayfalar;
        // reply'lar ParentCommentId ile toplanır. AuthorRole string (AdminDataAccessLog deseni).
        // FK'lar ClientNoAction: worksheet/soru/kök yorum soft-delete edilir (Remove aslında UPDATE); Cascade/SetNull
        // seçilseydi change tracker'daki yorumlar sessizce silinmiş/null'lanmış olurdu. Retire (soft-delete) edilen
        // worksheet'in thread'i görünür kalmalı. DB tarafı NO ACTION — fiziksel silme yapılmıyor.
        modelBuilder.Entity<WorksheetComment>(e =>
        {
            e.Property(c => c.AuthorRole).HasConversion<string>().HasMaxLength(16);
            e.Property(c => c.ResponsibleTeacherSource).HasConversion<string>().HasMaxLength(16); // issue #326
            e.HasOne(c => c.Worksheet).WithMany().HasForeignKey(c => c.WorksheetId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasOne(c => c.Question).WithMany().HasForeignKey(c => c.QuestionId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasOne(c => c.ParentComment).WithMany().HasForeignKey(c => c.ParentCommentId).OnDelete(DeleteBehavior.ClientNoAction);
            // Genel (WorksheetId FK'sını da karşılar) + yalnızca kökleri taşıyan kısmi index: kök listesi
            // (WorksheetId, QuestionId, ParentCommentId IS NULL) ORDER BY CreateTime DESC, Id DESC keyset sayfalaması.
            e.HasIndex(c => new { c.WorksheetId, c.QuestionId, c.CreateTime, c.Id });
            e.HasIndex(c => new { c.WorksheetId, c.QuestionId, c.CreateTime, c.Id }, "IX_WorksheetComments_Roots")
                .HasFilter("\"ParentCommentId\" IS NULL");
            // Reply'lar: kök başına son N + reply sayfalaması (CreateTime, Id) keyset.
            e.HasIndex(c => new { c.ParentCommentId, c.CreateTime, c.Id });
        });

        // issue #305: yorum şikayetleri. Aynı kullanıcı aynı yorumu bir kez şikayet eder (soft-delete edilmemişler arasında
        // tekil — eşzamanlı ikinci istek unique ihlaline düşer, servis idempotent 200'e çevirir). Tekil index CommentId ile
        // başladığından yorum başına sayım/filtre de onu kullanır. FK ClientNoAction (WorksheetComment ile aynı gerekçe).
        modelBuilder.Entity<WorksheetCommentReport>(e =>
        {
            e.Property(r => r.Reason).HasConversion<string>().HasMaxLength(16);
            e.HasOne(r => r.Comment).WithMany().HasForeignKey(r => r.CommentId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasIndex(r => new { r.CommentId, r.ReporterUserId })
                .IsUnique()
                .HasFilter("NOT \"IsDeleted\"");
        });

        // issue #335: yorum moderasyon geçmişi (append-only, FK yok — yorum silinse de olay kalır). Yorum bazlı geçmiş
        // (WorksheetCommentId, CreatedAt desc), aktör bazlı denetim + reddedilen deneme hız sınırı (ActorUserId, CreatedAt),
        // saklama işi (Action, CreatedAt) — tür başına ayrı kesim.
        modelBuilder.Entity<WorksheetCommentModerationEvent>(e =>
        {
            e.Property(m => m.Action).HasConversion<string>().HasMaxLength(32);
            e.HasIndex(m => new { m.WorksheetCommentId, m.CreatedAt }).IsDescending(false, true);
            e.HasIndex(m => new { m.ActorUserId, m.CreatedAt });
            e.HasIndex(m => new { m.Action, m.CreatedAt });
        });

        // issue #106: doğrudan mesajlaşma. Çift başına tek konuşma (tekil index; eşzamanlı ilk mesaj yarışı unique ihlaline
        // düşer, servis mevcut konuşmayı yeniden okur). Konuşma silinmez; yine de diğer tekil index'lerle aynı NOT IsDeleted
        // filtresi. Öğretmen gelen kutusu (TeacherUserId, LastMessageAt) ile, öğrenci listesi (StudentUserId, LastMessageAt) ile
        // sayfalanır — tekil index öğrenci tarafını da karşılar. FK'lar ClientNoAction (WorksheetComment ile aynı gerekçe:
        // soft-delete'te change tracker bağımlıları sessizce null'lamasın).
        modelBuilder.Entity<Conversation>(e =>
        {
            e.HasIndex(c => new { c.StudentUserId, c.TeacherUserId }).IsUnique().HasFilter("NOT \"IsDeleted\"");
            e.HasIndex(c => new { c.TeacherUserId, c.LastMessageAt });
        });

        // Mesajlar konuşma içinde Id ile (keyset, beforeId) sayfalanır; okunmamış sayımı/filtresi kısmi index ile.
        modelBuilder.Entity<DirectMessage>(e =>
        {
            e.Property(m => m.SenderRole).HasConversion<string>().HasMaxLength(16);
            e.HasOne(m => m.Conversation).WithMany().HasForeignKey(m => m.ConversationId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasIndex(m => new { m.ConversationId, m.Id });
            e.HasIndex(m => new { m.ConversationId, m.SenderUserId }, "IX_DirectMessages_Unread")
                .HasFilter("\"ReadAt\" IS NULL");
        });

        // Aktif engel çift başına tekil (kaldırılan = soft-delete edilen satırlar hariç).
        modelBuilder.Entity<DirectMessageBlock>(e =>
        {
            e.HasIndex(b => new { b.TeacherUserId, b.StudentUserId }).IsUnique().HasFilter("NOT \"IsDeleted\"");
        });

        // Aynı kullanıcı aynı mesajı (mesajsız şikayette aynı konuşmayı) bir kez şikayet eder: iki kısmi tekil index (NULL
        // MessageId tek index'te birbirinden farklı sayılırdı). Admin Open listesi (Status, CreateTime) ile.
        modelBuilder.Entity<QuestionReport>(e =>
        {
            e.Property(r => r.Reason).HasConversion<string>().HasMaxLength(16);
            e.Property(r => r.Status).HasConversion<string>().HasMaxLength(16);
            e.Property(r => r.Outcome).HasConversion<string>().HasMaxLength(16);
            e.HasOne(r => r.Question).WithMany().HasForeignKey(r => r.QuestionId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(r => new { r.QuestionId, r.ReporterUserId }, "IX_QuestionReports_Question_Reporter")
                .IsUnique()
                .HasFilter("NOT \"IsDeleted\"");
            e.HasIndex(r => new { r.Status, r.CreateTime });
        });

        modelBuilder.Entity<DirectMessageReport>(e =>
        {
            e.Property(r => r.Reason).HasConversion<string>().HasMaxLength(16);
            e.Property(r => r.Status).HasConversion<string>().HasMaxLength(16);
            e.Property(r => r.ReporterRole).HasConversion<string>().HasMaxLength(16);
            e.HasOne(r => r.Conversation).WithMany().HasForeignKey(r => r.ConversationId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasOne(r => r.Message).WithMany().HasForeignKey(r => r.MessageId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasIndex(r => new { r.MessageId, r.ReporterUserId }, "IX_DirectMessageReports_Message_Reporter")
                .IsUnique()
                .HasFilter("\"MessageId\" IS NOT NULL AND NOT \"IsDeleted\"");
            e.HasIndex(r => new { r.ConversationId, r.ReporterUserId }, "IX_DirectMessageReports_Conversation_Reporter")
                .IsUnique()
                .HasFilter("\"MessageId\" IS NULL AND NOT \"IsDeleted\"");
            e.HasIndex(r => new { r.Status, r.CreateTime });
        });

        // issue #419: veli–öğrenci bağlantısı. Çift başına tek AÇIK (Active ya da Pending) satır (filtreli tekil index;
        // eşzamanlı ikinci redeem unique ihlaline düşer; süresi dolmuş Pending redeem kilidi altında Revoked'a çekilir). Öğrenci başına aktif veli sayımı (StudentId, Status) ile; velinin çocuk listesi
        // (ParentId, Status) ile. Status string (DirectMessageReport deseni). FK'lar ClientNoAction: Parent/Student
        // soft-delete edilir (Remove aslında UPDATE) — Cascade/SetNull change tracker'daki bağlantıları sessizce
        // silmiş/null'lamış olurdu.
        modelBuilder.Entity<ParentStudentLink>(e =>
        {
            e.Property(l => l.Status).HasConversion<string>().HasMaxLength(16);
            // issue #436: kuruluş yolu (string, Unknown yasak) + öğrenci başına tek Active birincil veli. Migration mevcut satırları LegacyV1,
            // öğrenci başına en eski Active satırı IsPrimary yapar.
            e.Property(l => l.Origin).HasConversion<string>().HasMaxLength(24);
            // DB varsayılanı YOK: Unknown (CLR 0) yazımı CHECK ile reddedilir; mevcut satırları migration'ın veri adımı LegacyV1 yapar.
            e.ToTable(t => t.HasCheckConstraint("CK_ParentStudentLinks_Origin_Known",
                "\"Origin\" IN ('LegacyV1', 'InviteCode', 'ParentCreated', 'StudentRegistered')"));
            e.HasIndex(l => l.StudentId, "IX_ParentStudentLinks_Primary_Active")
                .IsUnique()
                .HasFilter("\"IsPrimary\" AND \"Status\" = 'Active'");
            e.HasOne(l => l.Parent).WithMany().HasForeignKey(l => l.ParentId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasOne(l => l.Student).WithMany().HasForeignKey(l => l.StudentId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasIndex(l => new { l.ParentId, l.StudentId }, "IX_ParentStudentLinks_Open_Pair")
                .IsUnique()
                .HasFilter("\"Status\" IN ('Active', 'Pending')");
            e.HasIndex(l => new { l.StudentId, l.Status });
            e.HasIndex(l => new { l.ParentId, l.Status });
        });

        // issue #438: velinin çocuk hesabı açarken verdiği rıza (append-only). Velinin açtığı hesap sayısı (tavan 10) ve "bu çocuğun
        // rızası" sorguları için index'ler; FK'lar ClientNoAction (soft-delete edilen taraf rıza izini silmez).
        modelBuilder.Entity<ParentConsent>(e =>
        {
            e.HasOne(c => c.Parent).WithMany().HasForeignKey(c => c.ParentId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasOne(c => c.Student).WithMany().HasForeignKey(c => c.StudentId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasIndex(c => c.ParentId);
            e.HasIndex(c => c.StudentId);
        });

        // issue #419: davet kodu — düz metin yok, yalnızca HMAC hash'i. Kullanılmamış kodlar arasında hash TEKİL (review D2:
        // çakışma sessizce iki öğrenciye aynı kodu veremez); redeem bu kısmi index'le arar. Öğrencinin geçerli kodu
        // (StudentId, ExpiresAt) ile bulunur/geçersizlenir. UsedByParentId FK'sı navigation'sız.
        modelBuilder.Entity<ParentInviteCode>(e =>
        {
            e.HasOne(c => c.Student).WithMany().HasForeignKey(c => c.StudentId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasOne<Parent>().WithMany().HasForeignKey(c => c.UsedByParentId).OnDelete(DeleteBehavior.ClientNoAction);
            // issue #436: kodu üreten birincil veli (navigation'sız; null = artık kullanılamayan #419 öğrenci kodu).
            e.HasOne<Parent>().WithMany().HasForeignKey(c => c.CreatedByParentId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasIndex(c => c.CodeHash, "IX_ParentInviteCodes_CodeHash_Unused")
                .IsUnique()
                .HasFilter("\"UsedAt\" IS NULL");
            e.HasIndex(c => new { c.StudentId, c.ExpiresAt });
        });

        // issue #420: veli erişim kaydı (append-only, FK yok). Index'ler: "bu veli ne zaman neye baktı" ve "bu çocuğun
        // verisine kim baktı" denetim sorguları (öğrenci tarafındaki V6 erişim geçmişi de ikincisini kullanır).
        // issue #422: rozet projeksiyonu + günlük puan defteri (veli paneli). Tekrar teslim / eşzamanlı yazım UNIQUE ile no-op.
        modelBuilder.Entity<StudentBadgeProjection>(e =>
        {
            e.HasIndex(b => new { b.StudentId, b.BadgeDefinitionId }).IsUnique();
            e.HasOne(b => b.Student).WithMany().HasForeignKey(b => b.StudentId).OnDelete(DeleteBehavior.Cascade);
        });
        // issue #526: nightly per-question answer stats; the global hard-question query orders by the correct rate.
        modelBuilder.Entity<QuestionAnswerStat>(e =>
            e.HasOne(s => s.Question).WithMany().HasForeignKey(s => s.QuestionId).OnDelete(DeleteBehavior.Cascade));
        // issue #528: nightly per-choice counts (first answers); the popular distractor of a question.
        modelBuilder.Entity<QuestionChoiceStat>(e =>
        {
            e.HasKey(c => new { c.QuestionId, c.AnswerId });
            e.HasOne(c => c.Question).WithMany().HasForeignKey(c => c.QuestionId).OnDelete(DeleteBehavior.Cascade);
        });
        modelBuilder.Entity<TopicAnswerStat>(e => e.HasKey(t => new { t.GradeId, t.TopicId })); // #533: no FK, rebuilt nightly
        modelBuilder.Entity<StudentDailyXp>(e =>
        {
            e.HasIndex(d => new { d.StudentId, d.Day }).IsUnique();
            e.HasOne(d => d.Student).WithMany().HasForeignKey(d => d.StudentId).OnDelete(DeleteBehavior.Cascade);
        });

        // Issue #1447: gelişim haritasında takip edilen dersler.
        modelBuilder.Entity<StudentFollowedSubject>(e =>
        {
            e.HasIndex(f => new { f.StudentId, f.SubjectId }).IsUnique();
            e.HasOne(f => f.Student).WithMany().HasForeignKey(f => f.StudentId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(f => f.Subject).WithMany().HasForeignKey(f => f.SubjectId).OnDelete(DeleteBehavior.Cascade);
        });

        // Issue #1450: öğrenci başına tek çalışma niyeti.
        modelBuilder.Entity<StudentStudyIntention>(e =>
        {
            e.HasIndex(i => i.StudentId).IsUnique();
            e.HasOne(i => i.Student).WithMany().HasForeignKey(i => i.StudentId).OnDelete(DeleteBehavior.Cascade);
            e.Property(i => i.When).HasMaxLength(StudentStudyIntention.WhenMax);
            e.Property(i => i.Where).HasMaxLength(StudentStudyIntention.WhereMax);
            e.Property(i => i.Obstacle).HasMaxLength(StudentStudyIntention.ObstacleMax);
            e.Property(i => i.Then).HasMaxLength(StudentStudyIntention.ThenMax);
        });

        modelBuilder.Entity<ParentAccessAudit>(e =>
        {
            e.HasIndex(a => new { a.ParentId, a.At });
            e.HasIndex(a => new { a.StudentId, a.At });
            // issue #424: saklama süresi temizliği (ParentAccessAuditRetentionJob) ve admin listesinin veli/öğrenci filtresiz,
            // tarih aralıklı sorgusu (AdminDataAccessLog deseni).
            e.HasIndex(a => a.At);
        });

        // issue #423: gecikmiş ödev bildirimi (test, öğrenci) başına en fazla bir kez — job tekrarı/yarışı DB seviyesinde tekilleşir.
        // issue #423: süpürücünün "EndAt geçti" taraması için filtreli index (çoğu atamada EndAt null).
        modelBuilder.Entity<WorksheetAssignment>()
            .HasIndex(a => a.EndAt, "IX_WorksheetAssignments_EndAt_NotNull")
            .HasFilter("\"EndAt\" IS NOT NULL");

        // issue #440: öğrencinin veli daveti. Öğrenci başına tek Pending davet (filtreli tekil index — eşzamanlı ikinci davet unique
        // ihlaline düşer); token hash'i tekil (null = mevcut veli daveti, token yok). Status string. FK'lar ClientNoAction (soft-delete).
        modelBuilder.Entity<ParentInvitation>(e =>
        {
            e.Property(i => i.Status).HasConversion<string>().HasMaxLength(16);
            e.HasOne(i => i.Student).WithMany().HasForeignKey(i => i.StudentId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasOne(i => i.Parent).WithMany().HasForeignKey(i => i.ParentId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasOne(i => i.Link).WithMany().HasForeignKey(i => i.LinkId).OnDelete(DeleteBehavior.ClientNoAction);
            e.HasIndex(i => i.StudentId, "IX_ParentInvitations_Student_Pending")
                .IsUnique()
                .HasFilter("\"Status\" = 'Pending'");
            e.HasIndex(i => i.TokenHash, "IX_ParentInvitations_TokenHash")
                .IsUnique()
                .HasFilter("\"TokenHash\" IS NOT NULL");
            e.HasIndex(i => new { i.StudentId, i.Email });
            e.HasIndex(i => new { i.Email, i.CreatedAt }); // hedef e-posta başına 24 saat tavanı (anti-spam)
            e.HasIndex(i => new { i.ParentId, i.Status });
            e.HasIndex(i => i.LinkId);
        });
        modelBuilder.Entity<ParentInvitationAttempt>(e => e.HasIndex(a => new { a.StudentUserId, a.AttemptedAt }));

        // issue #441: hoşgörü süresi hatırlatması (öğrenci, bitiş, kalan gün) başına bir kez; sayaç / admin sayımları için index.
        modelBuilder.Entity<StudentParentGraceReminder>(e => e.HasIndex(r => new { r.StudentId, r.GraceEndsAt, r.DaysLeft }).IsUnique());
        modelBuilder.Entity<Student>().HasIndex(st => st.ParentRequirementStartedAt, "IX_Students_ParentRequirementStartedAt")
            .HasFilter("\"ParentRequirementStartedAt\" IS NOT NULL");

        modelBuilder.Entity<ParentHomeworkOverdueMarker>(e =>
        {
            e.HasIndex(m => new { m.WorksheetId, m.StudentId }).IsUnique();
            e.HasIndex(m => m.ProcessedAt);
        });

        // Bağımsız öğretmen (issue #92): mevcut tüm öğretmen kayıtları okula bağlı sayılır → Approved.
        // Kolon default'u olmazsa EF CLR default'u (0 = Pending) yazar; bu yüzden açıkça Approved.
        // Sentinel = Approved: aksi halde EF, CLR default'u olan Pending'i "ayarlanmamış" sayıp
        // insert'te DB default'unu (Approved) kullanır ve bağımsız öğretmen Pending başlayamaz.
        modelBuilder.Entity<Teacher>()
            .Property(t => t.ApprovalStatus)
            .HasDefaultValue(TeacherApprovalStatus.Approved)
            .HasSentinel(TeacherApprovalStatus.Approved);

        modelBuilder.Entity<Teacher>()
            .Property(t => t.IsIndependentTutor)
            .HasDefaultValue(false);

        // issue #234: onay bekleyen okul bağlantısı talebi. School'a ikinci FK — SchoolId ile karışmasın diye
        // açıkça yapılandırılır. ClientNoAction: okullar soft-delete edilir (Remove aslında UPDATE); SetNull/Cascade
        // seçilseydi change tracker'daki bekleyen talepler sessizce null'a çekilirdi. DB tarafı NO ACTION.
        modelBuilder.Entity<Teacher>()
            .HasOne(t => t.RequestedSchool)
            .WithMany()
            .HasForeignKey(t => t.RequestedSchoolId)
            .OnDelete(DeleteBehavior.ClientNoAction);

        // issue #259: kullanıcı başına tek CANLI öğretmen / öğrenci kaydı. Register uçlarındaki okul kilitleri (#234
        // öğretmen, #259 öğrenci) "mevcut satır" üzerinden karar verir; eşzamanlı ilk kayıtla ikinci bir satır
        // açılabilseydi kilit o satır üzerinden aşılırdı. Soft-delete edilmiş satırlar hariç (global !IsDeleted filtresi
        // ile aynı küme). İhlal register akışlarında 409'a eşlenir.
        modelBuilder.Entity<Teacher>()
            .HasIndex(t => t.UserId)
            .IsUnique()
            .HasFilter("NOT \"IsDeleted\"");

        modelBuilder.Entity<Student>()
            .HasIndex(s => s.UserId)
            .IsUnique()
            .HasFilter("NOT \"IsDeleted\"");

        // issue #361 review (security Low-1): doğrulanmış üyelik okulsuz olamaz — okul temizlenirken doğrulama da temizlenmeli
        // (aksi halde sonradan yazılan okul önceki doğrulamayı miras alırdı). Servis kuralının DB dayanağı.
        modelBuilder.Entity<Student>()
            .ToTable(t => t.HasCheckConstraint(
                "CK_Students_SchoolVerifiedRequiresSchool",
                "\"SchoolId\" IS NOT NULL OR \"SchoolVerifiedAt\" IS NULL"));

        // İl / ilçe referans tabloları + okul adresi (issue #91).
        // Referans kayıtlar silinemez (Restrict) — okul FK'leri nullable, mevcut satırlar etkilenmez.
        modelBuilder.Entity<Province>()
            .HasIndex(p => p.Name)
            .IsUnique();

        modelBuilder.Entity<District>()
            .HasOne(d => d.Province)
            .WithMany(p => p.Districts)
            .HasForeignKey(d => d.ProvinceId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<District>()
            .HasIndex(d => new { d.ProvinceId, d.Name })
            .IsUnique();

        modelBuilder.Entity<School>()
            .HasOne(s => s.Province)
            .WithMany()
            .HasForeignKey(s => s.ProvinceId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<School>()
            .HasOne(s => s.District)
            .WithMany()
            .HasForeignKey(s => s.DistrictId)
            .OnDelete(DeleteBehavior.Restrict);

        // MEB kurum kodu (issue #216): dolu olduğunda benzersiz. Soft-delete edilmiş satırlar da
        // dahil — aynı kodla ikinci kayıt açılmasın; içe aktarma aracı IgnoreQueryFilters ile bakar.
        modelBuilder.Entity<School>()
            .HasIndex(s => s.ExternalCode)
            .IsUnique()
            .HasFilter("\"ExternalCode\" IS NOT NULL");

        // 📌 Grade - Subject İlişkisi
        modelBuilder.Entity<GradeSubject>()
            .HasOne(gs => gs.Grade)
            .WithMany(g => g.GradeSubjects)
            .HasForeignKey(gs => gs.GradeId);

        modelBuilder.Entity<GradeSubject>()
            .HasOne(gs => gs.Subject)
            .WithMany(s => s.GradeSubjects)
            .HasForeignKey(gs => gs.SubjectId);

        // 📌 Teacher - Subject İlişkisi (issue #95: bağımsız öğretmenin verdiği dersler)
        modelBuilder.Entity<TeacherSubject>()
            .HasOne(ts => ts.Teacher)
            .WithMany(t => t.TeacherSubjects)
            .HasForeignKey(ts => ts.TeacherId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<TeacherSubject>()
            .HasOne(ts => ts.Subject)
            .WithMany(s => s.TeacherSubjects)
            .HasForeignKey(ts => ts.SubjectId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<TeacherSubject>()
            .HasIndex(ts => new { ts.TeacherId, ts.SubjectId })
            .IsUnique();

        // TeacherSubject BaseEntity değil (hard delete); soft-delete edilmiş Teacher/Subject'e bağlı
        // satırlar görünmesin diye uçlardaki global filtrelerle eşleşen filtre tanımlanır (EF 10622 uyarısı).
        modelBuilder.Entity<TeacherSubject>()
            .HasQueryFilter(ts => !ts.Teacher.IsDeleted && !ts.Subject.IsDeleted);

        // Arama sorgusu (IsIndependentTutor && ApprovalStatus == Approved) için bileşik index.
        modelBuilder.Entity<Teacher>()
            .HasIndex(t => new { t.IsIndependentTutor, t.ApprovalStatus });


        modelBuilder.Entity<StudentPoint>()
            .HasIndex(sp => sp.StudentId)
            .IsUnique();

        modelBuilder.Entity<StudentPointHistory>()
            .HasOne(sph => sph.Student)
            .WithMany()
            .HasForeignKey(sph => sph.StudentId);

        modelBuilder.Entity<StudentReward>()
            .HasOne(sr => sr.Student)
            .WithMany()
            .HasForeignKey(sr => sr.StudentId);

        modelBuilder.Entity<StudentReward>()
            .HasOne(sr => sr.Reward)
            .WithMany(r => r.StudentRewards)
            .HasForeignKey(sr => sr.RewardId);

        modelBuilder.Entity<Leaderboard>()
            .HasOne(lb => lb.Student)
            .WithMany()
            .HasForeignKey(lb => lb.StudentId);

        modelBuilder.Entity<StudentSpecialEvent>()
            .HasOne(sse => sse.Student)
            .WithMany()
            .HasForeignKey(sse => sse.StudentId);

        modelBuilder.Entity<StudentSpecialEvent>()
            .HasOne(sse => sse.SpecialEvent)
            .WithMany()
            .HasForeignKey(sse => sse.SpecialEventId);

        modelBuilder.Entity<Student>()
            .HasMany(s => s.StudentBadges)
            .WithOne(sb => sb.Student)
            .HasForeignKey(sb => sb.StudentId);

        modelBuilder.Entity<Badge>()
            .HasMany(b => b.StudentBadges)
            .WithOne(sb => sb.Badge)
            .HasForeignKey(sb => sb.BadgeId);

        modelBuilder.Entity<Passage>()
            .HasMany(p => p.Questions)
            .WithOne(q => q.Passage)
            .HasForeignKey(q => q.PassageId);

        // issue #573: etkinlik yönergesi sınırlı uzunluk (DTO doğrulamasıyla aynı sınır).
        modelBuilder.Entity<Passage>()
            .Property(p => p.Instruction)
            .HasMaxLength(ExamApp.Api.Data.Passage.MaxInstructionLength);

        modelBuilder.Entity<Question>()
            .HasMany(q => q.Answers)
            .WithOne(a => a.Question)
            .HasForeignKey(a => a.QuestionId)
            .OnDelete(DeleteBehavior.Cascade); // Eğer soru silinirse cevaplar da silinsin

        modelBuilder.Entity<Question>()
            .HasOne(q => q.CorrectAnswer)  // Doğru cevap için ayrı ilişki
            .WithMany() // Burada WithMany() ile ilişkiyi tek yönlü yapıyoruz!
            .HasForeignKey(q => q.CorrectAnswerId)
            .OnDelete(DeleteBehavior.Restrict); // Döngüsel bağımlılığı önlemek için

        modelBuilder.Entity<Worksheet>()
            .HasOne(q => q.BookTest)
            .WithMany()
            .HasForeignKey(q => q.BookTestId)
            .OnDelete(DeleteBehavior.Restrict);  // Silme işlemi sırasında bağımsız kalmasını sağlıyoruz

        modelBuilder.Entity<BookTest>()
            .HasOne(bt => bt.Book)
            .WithMany(b => b.BookTests)
            .HasForeignKey(bt => bt.BookId)
            .OnDelete(DeleteBehavior.Cascade); // Eğer bir kitap silinirse, testleri de silinsin.

        modelBuilder.Entity<QuestionSubTopic>()
            .HasOne(qst => qst.Question)
            .WithMany(q => q.QuestionSubTopics)
            .HasForeignKey(qst => qst.QuestionId);

        modelBuilder.Entity<QuestionSubTopic>()
            .HasOne(qst => qst.SubTopic)
            .WithMany(st => st.QuestionSubTopics)
            .HasForeignKey(qst => qst.SubTopicId);

        modelBuilder.Entity<QuestionTransferImportMap>()
            .HasIndex(m => new { m.SourceKey, m.ExternalQuestionKey })
            .IsUnique();

        modelBuilder.Entity<WorksheetTransferImportMap>()
            .HasIndex(m => new { m.SourceKey, m.ExternalWorksheetKey })
            .IsUnique();

        // Issue #693: sonuçlar şablona ve oturum kayıtlarına bağlıdır; zincirleme silme yok.
        modelBuilder.Entity<TargetProgram>().HasIndex(p => new { p.ScoreType, p.Year, p.NormalizedKey }).IsUnique().HasFilter("NOT \"IsDeleted\"");
        modelBuilder.Entity<StudentTargetGoal>().HasKey(g => g.StudentId);
        modelBuilder.Entity<StudentTargetGoal>().HasOne(g => g.Student).WithOne().HasForeignKey<StudentTargetGoal>(g => g.StudentId).OnDelete(DeleteBehavior.Cascade);
        // Hedef olarak seçilmiş program silinmez (servis engeller, FK son savunma).
        modelBuilder.Entity<StudentTargetGoal>().HasOne(g => g.TargetProgram).WithMany().HasForeignKey(g => g.TargetProgramId).OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<ExamTemplate>().HasIndex(t => t.Code).IsUnique();
        // Seed kimlikleri sayacı ilerletmez: yeni kayıt 1'den başlasa birincil anahtar çakışırdı.
        modelBuilder.Entity<ExamTemplate>().Property(t => t.Id).HasIdentityOptions(startValue: 1000);
        modelBuilder.Entity<ExamTemplateSession>().Property(s => s.Id).HasIdentityOptions(startValue: 1000);
        modelBuilder.Entity<ExamTemplateSection>().Property(s => s.Id).HasIdentityOptions(startValue: 1000);
        modelBuilder.Entity<ExamTemplateSession>().HasOne(s => s.ExamTemplate).WithMany(t => t.Sessions).HasForeignKey(s => s.ExamTemplateId).OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<ExamTemplateSection>().HasOne(s => s.Session).WithMany(t => t.Sections).HasForeignKey(s => s.ExamTemplateSessionId).OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<MockExam>().HasOne(e => e.ExamTemplate).WithMany().HasForeignKey(e => e.ExamTemplateId).OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<MockExam>().HasOne(e => e.Grade).WithMany().HasForeignKey(e => e.GradeId).OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<MockExam>().HasIndex(e => e.GradeId); // tekil süzgeçli indeks FK indeksinin yerini tutmaz
        modelBuilder.Entity<MockExam>().HasIndex(e => e.GradeId, "IX_MockExams_GradeId_FreeTrial").IsUnique().HasFilter("\"IsFreeTrial\" AND NOT \"IsDeleted\"");
        modelBuilder.Entity<MockExamSession>().HasOne(s => s.MockExam).WithMany(e => e.Sessions).HasForeignKey(s => s.MockExamId).OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<MockExamSession>().HasOne(s => s.TemplateSession).WithMany().HasForeignKey(s => s.ExamTemplateSessionId).OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<MockExamSession>().HasOne(s => s.Worksheet).WithMany().HasForeignKey(s => s.WorksheetId).OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<MockExamSession>().HasIndex(s => s.WorksheetId).IsUnique();
        modelBuilder.Entity<MockExamQuestion>().HasOne(q => q.MockExamSession).WithMany(s => s.Questions).HasForeignKey(q => q.MockExamSessionId).OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<MockExamQuestion>().HasOne(q => q.Section).WithMany().HasForeignKey(q => q.ExamTemplateSectionId).OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<MockExamQuestion>().HasOne(q => q.WorksheetQuestion).WithMany().HasForeignKey(q => q.WorksheetQuestionId).OnDelete(DeleteBehavior.Restrict);
        modelBuilder.Entity<MockExamQuestion>().HasIndex(q => q.WorksheetQuestionId).IsUnique();
        ExamTemplateSeed.Apply(modelBuilder);

        modelBuilder.Entity<QuestionTransferExportBundle>()
            .HasIndex(b => new { b.SourceKey, b.BundleNo })
            .IsUnique();

        modelBuilder.Entity<QuestionTransferExportMap>()
            .HasIndex(m => new { m.SourceKey, m.QuestionId })
            .IsUnique();

        modelBuilder.Entity<StudyItemImage>()
            .HasOne(i => i.StudyItem)
            .WithMany(p => p.Images)
            .HasForeignKey(i => i.StudyItemId)
            .OnDelete(DeleteBehavior.Cascade);

        // Issue #933: bloklar sayfayla birlikte gider; soru silinirse blok kalır (QuestionId null, öğrenciye gösterilmez).
        modelBuilder.Entity<StudyItemBlock>()
            .HasOne(b => b.StudyItem)
            .WithMany(p => p.Blocks)
            .HasForeignKey(b => b.StudyItemId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<StudyItemBlock>()
            .HasOne(b => b.Question)
            .WithMany()
            .HasForeignKey(b => b.QuestionId)
            .OnDelete(DeleteBehavior.SetNull);

        modelBuilder.Entity<StudyItemBlock>()
            .HasIndex(b => new { b.StudyItemId, b.SortOrder });

        // ---- Konu / alt konu çalışma linkleri (issue #61) ----

        // En az bir kapsam (konu veya alt konu) dolu olmalı — servis doğrulamasının DB dayanağı.
        modelBuilder.Entity<TopicStudyLink>()
            .ToTable(t => t.HasCheckConstraint(
                "CK_TopicStudyLinks_TopicOrSubTopic",
                "\"TopicId\" IS NOT NULL OR \"SubTopicId\" IS NOT NULL"));

        // Öğrenci sonuç ekranı ve 7-aktif-link sayımı alt konu + IsActive ile filtreler.
        modelBuilder.Entity<TopicStudyLink>()
            .HasIndex(l => new { l.SubTopicId, l.IsActive });

        // Konu seviyesi liste/sayım: TopicId + SubTopicId IS NULL + IsActive.
        modelBuilder.Entity<TopicStudyLink>()
            .HasIndex(l => new { l.TopicId, l.SubTopicId, l.IsActive });

        // Denetim kaydı linkten bağımsız yaşar. Link soft-delete edilir (Remove aslında UPDATE) — ClientNoAction: EF
        // Remove sırasında change tracker'daki audit satırlarının ilişkisini koparmaya/silmeye ÇALIŞMAZ (Restrict/Cascade
        // seçilseydi "association severed" hatası ya da audit silme olurdu). DB tarafı NO ACTION: fiziksel link silme engellenir.
        modelBuilder.Entity<TopicStudyLinkAudit>()
            .HasOne(a => a.Link)
            .WithMany()
            .HasForeignKey(a => a.LinkId)
            .OnDelete(DeleteBehavior.ClientNoAction);

        modelBuilder.Entity<TopicStudyLinkAudit>()
            .HasIndex(a => new { a.LinkId, a.OccurredAtUtc });

        modelBuilder.Entity<UserProgramStudyPageSchedule>()
            .HasOne(s => s.UserProgram)
            .WithMany(p => p.StudyItemSchedules)
            .HasForeignKey(s => s.UserProgramId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<UserProgramStudyPageSchedule>()
            .HasOne(s => s.StudyItem)
            .WithMany()
            .HasForeignKey(s => s.StudyItemId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<WorksheetAssignment>()
            .HasOne(wa => wa.Worksheet)
            .WithMany()
            .HasForeignKey(wa => wa.WorksheetId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<WorksheetAssignment>()
            .HasOne(wa => wa.Student)
            .WithMany()
            .HasForeignKey(wa => wa.StudentId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<WorksheetAssignment>()
            .HasOne(wa => wa.Grade)
            .WithMany()
            .HasForeignKey(wa => wa.GradeId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<WorksheetAssignment>()
            .HasIndex(wa => new { wa.StudentId, wa.WorksheetId, wa.StartAt });

        modelBuilder.Entity<WorksheetAssignment>()
            .HasIndex(wa => new { wa.GradeId, wa.WorksheetId, wa.StartAt });

        // issue #1296: şube hedefi. Şube soft delete edilir; satır silinmez (Restrict).
        modelBuilder.Entity<WorksheetAssignment>()
            .HasOne(wa => wa.Section)
            .WithMany()
            .HasForeignKey(wa => wa.SectionId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<WorksheetReminder>()
            .HasOne(wr => wr.Worksheet)
            .WithMany()
            .HasForeignKey(wr => wr.WorksheetId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<WorksheetReminder>()
            .HasOne(wr => wr.Student)
            .WithMany()
            .HasForeignKey(wr => wr.StudentId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<WorksheetReminder>()
            .HasIndex(wr => new { wr.WorksheetId, wr.StudentId })
            .IsUnique();

        // Atama izni akışı (issue #13)
        modelBuilder.Entity<WorksheetAccessRequest>()
            .HasOne(r => r.Worksheet)
            .WithMany()
            .HasForeignKey(r => r.WorksheetId)
            .OnDelete(DeleteBehavior.Cascade);

        // Tek bekleyen talep: (WorksheetId, RequesterUserId) yalnız Status=Pending iken unique
        // — 409'un DB dayanağı.
        modelBuilder.Entity<WorksheetAccessRequest>()
            .HasIndex(r => new { r.WorksheetId, r.RequesterUserId })
            .IsUnique()
            .HasFilter("\"Status\" = 0");

        modelBuilder.Entity<WorksheetAccessGrant>()
            .HasOne(g => g.Worksheet)
            .WithMany()
            .HasForeignKey(g => g.WorksheetId)
            .OnDelete(DeleteBehavior.Cascade);

        // Aktif tek grant: (WorksheetId, TeacherUserId) yalnız RevokedAt IS NULL iken unique.
        modelBuilder.Entity<WorksheetAccessGrant>()
            .HasIndex(g => new { g.WorksheetId, g.TeacherUserId })
            .IsUnique()
            .HasFilter("\"RevokedAt\" IS NULL");

        // ---- Ders planlama / randevu (issue #96) ----

        modelBuilder.Entity<TeacherAvailabilitySlot>()
            .HasOne(s => s.Teacher)
            .WithMany()
            .HasForeignKey(s => s.TeacherId)
            .OnDelete(DeleteBehavior.Cascade);

        // Öğrencinin "şu öğretmenin gelecekteki boş slotları" sorgusu bu index'i kullanır.
        modelBuilder.Entity<TeacherAvailabilitySlot>()
            .HasIndex(s => new { s.TeacherId, s.Date, s.StartTime });

        // Aynı öğretmen için birebir aynı aralık iki kez tanımlanamaz.
        modelBuilder.Entity<TeacherAvailabilitySlot>()
            .HasIndex(s => new { s.TeacherId, s.Date, s.StartTime, s.EndTime })
            .IsUnique()
            .HasFilter("NOT \"IsDeleted\"");

        // ---- Tekrarlayan haftalık müsaitlik kuralı (issue #178) ----

        modelBuilder.Entity<RecurringAvailabilityRule>()
            .HasOne(r => r.Teacher)
            .WithMany()
            .HasForeignKey(r => r.TeacherId)
            .OnDelete(DeleteBehavior.Cascade);

        // Top-up sweep'i öğretmenin aktif kurallarını gün bazında çeker.
        modelBuilder.Entity<RecurringAvailabilityRule>()
            .HasIndex(r => new { r.TeacherId, r.DayOfWeek });

        // Birebir aynı kural (gün+saat+başlangıç tarihi) iki kez açılamaz — eşzamanlı yarışın DB dayanağı.
        // Tarih aralıkları kesişmeyen aynı gün+saat kuralları (örn. dönem dönem) geçerli olduğundan
        // EffectiveFrom index'e dahil; kesişen aralıkların reddi servis katmanındadır (issue #178 inceleme).
        modelBuilder.Entity<RecurringAvailabilityRule>()
            .HasIndex(r => new { r.TeacherId, r.DayOfWeek, r.StartTime, r.EndTime, r.EffectiveFrom })
            .IsUnique()
            .HasFilter("\"IsActive\" AND NOT \"IsDeleted\"");

        // Kural soft-delete edildiğinde somut slotlar referansı korur (raporlama + sweep doğruluğu).
        // ClientNoAction: EF istemci tarafında cascade/set-null YAPMAZ — SetNull/Cascade seçilseydi
        // kural Remove() edilirken change tracker'daki slotların FK'sı null'a çekilirdi (soft delete
        // deseninde Remove aslında UPDATE'tir). DB tarafı NO ACTION: fiziksel silme olmaz; Teacher
        // cascade'i tek statement içinde hem kuralı hem slotu sildiği için NO ACTION (RESTRICT'in
        // aksine statement sonunda kontrol edilir) onunla çakışmaz.
        modelBuilder.Entity<TeacherAvailabilitySlot>()
            .HasOne(s => s.RecurringAvailabilityRule)
            .WithMany(r => r.GeneratedSlots)
            .HasForeignKey(s => s.RecurringAvailabilityRuleId)
            .OnDelete(DeleteBehavior.ClientNoAction);

        // Sweep sorgusu: "bu kural için bu tarihe satır üretilmiş mi?" (soft-delete edilmişler dahil).
        modelBuilder.Entity<TeacherAvailabilitySlot>()
            .HasIndex(s => new { s.RecurringAvailabilityRuleId, s.Date });

        // issue #323 (security O1): servis katmanındaki sıfır süre reddi + 4 saat üst sınırının (gün aşımı dahil) DB
        // dayanağı — doğrudan SQL/import/hatalı migration uzun bir katılım penceresi açamasın. Yalnız Npgsql: ifade
        // PostgreSQL time/interval aritmetiği kullanır, SQLite test DB'si (EnsureCreated) bunu çalıştıramaz.
        if (Database.IsNpgsql())
        {
            modelBuilder.Entity<TeacherAvailabilitySlot>()
                .ToTable(t => t.HasCheckConstraint(
                    Services.Bookings.SlotTimeRange.SlotDurationCheckName, Services.Bookings.SlotTimeRange.DurationCheckSql));

            modelBuilder.Entity<RecurringAvailabilityRule>()
                .ToTable(t => t.HasCheckConstraint(
                    Services.Bookings.SlotTimeRange.RuleDurationCheckName, Services.Bookings.SlotTimeRange.DurationCheckSql));
        }

        // issue #1111: öğretmene soru — öğretmen kuyruğu (durum, süre) ve öğrencinin listesi; aylık açık soru sayımı.
        modelBuilder.Entity<AskTeacherQuestion>(e =>
        {
            e.HasOne(q => q.Student).WithMany().HasForeignKey(q => q.StudentId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(q => q.Teacher).WithMany().HasForeignKey(q => q.TeacherId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(q => q.Subject).WithMany().HasForeignKey(q => q.SubjectId).OnDelete(DeleteBehavior.SetNull);
            e.HasIndex(q => new { q.TeacherUserId, q.Status, q.DueAt });
            e.HasIndex(q => new { q.StudentUserId, q.CreatedAt });
            e.HasIndex(q => new { q.StudentUserId, q.SavedToNotebookAt });
            e.HasIndex(q => new { q.Status, q.DueAt });
        });

        // issue #1226: soru başına bir çözüm kaydı.
        modelBuilder.Entity<QuestionSolutionRecording>(e =>
        {
            e.HasOne(r => r.Question).WithMany().HasForeignKey(r => r.QuestionId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(r => r.QuestionId).IsUnique();
        });

        modelBuilder.Entity<QuestionHintSet>(e =>
        {
            e.HasOne(h => h.Question).WithMany().HasForeignKey(h => h.QuestionId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(h => new { h.QuestionId, h.SchemaRevision }).IsUnique();
            e.HasMany(h => h.Steps).WithOne(s => s.HintSet).HasForeignKey(s => s.HintSetId).OnDelete(DeleteBehavior.Cascade);
        });
        modelBuilder.Entity<QuestionHintStep>().HasIndex(s => new { s.HintSetId, s.Step }).IsUnique();
        modelBuilder.Entity<StudentHintReveal>().HasIndex(r => new { r.StudentUserId, r.QuestionId, r.Step }).IsUnique();
        modelBuilder.Entity<PlacementTest>(e =>
        {
            e.HasOne(p => p.Grade).WithMany().HasForeignKey(p => p.GradeId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(p => p.GradeId).IsUnique();
            e.HasMany(p => p.Questions).WithOne(q => q.PlacementTest).HasForeignKey(q => q.PlacementTestId).OnDelete(DeleteBehavior.Cascade);
        });
        modelBuilder.Entity<PlacementTestQuestion>(e =>
        {
            e.HasOne(q => q.Question).WithMany().HasForeignKey(q => q.QuestionId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(q => new { q.PlacementTestId, q.QuestionId }).IsUnique();
        });
        modelBuilder.Entity<PlacementAttempt>(e =>
        {
            e.HasOne(a => a.Student).WithMany().HasForeignKey(a => a.StudentId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(a => new { a.StudentId, a.GradeId }).IsUnique();
        });
        modelBuilder.Entity<WeeklyStudyPlan>(e =>
        {
            e.HasOne(p => p.Student).WithMany().HasForeignKey(p => p.StudentId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(p => new { p.StudentId, p.WeekStart }).IsUnique();
            e.HasMany(p => p.Tasks).WithOne(t => t.Plan).HasForeignKey(t => t.PlanId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Booking>()
            .HasOne(b => b.AvailabilitySlot)
            .WithMany(s => s.Bookings)
            .HasForeignKey(b => b.AvailabilitySlotId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<Booking>()
            .HasOne(b => b.Teacher)
            .WithMany()
            .HasForeignKey(b => b.TeacherId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<Booking>()
            .HasOne(b => b.Student)
            .WithMany()
            .HasForeignKey(b => b.StudentId)
            .OnDelete(DeleteBehavior.Restrict);

        // issue #315: erteleme önerisinin slotu. Slot silinirse (hard delete yolu varsa) öneri düşer.
        modelBuilder.Entity<Booking>()
            .HasOne(b => b.ProposedSlot)
            .WithMany()
            .HasForeignKey(b => b.ProposedSlotId)
            .OnDelete(DeleteBehavior.SetNull);

        // Çakışma kontrolünün DB dayanağı: bir slotta yalnızca tek aktif (Pending=0 / Approved=1 / AwaitingParent=3, issue #439)
        // booking olabilir. Rejected (2), Expired (4), ParentRejected (5), Cancelled (6, issue #315) ve soft-delete edilmiş satırlar
        // index dışıdır.
        // Liste BookingService.ActiveStatuses ile aynı olmalı.
        modelBuilder.Entity<Booking>()
            .HasIndex(b => b.AvailabilitySlotId)
            .IsUnique()
            .HasFilter("\"Status\" IN (0, 1, 3) AND NOT \"IsDeleted\"");

        // issue #439: veli onayı süre aşımı süpürmesi (AwaitingParentBookingExpiryJob) yalnız AwaitingParent satırlarını
        // CreatedAt'e göre tarar; küçük kısmi index.
        modelBuilder.Entity<Booking>()
            .HasIndex(b => b.CreatedAt)
            .HasDatabaseName("IX_Bookings_CreatedAt_AwaitingParent")
            .HasFilter("\"Status\" = 3 AND NOT \"IsDeleted\"");

        modelBuilder.Entity<Booking>()
            .HasIndex(b => new { b.TeacherId, b.Status });

        modelBuilder.Entity<Booking>()
            .HasIndex(b => new { b.StudentId, b.Status });

        // issue #265: "çözülen soru" okumaları — admin dashboard trendleri (DashboardService.GetTrendsAsync, gün kovası) ve
        // öğretmen aktivite uçları (TeacherService.GetStudentActivityAsync, TestInstances join'i). İkisi de aynı yüklemi
        // taşır: NOT IsDeleted AND (SelectedAnswerId IS NOT NULL OR AnswerPayload IS NOT NULL) AND UpdateTime IS NOT NULL
        // AND UpdateTime >= @from [AND < @to]. Kısmi index bu yüklemi birebir filtre olarak içerir (planner implication'ı
        // sağlar; cevapsız/silinmiş satırlar index dışı → küçük index). INCLUDE ile join anahtarı + toplanan kolonlar:
        //  - trends: Index Only Scan (UpdateTime aralığı) → HashAggregate; heap'e gidilmez (visibility map güncelse).
        //  - öğretmen: Index Only Scan (UpdateTime aralığı; WorksheetInstanceId/IsCorrect/TimeTaken index'ten) →
        //    Hash Join TestInstances (WorksheetId = ANY / StudentId = ANY; mevcut IX_TestInstances_WorksheetId/StudentId).
        //    Öğretmenin instance sayısı azsa planner mevcut IX_TestInstanceQuestions_WorksheetInstanceId ile nested loop'u
        //    seçebilir; ikisi de tam tablo taramasından (önceki plan: Seq Scan TestInstanceQuestions) iyidir.
        // Yazma maliyeti: cevap kaydı zaten indexli SelectedAnswerId'yi değiştirdiği için HOT update değildi; bir index daha.
        modelBuilder.Entity<WorksheetInstanceQuestion>()
            .HasIndex(q => q.UpdateTime)
            .HasDatabaseName("IX_TestInstanceQuestions_UpdateTime_Answered")
            .HasFilter("NOT \"IsDeleted\" AND (\"SelectedAnswerId\" IS NOT NULL OR \"AnswerPayload\" IS NOT NULL) AND \"UpdateTime\" IS NOT NULL")
            .IncludeProperties(q => new { q.WorksheetInstanceId, q.IsCorrect, q.TimeTaken });

        // issue #571: satır bazlı geri bildirim (yalnız satır id'si + doğru/yanlış; çözüm yok).
        modelBuilder.Entity<WorksheetInstanceQuestion>()
            .Property(q => q.Feedback)
            .HasColumnType("jsonb");

        // issue #1310: öğrencinin soru başına çizimleri; oturum satırı silinince (öğrenci sıfırlama) birlikte gider.
        modelBuilder.Entity<WorksheetInstanceQuestionDrawing>(e =>
        {
            e.HasKey(d => d.WorksheetInstanceQuestionId);
            e.HasOne(d => d.WorksheetInstanceQuestion).WithOne().HasForeignKey<WorksheetInstanceQuestionDrawing>(d => d.WorksheetInstanceQuestionId)
                .OnDelete(DeleteBehavior.Cascade);
            e.Property(d => d.Ink).HasColumnType("jsonb");
            e.Property(d => d.ScratchStrokes).HasColumnType("jsonb");
            e.Property(d => d.ScratchText).HasMaxLength(2000);
        });

        // Issue #1378: offline sync claims — one row per (session, client sync id).
        modelBuilder.Entity<OfflineSync>(e =>
        {
            e.HasIndex(x => new { x.WorksheetInstanceId, x.SyncId }).IsUnique();
            e.Property(x => x.Response).HasColumnType("jsonb");
            e.HasOne<WorksheetInstance>().WithMany().HasForeignKey(x => x.WorksheetInstanceId).OnDelete(DeleteBehavior.Cascade);
        });

        // issue #367 (security review): tekrar çözüm yok — öğrenci başına worksheet başına tek canlı instance. Tamamlanmış
        // teste start-test yeni instance açıp BadgeService'ten (TestInstanceId, QuestionId) anahtarıyla puanı ikinci kez
        // toplatabiliyordu. Eşzamanlı iki start-test de bu index'e düşer; TestSessionService kazananın instance'ını okur.
        // Soft-delete (öğrenci sıfırlama, StudentResetJob) satırı index dışına alır.
        modelBuilder.Entity<WorksheetInstance>()
            .HasIndex(ti => new { ti.StudentId, ti.WorksheetId })
            .IsUnique()
            .HasFilter("NOT \"IsDeleted\"");

        // issue #396: süresi dolmuş açık oturum süpürücüsü (ExpiredTestInstanceSweepJob) yalnız canlı Started satırları
        // tarar; tamamlanmış/silinmiş/süre sınırı olmayan satırlar index dışında kalır.
        modelBuilder.Entity<WorksheetInstance>()
            .HasIndex(ti => ti.StartTime)
            .HasDatabaseName("IX_TestInstances_StartTime_Started")
            .HasFilter("\"Status\" = 0 AND NOT \"IsDeleted\" AND \"MaxDurationSeconds\" > 0");

        // Pratik oturumu (issue #62)
        modelBuilder.Entity<PracticeSession>()
            .HasOne(ps => ps.Student)
            .WithMany()
            .HasForeignKey(ps => ps.StudentId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<PracticeSession>()
            .HasOne(ps => ps.Grade)
            .WithMany()
            .HasForeignKey(ps => ps.GradeId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<PracticeSession>()
            .HasIndex(ps => new { ps.StudentId, ps.Status });

        // Issue #497: konu performansı öğrencinin belli bir tarihten sonra biten oturumlarını okur.
        modelBuilder.Entity<PracticeSession>()
            .HasIndex(ps => new { ps.StudentId, ps.EndTime });
        modelBuilder.Entity<WorksheetInstance>()
            .HasIndex(ti => new { ti.StudentId, ti.EndTime });

        // Issue #690: hak sahibine göre listeleme ve toplu işlem.
        modelBuilder.Entity<Question>().HasIndex(q => q.RightsHolder);

        // Issue #532: öğrenci + soru başına tek kayıt.
        modelBuilder.Entity<SavedQuestion>()
            .HasIndex(q => new { q.StudentId, q.QuestionId })
            .IsUnique();

        modelBuilder.Entity<SavedQuestion>()
            .HasOne(q => q.Student)
            .WithMany()
            .HasForeignKey(q => q.StudentId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<SavedQuestion>()
            .HasOne(q => q.Question)
            .WithMany()
            .HasForeignKey(q => q.QuestionId)
            .OnDelete(DeleteBehavior.Cascade);

        // Issue #700: koç paneli. Öğretmen okuması (öğretmen + öğrenci) ve öğrenci / veli okuması (öğrenci + hafta) ayrı index.
        modelBuilder.Entity<CoachWeeklyGoal>(e =>
        {
            e.Property(g => g.Title).HasMaxLength(CoachWeeklyGoal.MaxStoredTitleLength);
            e.HasIndex(g => new { g.TeacherUserId, g.StudentId, g.WeekStart });
            e.HasIndex(g => new { g.StudentId, g.WeekStart });
            e.HasOne(g => g.Student).WithMany().HasForeignKey(g => g.StudentId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<CoachNote>(e =>
        {
            e.Property(n => n.Body).HasMaxLength(CoachNote.MaxStoredBodyLength);
            e.HasIndex(n => new { n.TeacherUserId, n.StudentId, n.CreatedAt });
            e.HasIndex(n => n.StudentId);
            e.HasOne(n => n.Student).WithMany().HasForeignKey(n => n.StudentId).OnDelete(DeleteBehavior.Cascade);
        });

        // Issue #699: bilgi kartları. Tekil index'ler NOT IsDeleted: kaldırılan atama yeniden yapılabilir.
        modelBuilder.Entity<FlashcardDeck>(e =>
        {
            e.Property(d => d.Title).HasMaxLength(150);
            e.HasIndex(d => new { d.OwnerKind, d.OwnerUserId });
            e.HasOne(d => d.Grade).WithMany().HasForeignKey(d => d.GradeId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(d => d.Subject).WithMany().HasForeignKey(d => d.SubjectId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(d => d.Topic).WithMany().HasForeignKey(d => d.TopicId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<Flashcard>(e =>
        {
            e.Property(c => c.Front).HasMaxLength(Flashcard.MaxTextLength * 2);
            e.Property(c => c.Back).HasMaxLength(Flashcard.MaxTextLength * 2);
            e.HasIndex(c => new { c.DeckId, c.Order });
            e.HasOne(c => c.Deck).WithMany(d => d.Cards).HasForeignKey(c => c.DeckId).OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<FlashcardDeckAssignment>(e =>
        {
            e.HasIndex(a => new { a.DeckId, a.StudentId }).IsUnique().HasFilter("\"StudentId\" IS NOT NULL AND NOT \"IsDeleted\"");
            e.HasIndex(a => new { a.DeckId, a.GradeId, a.SchoolId }).IsUnique().HasFilter("\"StudentId\" IS NULL AND NOT \"IsDeleted\"");
            e.HasIndex(a => a.StudentId);
            e.HasIndex(a => new { a.GradeId, a.SchoolId });
            e.HasOne(a => a.Deck).WithMany().HasForeignKey(a => a.DeckId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(a => a.Student).WithMany().HasForeignKey(a => a.StudentId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(a => a.Grade).WithMany().HasForeignKey(a => a.GradeId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(a => a.School).WithMany().HasForeignKey(a => a.SchoolId).OnDelete(DeleteBehavior.Restrict);
        });

        modelBuilder.Entity<FlashcardReview>(e =>
        {
            e.HasIndex(r => new { r.StudentId, r.FlashcardId }).IsUnique();
            e.HasIndex(r => new { r.StudentId, r.DueDay });
            e.HasOne(r => r.Student).WithMany().HasForeignKey(r => r.StudentId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(r => r.Flashcard).WithMany().HasForeignKey(r => r.FlashcardId).OnDelete(DeleteBehavior.Cascade);
        });

        // Issue #698: öğrenci + soru başına tek etiket.
        modelBuilder.Entity<StudentMistakeReason>()
            .HasIndex(r => new { r.StudentId, r.QuestionId })
            .IsUnique();

        modelBuilder.Entity<StudentMistakeReason>()
            .HasOne(r => r.Student)
            .WithMany()
            .HasForeignKey(r => r.StudentId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<StudentMistakeReason>()
            .HasOne(r => r.Question)
            .WithMany()
            .HasForeignKey(r => r.QuestionId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<PracticeSessionQuestion>()
            .HasOne(pq => pq.PracticeSession)
            .WithMany(ps => ps.Questions)
            .HasForeignKey(pq => pq.PracticeSessionId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<PracticeSessionQuestion>()
            .HasOne(pq => pq.Question)
            .WithMany()
            .HasForeignKey(pq => pq.QuestionId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<PracticeSessionQuestion>()
            .HasOne(pq => pq.SelectedAnswer)
            .WithMany()
            .HasForeignKey(pq => pq.SelectedAnswerId)
            .OnDelete(DeleteBehavior.SetNull);

        // Aynı oturumda aynı soru bir kez gösterilir (no-repeat garantisi DB seviyesinde).
        modelBuilder.Entity<PracticeSessionQuestion>()
            .HasIndex(pq => new { pq.PracticeSessionId, pq.QuestionId })
            .IsUnique();

        // "Günün soruları" (issue #99). (StudentId, Day) unique: eşzamanlı ilk istekler ikinci seti üretemez — kaybeden
        // taraf unique ihlalini yakalayıp kazananın setini yeniden okur (DailyQuestionSetService). Soft-delete edilmiş satır
        // hariç (diğer tekil index'lerle aynı desen), aksi halde silinen günün yerine set üretilemezdi.
        modelBuilder.Entity<DailyQuestionSet>(e =>
        {
            e.HasOne(d => d.Student)
                .WithMany()
                .HasForeignKey(d => d.StudentId)
                .OnDelete(DeleteBehavior.Cascade);

            e.HasOne(d => d.Grade)
                .WithMany()
                .HasForeignKey(d => d.GradeId)
                .OnDelete(DeleteBehavior.Restrict);

            // Oturum referansı, oturum soft-delete edilse de korunmalı (bkz. TeacherAvailabilitySlot.RecurringAvailabilityRuleId):
            // SetNull/Cascade, tracked set'in FK'sını Remove() anında null'lardı. Oturum bağımsız fiziksel silinmez; öğrenci
            // fiziksel silinirse set ve oturum kendi Student cascade'leriyle birlikte gider (NO ACTION statement sonunda denetlenir).
            e.HasOne(d => d.PracticeSession)
                .WithMany()
                .HasForeignKey(d => d.PracticeSessionId)
                .OnDelete(DeleteBehavior.ClientNoAction);

            e.Property(d => d.ScopeJson).HasMaxLength(2000);

            e.HasIndex(d => new { d.StudentId, d.Day })
                .IsUnique()
                .HasFilter("NOT \"IsDeleted\"");

            // Bir pratik oturumu en fazla bir günlük sete bağlıdır; NextQuestion/SubmitAnswer oturumdan seti bununla bulur.
            e.HasIndex(d => d.PracticeSessionId)
                .IsUnique()
                .HasFilter("\"PracticeSessionId\" IS NOT NULL");
        });

        modelBuilder.Entity<DailyQuestionSetItem>(e =>
        {
            e.HasOne(i => i.DailyQuestionSet)
                .WithMany(d => d.Items)
                .HasForeignKey(i => i.DailyQuestionSetId)
                .OnDelete(DeleteBehavior.Cascade);

            e.HasOne(i => i.Question)
                .WithMany()
                .HasForeignKey(i => i.QuestionId)
                .OnDelete(DeleteBehavior.Cascade);

            // Set içinde soru tekrarı yok + sıra tekil (DB seviyesinde garanti).
            e.HasIndex(i => new { i.DailyQuestionSetId, i.QuestionId }).IsUnique();
            e.HasIndex(i => new { i.DailyQuestionSetId, i.Order }).IsUnique();
        });

        // İşaretleme ekranı kaynakları (Model / Claude / Manuel). Sayfa kimliği görsel hash'i; kaynak başına tek satır.
        // Enum string saklanır: ham SQL'de okunur kalsın, üye sırası değişse de anlam kaymasın.
        modelBuilder.Entity<LabelingPage>(e =>
        {
            e.HasIndex(p => p.ImageSha256).IsUnique();
        });

        modelBuilder.Entity<LabelingResult>(e =>
        {
            e.Property(r => r.Source).HasConversion<string>().HasMaxLength(16);
            e.Property(r => r.BaseSource).HasConversion<string>().HasMaxLength(16);
            e.Property(r => r.BoxesJson).HasColumnType("jsonb");
            e.Property(r => r.EstimatedCostUsd).HasPrecision(12, 6);
            e.HasOne(r => r.Page).WithMany(p => p.Results).HasForeignKey(r => r.PageId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(r => new { r.PageId, r.Source, r.ModelName }).IsUnique();
        });

        modelBuilder.Entity<LabelingPromptVersion>(e =>
        {
            e.HasIndex(p => p.Version).IsUnique();
        });

        // Issue #579: tip başına sürüm numarası; etkin sürüm = tipin en yükseği.
        modelBuilder.Entity<LabelingActivityPromptVersion>(e =>
        {
            e.HasIndex(p => new { p.InteractionType, p.Version }).IsUnique();
        });

        modelBuilder.Entity<LabelingActivityResult>(e =>
        {
            e.Property(r => r.PlanJson).HasColumnType("jsonb");
            e.Property(r => r.EstimatedCostUsd).HasPrecision(12, 6);
            e.HasIndex(r => new { r.CropSha256, r.InteractionType, r.ModelName }).IsUnique();
        });

        // Issue #577: kitap kaydı. Aynı içeriğin asıl kaydı (tek seviye, servis doğrular); asıl kayıt silinemez (Restrict).
        modelBuilder.Entity<Book>(e =>
        {
            e.HasOne(b => b.CanonicalBook).WithMany().HasForeignKey(b => b.CanonicalBookId).OnDelete(DeleteBehavior.Restrict);
        });

        // Aralık kümeleri kitapla birlikte yaşar; kitap soft-delete olduğu için Cascade yalnız sert silmede çalışır.
        modelBuilder.Entity<BookPageOffset>(e =>
        {
            e.HasOne<Book>().WithMany().HasForeignKey(o => o.BookId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(o => new { o.BookId, o.FileFrom });
        });
        modelBuilder.Entity<BookAnswerKeyRange>(e =>
        {
            e.HasOne<Book>().WithMany().HasForeignKey(r => r.BookId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(r => new { r.BookId, r.FileFrom });
        });
        modelBuilder.Entity<BookTocEntry>(e =>
        {
            e.HasOne<Book>().WithMany().HasForeignKey(t => t.BookId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<Grade>().WithMany().HasForeignKey(t => t.GradeId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Subject>().WithMany().HasForeignKey(t => t.SubjectId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Topic>().WithMany().HasForeignKey(t => t.TopicId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<SubTopic>().WithMany().HasForeignKey(t => t.SubTopicId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(t => new { t.BookId, t.FileFrom });
        });

        // Issue #1259: kitabın erişim listesi; okul ya da öğretmen, ikisinden tam biri.
        modelBuilder.Entity<BookAudienceMember>(e =>
        {
            e.HasOne<Book>().WithMany().HasForeignKey(m => m.BookId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<School>().WithMany().HasForeignKey(m => m.SchoolId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(m => new { m.BookId, m.SchoolId }).IsUnique().HasFilter("\"SchoolId\" IS NOT NULL");
            e.HasIndex(m => new { m.BookId, m.TeacherUserId }).IsUnique().HasFilter("\"TeacherUserId\" IS NOT NULL");
            e.ToTable(t => t.HasCheckConstraint("CK_BookAudienceMembers_OneTarget",
                "(\"SchoolId\" IS NULL) <> (\"TeacherUserId\" IS NULL)"));
        });

        // Issue #1018: aktarım işi kitap silinince kalır (Restrict); testler işle birlikte yaşar.
        modelBuilder.Entity<BookImportJob>(e =>
        {
            e.HasOne(j => j.Book).WithMany().HasForeignKey(j => j.BookId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Grade>().WithMany().HasForeignKey(j => j.GradeId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<Subject>().WithMany().HasForeignKey(j => j.SubjectId).OnDelete(DeleteBehavior.Restrict);
            // Issue #1052: mevcut işler kitap aktarımıdır.
            e.Property(j => j.Kind).HasDefaultValue(BookImportJobKind.Book);
            // Issue #1144: mevcut işler PDF'ten; sentinel 0 → EF her eklemede değeri yazar.
            e.Property(j => j.Source).HasDefaultValue(BookImportSource.Pdf).HasSentinel((BookImportSource)0);
            e.HasIndex(j => new { j.CreateUserId, j.CreateTime });
            // #1440: existing imports get no tags. Npgsql only: SQLite test DB (EnsureCreated) stores the list as JSON text.
            if (Database.IsNpgsql())
                e.Property(j => j.Tags).HasDefaultValueSql("'{}'::text[]");
            // Issue #1032: tek demo kaynağı; demo işi kaynağına bağlıdır.
            e.HasIndex(j => j.IsDemoSource).IsUnique().HasFilter("\"IsDemoSource\" AND NOT \"IsDeleted\"");
            e.HasOne<BookImportJob>().WithMany().HasForeignKey(j => j.DemoSourceJobId).OnDelete(DeleteBehavior.Restrict);
        });
        // Issue #1122: parçalı yükleme oturumu; süpürücü eski oturumları CreatedAt ile bulur.
        modelBuilder.Entity<BookImportUpload>(e =>
        {
            e.HasOne<Grade>().WithMany().HasForeignKey(u => u.GradeId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<Subject>().WithMany().HasForeignKey(u => u.SubjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(u => u.CreatedAt);
            e.Property(u => u.Source).HasDefaultValue(BookImportSource.Pdf).HasSentinel((BookImportSource)0);
        });
        modelBuilder.Entity<BookImportJobTest>(e =>
        {
            e.HasOne(t => t.Job).WithMany(j => j.Tests).HasForeignKey(t => t.JobId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(t => t.BookTest).WithMany().HasForeignKey(t => t.BookTestId).OnDelete(DeleteBehavior.SetNull);
            e.HasIndex(t => new { t.JobId, t.Order }).IsUnique();
        });
        modelBuilder.Entity<BookImportPage>(e =>
        {
            e.HasOne(p => p.Job).WithMany(j => j.Pages).HasForeignKey(p => p.JobId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(p => new { p.JobId, p.FilePage }).IsUnique();
        });
        modelBuilder.Entity<BookImportCost>(e =>
        {
            e.HasOne(c => c.Job).WithMany(j => j.Costs).HasForeignKey(c => c.JobId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(c => c.JobId);
        });
        modelBuilder.Entity<BookImportJobEvent>(e =>
        {
            e.HasOne(ev => ev.Job).WithMany().HasForeignKey(ev => ev.JobId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(ev => new { ev.JobId, ev.Id });
        });

        // Issue #1019: plan / hak katmanı. Free planı ve sınırı seed'lidir; değerler veritabanından değiştirilebilir.
        modelBuilder.Entity<SubscriptionPlan>(e =>
        {
            e.HasIndex(p => p.Key).IsUnique();
            e.Property(p => p.Id).HasIdentityOptions(startValue: 1000);
            e.Property(p => p.Audience).HasConversion<string>().HasMaxLength(16); // issue #1027
            e.Property(p => p.MonthlyPrice).HasPrecision(10, 2);
            e.Property(p => p.PendingMonthlyPrice).HasPrecision(10, 2); // #1116
        });
        modelBuilder.Entity<SubscriptionPlanFeatureLimit>(e =>
        {
            e.HasOne(l => l.Plan).WithMany(p => p.FeatureLimits).HasForeignKey(l => l.PlanId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(l => new { l.PlanId, l.FeatureKey }).IsUnique();
            e.Property(l => l.Id).HasIdentityOptions(startValue: 1000);
        });
        modelBuilder.Entity<UserSubscriptionPlan>(e =>
        {
            e.HasOne(a => a.Plan).WithMany().HasForeignKey(a => a.PlanId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(a => new { a.UserId, a.ValidFromUtc });
            e.Property(a => a.Duration).HasConversion<string>().HasMaxLength(16); // issue #1108
            e.Property(a => a.PricePaid).HasPrecision(10, 2);
            e.Property(a => a.RefundAmount).HasPrecision(10, 2); // #1116
        });
        // Issue #1108: öğrenci planı fiyatı (band × sınıf × kapsam × süre); seçenek başına tek satır.
        modelBuilder.Entity<SubscriptionPlanPrice>(e =>
        {
            e.HasOne(p => p.Plan).WithMany(p => p.Prices).HasForeignKey(p => p.PlanId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(p => new { p.PlanId, p.Band, p.GradeLevel, p.Scope, p.Duration }).IsUnique().AreNullsDistinct(false);
            e.Property(p => p.Id).HasIdentityOptions(startValue: 1000);
            e.Property(p => p.Band).HasConversion<string>().HasMaxLength(16);
            e.Property(p => p.Scope).HasConversion<string>().HasMaxLength(16);
            e.Property(p => p.Duration).HasConversion<string>().HasMaxLength(16);
            e.Property(p => p.Price).HasPrecision(10, 2);
            e.Property(p => p.PendingPrice).HasPrecision(10, 2); // #1116
        });
        // Issue #1030: atama değişikliği kaydı; kullanıcının geçmişi en yeni önce okunur.
        modelBuilder.Entity<SubscriptionPlanAssignmentAudit>(e =>
        {
            e.HasIndex(a => new { a.UserId, a.OccurredAtUtc });
            e.Property(a => a.Action).HasConversion<string>().HasMaxLength(16);
        });
        // Issue #1086: plan düzenleme kaydı; planın geçmişi en yeni önce okunur.
        modelBuilder.Entity<SubscriptionPlanChangeAudit>(e => e.HasIndex(a => new { a.PlanId, a.OccurredAtUtc }));
        modelBuilder.Entity<EntitlementUsage>(e =>
        {
            e.HasIndex(u => new { u.FeatureKey, u.ReferenceKey }).IsUnique();
            e.HasIndex(u => new { u.UserId, u.FeatureKey, u.UsedAtUtc });
        });
        // Issue #1092: okul başına tek lisans; planlar silinemez (Restrict).
        // Issue #1115: öğretmen başına tek açık sponsorluk (kapananlar denetim izi olarak kalır).
        modelBuilder.Entity<TeacherSponsorship>(e =>
        {
            e.HasIndex(x => x.TeacherUserId).IsUnique().HasFilter("\"EndedAtUtc\" IS NULL");
        });

        modelBuilder.Entity<SchoolLicense>(e =>
        {
            e.HasOne(l => l.School).WithMany().HasForeignKey(l => l.SchoolId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(l => l.TeacherPlan).WithMany().HasForeignKey(l => l.TeacherPlanId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(l => l.StudentPlan).WithMany().HasForeignKey(l => l.StudentPlanId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(l => l.SchoolId).IsUnique();
        });
        modelBuilder.Entity<SchoolLicenseAudit>(e =>
        {
            e.HasIndex(a => new { a.SchoolId, a.OccurredAtUtc });
            e.Property(a => a.Action).HasConversion<string>().HasMaxLength(16);
        });
        SubscriptionPlanSeed.Apply(modelBuilder);

        // issue #1279: şubeler + geçmişli üyelik. Ad okul + sınıf içinde tekil (silinmişler hariç); öğrenci başına tek aktif
        // üyelik (EndedAt IS NULL kısmi tekil indeks — eşzamanlı iki atamada ikincisi DbUpdateException → 409).
        modelBuilder.Entity<SchoolSection>(e =>
        {
            e.HasOne(x => x.School).WithMany().HasForeignKey(x => x.SchoolId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Grade).WithMany().HasForeignKey(x => x.GradeId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => new { x.SchoolId, x.GradeId, x.NormalizedName }).IsUnique().HasFilter("NOT \"IsDeleted\"");
        });
        modelBuilder.Entity<SchoolSectionMembership>(e =>
        {
            e.HasOne(m => m.Section).WithMany(s => s.Memberships).HasForeignKey(m => m.SectionId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(m => m.Student).WithMany().HasForeignKey(m => m.StudentId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(m => m.StudentId).IsUnique().HasFilter("\"EndedAt\" IS NULL");
            e.HasIndex(m => new { m.SectionId, m.EndedAt });
            e.Property(m => m.EndReason).HasConversion<string>().HasMaxLength(16);
            // Silinmiş şube / öğrenci üyelikleri okumalarda görünmez (bağlı entity'lerin global filtresiyle uyumlu).
            e.HasQueryFilter(m => !m.Section.IsDeleted && !m.Student.IsDeleted);
        });
        // issue #1281: okul duyuruları — gönderenin "Gönderilenler" listesi (SenderUserId, CreatedAt) ve günlük gönderim sınırı.
        modelBuilder.Entity<SchoolAnnouncement>(e =>
        {
            e.HasOne(a => a.School).WithMany().HasForeignKey(a => a.SchoolId).OnDelete(DeleteBehavior.Cascade);
            e.Property(a => a.Target).HasConversion<string>().HasMaxLength(16);
            e.HasIndex(a => new { a.SenderUserId, a.CreatedAt });
            e.HasIndex(a => a.SchoolId);
        });
        // issue #1282: düz ödev — öğretmenin listesi (TeacherUserId, CreatedAt), öğrenci görünümü (okul + sınıf, şube); hedef
        // öğrencileri ve öğrenci başına durum. Silinmiş öğrencinin satırları okumalarda görünmez.
        modelBuilder.Entity<SchoolHomework>(e =>
        {
            e.HasOne(h => h.School).WithMany().HasForeignKey(h => h.SchoolId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(h => h.Subject).WithMany().HasForeignKey(h => h.SubjectId).OnDelete(DeleteBehavior.Restrict);
            e.Property(h => h.Target).HasConversion<string>().HasMaxLength(16);
            e.HasIndex(h => new { h.TeacherUserId, h.CreatedAt });
            e.HasIndex(h => new { h.SchoolId, h.TargetGradeId, h.DueDate });
            e.HasIndex(h => h.TargetSectionId);
        });
        modelBuilder.Entity<SchoolHomeworkStudent>(e =>
        {
            e.HasKey(x => new { x.HomeworkId, x.StudentId });
            e.HasOne(x => x.Homework).WithMany(h => h.Students).HasForeignKey(x => x.HomeworkId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Student).WithMany().HasForeignKey(x => x.StudentId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => x.StudentId);
            e.HasQueryFilter(x => !x.Student.IsDeleted);
        });
        modelBuilder.Entity<SchoolHomeworkProgress>(e =>
        {
            e.HasOne(x => x.Homework).WithMany().HasForeignKey(x => x.HomeworkId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Student).WithMany().HasForeignKey(x => x.StudentId).OnDelete(DeleteBehavior.Cascade);
            e.Property(x => x.TeacherStatus).HasConversion<string>().HasMaxLength(16);
            e.HasIndex(x => new { x.HomeworkId, x.StudentId }).IsUnique();
            e.HasIndex(x => x.StudentId);
            e.HasQueryFilter(x => !x.Student.IsDeleted);
        });

        // Soru başına tek kaynak; kırpma hash'i tekrar kontrolü için indeksli (tekil değil: Force ile ikinci kayıt mümkün).
        modelBuilder.Entity<QuestionSource>(e =>
        {
            e.HasOne(s => s.Question).WithOne().HasForeignKey<QuestionSource>(s => s.QuestionId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(s => s.Book).WithMany().HasForeignKey(s => s.BookId).OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(s => s.QuestionId).IsUnique();
            e.HasIndex(s => s.CropSha256);
            e.HasIndex(s => s.BookId);
            e.Property(s => s.CropSha256).IsFixedLength();
        });

        // Issue #583: oturum satırı başına tek değerlendirme; satır (sert) silinirse değerlendirme de gider. Enum'lar string
        // (ham SQL'de okunur, üye sırası değişse de geçmiş anlamı kaymaz). Kuyruk "bekleyen" sorgusu satır id'siyle EXISTS yapar.
        modelBuilder.Entity<OpenTextReview>(e =>
        {
            e.HasOne(r => r.WorksheetInstanceQuestion).WithMany()
                .HasForeignKey(r => r.WorksheetInstanceQuestionId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(r => r.WorksheetInstanceQuestionId).IsUnique();
            e.Property(r => r.Evaluation).HasConversion<string>().HasMaxLength(16);
            e.Property(r => r.Source).HasConversion<string>().HasMaxLength(16);
            e.Property(r => r.AnswerSha256).IsFixedLength();
        });

        // Issue #583: kuyruk sorgusu — açık uçlu sorular (kısmi index, yalnız openText satırları) ve öğretmenin kendi atamaları
        // (takip kuralı: CreateUserId + WorksheetId).
        modelBuilder.Entity<Question>()
            .HasIndex(q => q.InteractionType, "IX_Questions_InteractionType_OpenText")
            .HasFilter("\"InteractionType\" = 'openText'");
        modelBuilder.Entity<WorksheetAssignment>()
            .HasIndex(a => new { a.CreateUserId, a.WorksheetId }, "IX_WorksheetAssignments_CreateUserId_WorksheetId");

        // Login event'leri (issue #84). Index'ler ileride admin dashboard'un (issue #6)
        // "kullanıcı bazlı son login" ve "tarih aralığı / rol bazlı sayım" sorguları için.
        modelBuilder.Entity<LoginEvent>()
            .HasIndex(le => new { le.KeycloakUserId, le.OccurredAtUtc });

        modelBuilder.Entity<LoginEvent>()
            .HasIndex(le => new { le.OccurredAtUtc, le.Role, le.Success });

        // Admin kişisel veri erişim kaydı (issue #246). Enum string saklanır: kayıt ham SQL ile okunduğunda
        // da anlaşılır kalsın ve üye sırası değişse bile geçmiş satırların anlamı kaymasın.
        // Index'ler: "bu admin ne zaman neye baktı" ve "şu aralıkta kim erişti" denetim sorguları için.
        modelBuilder.Entity<AdminDataAccessLog>(e =>
        {
            e.Property(a => a.Resource).HasConversion<string>().HasMaxLength(32);
            // issue #262: mevcut satırlar veri döndürmüş erişimlerdir → DB varsayılanı Served. Sentinel da Served:
            // değer Served ise EF kolonu göndermez ve DB varsayılanı (yine Served) yazılır; RateLimited her zaman gönderilir.
            e.Property(a => a.Outcome).HasConversion<string>().HasMaxLength(16)
                .HasDefaultValue(AdminDataAccessOutcome.Served)
                .HasSentinel(AdminDataAccessOutcome.Served);
            // issue #187: yalnızca öğretmen başvurusu listesinde dolu (nullable; eski satırlar null kalır).
            e.Property(a => a.StatusFilter).HasConversion<string>().HasMaxLength(16);
            e.HasIndex(a => new { a.ActorKeycloakId, a.OccurredAtUtc });
            e.HasIndex(a => a.OccurredAtUtc); // saklama süresi temizliği (issue #262) de bu index'i kullanır
        });

        // Issue #1110: sınıf atlaması; öğrenci + yıl başına tek satır (job idempotent).
        modelBuilder.Entity<StudentGradePromotion>(e =>
        {
            e.HasIndex(p => new { p.StudentId, p.Year }).IsUnique();
            e.HasOne<Student>().WithMany().HasForeignKey(p => p.StudentId).OnDelete(DeleteBehavior.Cascade);
        });

        // Admin hesap aksiyonu kaydı (issue #156, şifre sıfırlama). #246 ile aynı: enum'lar string; yalnızca Outcome güncellenir.
        // Index'ler: "bu admin ne yaptı", "bu kullanıcıya ne yapıldı" ve zaman aralığı denetim sorguları.
        modelBuilder.Entity<AdminUserActionLog>(e =>
        {
            e.Property(a => a.Action).HasConversion<string>().HasMaxLength(32);
            e.Property(a => a.TargetType).HasConversion<string>().HasMaxLength(16);
            e.Property(a => a.Outcome).HasConversion<string>().HasMaxLength(32);
            e.HasIndex(a => new { a.ActorKeycloakId, a.OccurredAtUtc });
            e.HasIndex(a => new { a.TargetType, a.TargetId, a.OccurredAtUtc });
            e.HasIndex(a => a.OccurredAtUtc);
        });

        // ProgramStep, ProgramStepOption, and ProgramStepAction relationships
        modelBuilder.Entity<ProgramStep>()
            .HasMany(ps => ps.Options)
            .WithOne(pso => pso.ProgramStep)
            .HasForeignKey(pso => pso.ProgramStepId)
            .OnDelete(DeleteBehavior.Cascade); // If a ProgramStep is deleted, its options are also deleted

        modelBuilder.Entity<ProgramStep>()
            .HasMany(ps => ps.Actions)
            .WithOne(psa => psa.ProgramStep)
            .HasForeignKey(psa => psa.ProgramStepId)
            .OnDelete(DeleteBehavior.Cascade); // If a ProgramStep is deleted, its actions are also deleted

        // UserProgram and UserProgramSchedule relationships
        modelBuilder.Entity<UserProgram>()
            .HasMany(up => up.Schedules)
            .WithOne(ups => ups.UserProgram)
            .HasForeignKey(ups => ups.UserProgramId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<LearningOutcome>()
            .HasOne(lo => lo.SubTopic)
            .WithMany() // SubTopic içinde LearningOutcomes kolleksiyonu yoksa WithMany() kullanabiliriz
            .HasForeignKey(lo => lo.SubTopicId);

        // Issue #692: içe aktarım (müfredat, kod) ile eşleşir; tekrar çalıştırmak kopya üretmez.
        modelBuilder.Entity<LearningOutcome>()
            .HasIndex(lo => new { lo.CurriculumVersion, lo.Code })
            .IsUnique()
            .HasFilter("NOT \"IsDeleted\"");

        modelBuilder.Entity<LearningOutcome>()
            .HasIndex(lo => new { lo.GradeId, lo.SubjectId });

        // Soru aktarımı hash ile eşleşir. Benzersiz değildir: aynı görselli soru hedefte zaten birden çok kez bulunabilir.
        modelBuilder.Entity<Question>().HasIndex(q => q.ContentHash);
        modelBuilder.Entity<Question>().HasIndex(q => q.ContentFingerprint);

        // Katalog aktarımı kodla eşleşir: aynı kod iki etkin kayıtta olamaz.
        modelBuilder.Entity<Grade>().HasIndex(g => g.Code).IsUnique().HasFilter("NOT \"IsDeleted\"");
        modelBuilder.Entity<Subject>().HasIndex(s => s.Code).IsUnique().HasFilter("NOT \"IsDeleted\"");
        modelBuilder.Entity<Topic>().HasIndex(t => t.Code).IsUnique().HasFilter("NOT \"IsDeleted\"");
        modelBuilder.Entity<SubTopic>().HasIndex(s => s.Code).IsUnique().HasFilter("NOT \"IsDeleted\"");

        modelBuilder.Entity<LearningOutcome>()
            .HasOne(lo => lo.Subject)
            .WithMany()
            .HasForeignKey(lo => lo.SubjectId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<QuestionLearningOutcome>()
            .HasIndex(qlo => new { qlo.QuestionId, qlo.LearningOutcomeId })
            .IsUnique()
            .HasFilter("NOT \"IsDeleted\"");

        // Issue #703: beceri listesi seed'den gelir; yeni kayıt seed kimlikleriyle çakışmasın.
        modelBuilder.Entity<Skill>().HasIndex(s => s.Code).IsUnique();
        modelBuilder.Entity<Skill>().Property(s => s.Id).HasIdentityOptions(startValue: 1000);
        modelBuilder.Entity<QuestionSkill>()
            .HasIndex(qs => new { qs.QuestionId, qs.SkillId })
            .IsUnique()
            .HasFilter("NOT \"IsDeleted\"");
        modelBuilder.Entity<QuestionSkill>().HasOne(qs => qs.Skill).WithMany().HasForeignKey(qs => qs.SkillId).OnDelete(DeleteBehavior.Restrict);
        SkillSeed.Apply(modelBuilder);

        modelBuilder.Entity<LearningOutcomeDetail>()
            .HasOne(lod => lod.LearningOutcome)
            .WithMany(lo => lo.Details)
            .HasForeignKey(lod => lod.LearningOutcomeId);

        // Call Seeders
        // TopicSeed.SeedGradesSubjects(modelBuilder); // Assuming TopicSeed is already using HasData
        // ProgramStepSeed.SeedData(modelBuilder); // New seeder for ProgramSteps
        // CatalogSeed.Initialize(); // Assuming CatalogSeed is already using HasData


        foreach (var entityType in modelBuilder.Model.GetEntityTypes())
        {
            // Eğer entity BaseEntity sınıfından türemişse
            if (typeof(BaseEntity).IsAssignableFrom(entityType.ClrType))
            {
                // Doğru tür dönüşümüyle HasQueryFilter ekle
                var method = typeof(AppDbContext).GetMethod(nameof(SetGlobalQueryFilter),
                    System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)
                    ?.MakeGenericMethod(entityType.ClrType);

                method?.Invoke(null, new object[] { modelBuilder });
            }
        }

    }

    private static LambdaExpression ConvertFilter<T>(Expression<Func<T, bool>> filter)
    {
        return filter;
    }

    private static void SetGlobalQueryFilter<T>(ModelBuilder modelBuilder) where T : BaseEntity
    {
        // issue #376: slotun soft-delete filtresi ADLI — randevu okumaları yalnız bu filtreyi kapatabilsin
        // (AvailabilitySlotQueryFilter.WithSoftDeletedSlots); booking/öğretmen/öğrenci filtreleri yerinde kalır.
        // UYARI: TeacherAvailabilitySlot'a ADSIZ bir HasQueryFilter EKLEMEYİN — EF Core 10 aynı entity'de adlı ve adsız
        // filtreyi birlikte kabul etmez (model doğrulaması hata verir). Ek bir koşul gerekirse ayrı bir ADLI filtre olarak
        // ekleyin ve WithSoftDeletedSlots'un hangi anahtarları kapattığını gözden geçirin.
        if (typeof(T) == typeof(TeacherAvailabilitySlot))
        {
            modelBuilder.Entity<T>().HasQueryFilter(AvailabilitySlotQueryFilter.SoftDeleteKey, e => !e.IsDeleted);
            return;
        }

        // issue #684: madde bağının filtresi de ADLI — oturum okumaları kaldırılan maddeyi görsün (WithRemovedWorksheetItems).
        if (typeof(T) == typeof(WorksheetQuestion))
        {
            modelBuilder.Entity<T>().HasQueryFilter(WorksheetQuestionQueryFilter.SoftDeleteKey, e => !e.IsDeleted);
            return;
        }

        // Issue #1022: aktarım taslakları ayrı adlı filtreyle gizlenir (DraftQueryFilter.WithDrafts yalnız onu kapatır).
        if (typeof(T) == typeof(Question))
        {
            modelBuilder.Entity<Question>().HasQueryFilter(DraftQueryFilter.SoftDeleteKey, e => !e.IsDeleted);
            modelBuilder.Entity<Question>().HasQueryFilter(DraftQueryFilter.Key, e => !e.IsDraft);
            return;
        }

        if (typeof(T) == typeof(Worksheet))
        {
            modelBuilder.Entity<Worksheet>().HasQueryFilter(DraftQueryFilter.SoftDeleteKey, e => !e.IsDeleted);
            modelBuilder.Entity<Worksheet>().HasQueryFilter(DraftQueryFilter.Key, e => !e.IsDraft);
            return;
        }

        modelBuilder.Entity<T>().HasQueryFilter(e => !e.IsDeleted);
    }
}

public class Exam
{
    public int Id { get; set; }
    public string Name { get; set; }
}
