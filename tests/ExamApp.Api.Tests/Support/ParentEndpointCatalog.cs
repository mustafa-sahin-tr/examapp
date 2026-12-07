using System.Reflection;
using ExamApp.Api.Controllers;
using ExamApp.Api.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;

namespace ExamApp.TestSupport;

/// <summary>Velinin okuyabildiği verinin kapsamı.</summary>
public enum ParentEndpointScope
{
    /// <summary>URL'de <c>studentId</c> taşıyan çocuk verisi: <c>IParentChildAccess</c> kapısı + <c>ParentAccessAudit</c>.</summary>
    Child,

    /// <summary>Velinin kendi listesi (çocuk id'si yok): kapsam token'daki veliyle sınırlı, audit yok.</summary>
    ParentOnly
}

/// <summary>Bir veli okuma ucu: aksiyon anahtarı (<c>Controller.Action</c>), kapsam, audit adı ve URL üreteci.</summary>
public sealed record ParentReadEndpoint(
    string Action,
    ParentEndpointScope Scope,
    string? AuditEndpoint,
    Func<int, int, string> Url)
{
    /// <summary>Çocuk id'si ve (test sonucu ucu için) o çocuğun bitmiş test oturumu id'si → istek yolu.</summary>
    public string For(int studentId, int testInstanceId) => Url(studentId, testInstanceId);

    public override string ToString() => Action;
}

/// <summary>
/// Issue #424 (epic #407 V6): veli uçlarının TEK kataloğu. <c>ParentAccessMatrixTests</c> (IDOR/yetki matrisi) ve
/// <c>ParentForbiddenContentTests</c> ("veli asla görmez" taraması) buradaki her uç için koşar.
/// <para>
/// Yeni bir veli ucu eklendiğinde <c>ParentAccessMatrixTests.Every_parent_endpoint_is_in_the_matrix</c> KIRILIR: uç ya
/// <see cref="ReadEndpoints"/>'e (matris + yasak içerik taraması otomatik koşar) ya da gerekçesiyle <see cref="Exempt"/>'e
/// eklenmelidir. Keşif yansıma ile: adı <c>Parent</c> ile başlayan controller'lar, rolü <c>Parent</c> içeren
/// <c>[Authorize]</c> taşıyan sınıf/aksiyonlar ve <c>api/parent</c> ile başlayan route'lar.
/// </para>
/// </summary>
public static class ParentEndpointCatalog
{
    public static readonly IReadOnlyList<ParentReadEndpoint> ReadEndpoints =
    [
        new($"{nameof(ParentDashboardController)}.{nameof(ParentDashboardController.GetChildSummary)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildSummary,
            (s, _) => $"/api/parent/children/{s}/summary"),
        new($"{nameof(ParentDashboardController)}.{nameof(ParentDashboardController.GetChildAssignments)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildAssignments,
            (s, _) => $"/api/parent/children/{s}/assignments"),
        new($"{nameof(ParentDashboardController)}.{nameof(ParentDashboardController.GetChildTestResult)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildTestResult,
            (s, t) => $"/api/parent/children/{s}/test-results/{t}"),
        new($"{nameof(ParentDashboardController)}.{nameof(ParentDashboardController.GetChildTopicPerformance)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildTopicPerformance,
            // #767: veli için en küçük eşik (5). Tohum veri bir konuda 5 cevap üretir; içerik taraması boş listeyle geçmesin.
            (s, _) => $"/api/parent/children/{s}/topic-performance?minQuestions=5"),
        new($"{nameof(ParentLearningOutcomeMasteryController)}.{nameof(ParentLearningOutcomeMasteryController.Get)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildLearningOutcomeMastery,
            (s, _) => $"/api/parent/children/{s}/learning-outcome-mastery"),
        new($"{nameof(ParentTargetGoalController)}.{nameof(ParentTargetGoalController.Get)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildTargetGoal,
            (s, _) => $"/api/parent/children/{s}/target-goal"),
        new($"{nameof(ParentCoachSummaryController)}.{nameof(ParentCoachSummaryController.Get)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildCoachSummary,
            (s, _) => $"/api/parent/children/{s}/coach-summary"),
        new($"{nameof(ParentDashboardController)}.{nameof(ParentDashboardController.GetChildWeeklyReport)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildWeeklyReport,
            (s, _) => $"/api/parent/children/{s}/weekly-report"),
        new($"{nameof(ParentDashboardController)}.{nameof(ParentDashboardController.GetChildActivity)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildActivity,
            (s, _) => $"/api/parent/children/{s}/activity"),
        new($"{nameof(ParentDashboardController)}.{nameof(ParentDashboardController.GetChildHardQuestions)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildHardQuestions,
            (s, _) => $"/api/parent/children/{s}/hard-questions"),
        new($"{nameof(ParentStudyPlanController)}.{nameof(ParentStudyPlanController.Get)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildStudyPlan,
            (s, _) => $"/api/parent/children/{s}/study-plan"),
        new($"{nameof(ParentPlacementController)}.{nameof(ParentPlacementController.Get)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildPlacement,
            (s, _) => $"/api/parent/children/{s}/placement"),
        new($"{nameof(ParentDashboardController)}.{nameof(ParentDashboardController.GetChildPlanFeatures)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildPlanFeatures,
            (s, _) => $"/api/parent/children/{s}/plan-features"),
        new($"{nameof(ParentChildPlanController)}.{nameof(ParentChildPlanController.Get)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildPlan,
            (s, _) => $"/api/parent/children/{s}/plan"),
        new($"{nameof(ParentDashboardController)}.{nameof(ParentDashboardController.GetChildProgress)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildProgress,
            (s, _) => $"/api/parent/children/{s}/progress"),
        new($"{nameof(ParentDashboardController)}.{nameof(ParentDashboardController.GetChildSchedule)}",
            ParentEndpointScope.Child, ParentAccessEndpoints.ChildSchedule,
            (s, _) => $"/api/parent/children/{s}/schedule"),
        new($"{nameof(ParentLinksController)}.{nameof(ParentLinksController.GetMyChildren)}",
            ParentEndpointScope.ParentOnly, null,
            (_, _) => "/api/parent-links/my-children"),
    ];

    /// <summary>Veli kapsamında keşfedilen ama okuma matrisi dışında kalan aksiyonlar — her biri gerekçeli.</summary>
    public static readonly IReadOnlyDictionary<string, string> Exempt = new Dictionary<string, string>
    {
        [$"{nameof(ParentSettingsController)}.{nameof(ParentSettingsController.Get)}"] =
            "Own settings (#1112): the caller's weekly-report e-mail switch; no child data; ParentSettingsEndpointsTests.",
        [$"{nameof(ParentSettingsController)}.{nameof(ParentSettingsController.Update)}"] =
            "Own settings write (#1112): the caller's weekly-report e-mail switch; no child data; ParentSettingsEndpointsTests.",
        [$"{nameof(ParentLinksController)}.{nameof(ParentLinksController.CreateSecondParentCode)}"] =
            "Parent write (#436): primary parent issues a second-parent code for their own Active link (other link 404, " +
            "non-primary 403); returns only the code + expiry; ParentLinkEndpointsTests, ParentForbiddenContentTests.",
        [$"{nameof(ParentLinksController)}.{nameof(ParentLinksController.GetMyParents)}"] =
            "Student-only read of the student's own parents; ParentLinkEndpointsTests.",
        [$"{nameof(ParentLinksController)}.{nameof(ParentLinksController.Redeem)}"] =
            "Parent write; returns only a Pending stub without student data; ParentLinkEndpointsTests.",
        [$"{nameof(ParentLinksController)}.{nameof(ParentLinksController.Approve)}"] =
            "Write (Student,Parent; #436): primary parent approves a pending second-parent request (unrelated 404, non-primary " +
            "403); student only a LegacyV1 request in the 30-day transition. 204 without body; ParentLinkEndpointsTests.",
        [$"{nameof(ParentLinksController)}.{nameof(ParentLinksController.Reject)}"] =
            "Write (Student,Parent; #436): same authorization as Approve; 204 without body; ParentLinkEndpointsTests.",
        [$"{nameof(ParentLinksController)}.{nameof(ParentLinksController.Revoke)}"] =
            "Write (Parent,Admin; #436): primary parent removes any link of the child, a parent leaves / cancels their own " +
            "(last Active parent 409), admin any (audited); unrelated 404. Exercised by the revoke step of the matrix.",
        [$"{nameof(ParentChildAccountsController)}.{nameof(ParentChildAccountsController.CreateChildAccount)}"] =
            "Parent write (#438): creates the parent's OWN new child account (Keycloak user + Student + primary Active link + " +
            "consent); no existing student id in the request; 201 returns only ids, username and the name the parent typed (no " +
            "password); ParentChildAccountEndpointsTests.",
        [$"{nameof(ParentChildAccountsController)}.{nameof(ParentChildAccountsController.ResetChildPassword)}"] =
            "Parent write (#438): IParentChildAccess gate (unlinked child 404, IDOR), only ParentManaged accounts (else 403); " +
            "204 without body, audited as children.password-reset; ParentChildAccountEndpointsTests.",
        [$"{nameof(ParentBookingsController)}.{nameof(ParentBookingsController.GetBookingRequests)}"] =
            "Parent-scoped list (#439): AwaitingParent lesson requests of the caller's OWN Active children only (no studentId in the " +
            "URL, Pending/Revoked links and deleted students excluded); only teacher name + slot time, no price/note/meeting link; " +
            "not audited (like my-children); ParentBookingApprovalEndpointsTests.",
        [$"{nameof(ParentBookingsController)}.{nameof(ParentBookingsController.ApproveBookingRequest)}"] =
            "Parent write (#439): any Active parent of the booking's student (not only primary) approves an AwaitingParent " +
            "request; unrelated/Pending/Revoked 404, first decision wins (409 AlreadyDecided); ParentBookingApprovalEndpointsTests.",
        [$"{nameof(ParentBookingsController)}.{nameof(ParentBookingsController.RejectBookingRequest)}"] =
            "Parent write (#439): same authorization as ApproveBookingRequest; optional note; ParentBookingApprovalEndpointsTests.",
        [$"{nameof(ParentBookingsController)}.{nameof(ParentBookingsController.GetRescheduleRequests)}"] =
            "Parent-scoped list (#486): accepted reschedules of the caller's OWN Active children only (no studentId in the URL); " +
            "only names and lesson times; not audited (like booking-requests); BookingRescheduleParentApprovalTests.",
        [$"{nameof(ParentBookingsController)}.{nameof(ParentBookingsController.ApproveRescheduleRequest)}"] =
            "Parent write (#486): any Active parent of the booking's student approves an accepted reschedule; unrelated 404, " +
            "link re-checked under lock, audited as children.reschedule-approve; BookingRescheduleParentApprovalTests.",
        [$"{nameof(ParentBookingsController)}.{nameof(ParentBookingsController.RejectRescheduleRequest)}"] =
            "Parent write (#486): same authorization as ApproveRescheduleRequest, audited as children.reschedule-reject; " +
            "BookingRescheduleParentApprovalTests.",
        [$"{nameof(ParentBookingsController)}.{nameof(ParentBookingsController.CreateBookingForChild)}"] =
            "Parent write (#439): Active-link gate on studentId (unlinked 404, IDOR), same slot/teacher rules as the student " +
            "request; returns the created booking of the parent's own child; ParentBookingApprovalEndpointsTests.",
        [$"{nameof(TeacherController)}.{nameof(TeacherController.SearchTutors)}"] =
            "Tutor search opened to Parent (#439: parent picks a teacher for the child); approved independent tutors only, " +
            "teacher data only (no student data).",
        [$"{nameof(TeacherController)}.{nameof(TeacherController.GetPublicProfile)}"] =
            "Tutor public profile opened to Parent (#439); 404 unless approved independent tutor; teacher data only.",
        [$"{nameof(ParentActivationController)}.{nameof(ParentActivationController.Lookup)}"] =
            "Anonymous (#440): token-bound activation page header; returns only the student's short name (\"Ali K.\"), the masked " +
            "parent email and expiry/used flags; unknown token 404; IP rate limited; ParentInvitationEndpointsTests.",
        [$"{nameof(ParentActivationController)}.{nameof(ParentActivationController.Activate)}"] =
            "Anonymous (#440): single-use hashed token + password + consent; returns only activated/passwordSet flags; " +
            "ParentInvitationEndpointsTests.",
        [$"{nameof(ParentActivationController)}.{nameof(ParentActivationController.Resend)}"] =
            "Anonymous (#440): re-sends the activation link to the invited email only (no data returned); same send limits; " +
            "ParentInvitationEndpointsTests.",
        [$"{nameof(ParentInvitationAcceptController)}.{nameof(ParentInvitationAcceptController.Accept)}"] =
            "Parent write (#440 security C1): logged-in parent accepts a student's token invitation; auth-api confirms the caller's " +
            "server-side account email equals the invited email (mismatch 403) before consent + Active link; returns only flags; " +
            "ParentInvitationEndpointsTests.",
        [$"{nameof(ParentController)}.{nameof(ParentController.RegisterParent)}"] = "Role registration; no child data.",
        [$"{nameof(ParentChildPlanController)}.{nameof(ParentChildPlanController.Checkout)}"] =
            "Parent write (#1091): Active-link gate on studentId (unlinked / Pending 404, IDOR); assigns a paid student plan to the " +
            "child, plan audit actor = parent, audited as children.plan-checkout; returns only the child's plan and the plan " +
            "catalog; ParentChildPlanEndpointsTests.",
        [$"{nameof(ParentChildPlanController)}.{nameof(ParentChildPlanController.Cancel)}"] =
            "Parent write (#1116): Active-link gate on studentId (unlinked / Pending 404, IDOR); cancels the child's purchased plan " +
            "(14-day full refund for long plans), audited as children.plan-cancel; returns only access end + refund amount; " +
            "PlanCancellationEndpointsTests.",
        [$"{nameof(ParentController)}.{nameof(ParentController.CheckParent)}"] = "Own profile flag only; no child data.",
        [$"{nameof(ParentChildAssistantController)}.{nameof(ParentChildAssistantController.Put)}"] =
            "Parent write (#523): Active-link gate on studentId (unlinked / Pending 404, IDOR); sets the caller's own link flag " +
            "(assistant on / off), audited as children.assistant-setting; returns only two booleans; " +
            "ParentChildAssistantEndpointsTests.",
    };

    /// <summary>
    /// Ters keşif (issue #424 review): Parent rolüyle yetki politikası GEÇEN (ya da anonim) ama veli çocuk verisi okuma ucu
    /// OLMAYAN uçlar — her biri gerekçeli. Anahtar: controller aksiyonu için <c>Controller.Action</c>, diğer uçlar için
    /// <c>route:/şablon</c>. Yeni bir uç veliye açılırsa ve burada / <see cref="ReadEndpoints"/> / <see cref="Exempt"/>'te yoksa
    /// <c>ParentAccessMatrixTests.Every_endpoint_a_parent_can_reach_is_in_the_matrix_or_allowlisted</c> kırılır.
    /// </summary>
    public static readonly IReadOnlyDictionary<string, string> ParentReachableAllowlist = new Dictionary<string, string>
    {
        ["TargetGoalsStatusController.Get"] =
            "Feature switch only (#695): one boolean, no user data.",
        ["PingController.Ping"] =
            "Reachability probe (#1404): empty response, no user data.",
        ["TopicCoverController.GetMap"] =
            "Static catalog (#1406): topic/subtopic id to ready-made cover key, no user data.",
        ["AuthController.GetCurrentCulture"] =
            "Own session: active UI culture.",
        ["AuthController.Logout"] =
            "Own session: logout.",
        ["AuthController.RefreshProfileInformation"] =
            "Own profile refresh (caller's own user only).",
        ["AuthController.RefreshToken"] =
            "Own session: token refresh.",
        ["BookingController.GetTeacherSlots"] =
            "Public calendar of independent tutors (open, unbooked slots; no student data) (#418).",
        ["BooksController.GetBookTestsByBookId"] =
            "Reference data (book catalogue).",
        ["BooksController.GetBooksAsync"] =
            "Reference data (book catalogue).",
        ["ExamController.GetGrades"] =
            "Reference data (grades).",
        ["ProgramController.GetProgramSteps"] =
            "Anonymous reference data (program steps).",
        ["SchoolController.GetSchools"] =
            "Reference data (school list).",
        ["SchoolController.GetSchool"] =
            "Reference data (one school, to show a saved selection).",
        ["SchoolController.GetProvinces"] =
            "Reference data (provinces for the school picker filter, #1106).",
        ["SchoolController.GetDistricts"] =
            "Reference data (districts for the school picker filter, #1106).",
        ["StudentController.CheckStudent"] =
            "Self-scoped: does the CALLER have a Student record (parent: false).",
        ["StudentController.GetGradesAsync"] =
            "Reference data (grades).",
        ["StudentController.GetStudentProfile"] =
            "Self-scoped: the CALLER's own student profile by token user id (parent: 404); no student id parameter.",
        ["StudentController.RegisterStudent"] =
            "Self registration; a parent account is rejected with 409 (#419).",
        ["StudentController.UpdateTheme"] =
            "Self-scoped: the CALLER's own student theme (parent has no Student record).",
        ["TaxonomySearchController.Search"] =
            "Global taxonomy names (issue #499); no student data. Same content as the other subject lookups.",
        ["SubjectController.GetSubTopicsByTopic"] =
            "Reference data (taxonomy).",
        ["SubjectController.GetSubjectAsync"] =
            "Reference data (taxonomy).",
        ["SubjectController.GetSubjectsByGrade"] =
            "Reference data (taxonomy).",
        ["SubjectController.GetTopicsBySubject"] =
            "Reference data (taxonomy).",
        ["SubjectController.GetTopicsBySubjectAndGrade"] =
            "Reference data (taxonomy).",
        ["TeacherController.CheckTeacher"] =
            "Self-scoped: does the CALLER have a Teacher record (parent: false).",
        ["TeacherController.RegisterTeacher"] =
            "Self registration; a parent account is rejected with 409 (#419).",
        ["TeacherController.UpdateTheme"] =
            "Self-scoped theme; UI sends non-students here (parent has no Teacher record → no-op/404).",
        ["SubscriptionPlansController.List"] =
            "Plan catalogue (#1027): plans for the caller's roles (parent: 'Any' plans only), no user data.",
        ["SubscriptionPlansController.Current"] =
            "Self-scoped (#1027): the caller's own plan and usage.",
        ["SubscriptionPlansController.Features"] =
            "Feature registry (#1093): keys, kinds and units for the caller's roles (parent: shared features only), no user data.",
    };

    /// <summary>Veliye KAPALI olması gereken uçlar (ters keşif bunları ayrıca doğrular).</summary>
    public static readonly IReadOnlyList<string> MustDenyParent =
    [
        // Başka öğrencilerin ad/puanı; veli çocuğunun sırasını V4 progress ile görür.
        "LeaderboardController.GetLeaderboard",
    ];

    public static ParentReadEndpoint Get(string action) => ReadEndpoints.Single(e => e.Action == action);

    /// <summary>Yansımayla veli kapsamındaki tüm controller aksiyonları (<c>Controller.Action</c>).</summary>
    public static IReadOnlyList<(string Key, MethodInfo Method, Type Controller)> DiscoverParentActions()
    {
        var result = new List<(string, MethodInfo, Type)>();
        var controllers = typeof(ParentDashboardController).Assembly.GetTypes()
            .Where(t => t is { IsClass: true, IsAbstract: false } && typeof(ControllerBase).IsAssignableFrom(t));

        foreach (var controller in controllers)
        {
            var controllerIsParent = controller.Name.StartsWith("Parent", StringComparison.Ordinal)
                || HasParentRole(controller)
                || controller.GetCustomAttributes<RouteAttribute>().Any(r => IsParentRoute(r.Template));

            var actions = controller.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
                .Where(m => m.GetCustomAttributes<HttpMethodAttribute>(inherit: true).Any());
            foreach (var action in actions)
            {
                var actionIsParent = controllerIsParent
                    || HasParentRole(action)
                    || action.GetCustomAttributes<HttpMethodAttribute>(inherit: true).Any(h => IsParentRoute(h.Template));
                if (actionIsParent)
                    result.Add(($"{controller.Name}.{action.Name}", action, controller));
            }
        }

        return result;
    }

    private static bool HasParentRole(MemberInfo member)
        => member.GetCustomAttributes<AuthorizeAttribute>(inherit: true).Any(a =>
            (a.Roles ?? string.Empty).Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
                .Contains("Parent", StringComparer.Ordinal));

    private static bool IsParentRoute(string? template)
        => template != null && template.TrimStart('/').StartsWith("api/parent", StringComparison.OrdinalIgnoreCase);
}
