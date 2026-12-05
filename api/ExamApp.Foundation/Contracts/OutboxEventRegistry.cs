using System;
using System.Collections.Generic;
using System.Linq;

namespace ExamApp.Foundation.Contracts;

/// <summary>
/// Maps outbox <see cref="Persistence.OutboxMessage.Type"/> strings to CLR types.
///
/// Producers store the stable logical name (<see cref="Type.FullName"/> — namespace +
/// class, no assembly/version). The registry is the single place that knows the set of
/// publishable events, so a rename shows up here as a compile error instead of a silently
/// dropped message in the publisher.
/// </summary>
public static class OutboxEventRegistry
{
    private static readonly IReadOnlyList<Type> KnownEvents = new[]
    {
        typeof(AnswerSubmittedEvent),
        typeof(QuestionCreatedEvent),
        typeof(WorksheetReminderDueEvent),
        typeof(WorksheetAccessRequestedEvent),
        typeof(WorksheetAccessRequestApprovedEvent),
        typeof(WorksheetAccessRequestRejectedEvent),
        typeof(LoginAttemptedEvent),
        typeof(TeacherApplicationSubmittedEvent),
        typeof(TeacherApplicationDecidedEvent),
        typeof(TeacherSchoolRequestSubmittedEvent), // issue #277
        typeof(IndependentTeacherRegisteredEvent),
        typeof(BookingRequestCreatedEvent),
        typeof(BookingDecisionEvent),
        typeof(BookingTeacherUnavailableEvent), // issue #298
        typeof(UserPreferredLocaleChangedEvent),
        typeof(StudentPointsChangedEvent),
        typeof(UserRoleChangedEvent), // issue #277 (item 4)
        typeof(WorksheetCommentCreatedEvent), // issue #105 (dilim 2)
        typeof(WorksheetCommentRepliedEvent), // issue #105 (dilim 2)
        typeof(WorksheetCommentHiddenEvent), // issue #326 D4
        typeof(DirectMessageSentEvent), // issue #106 (dilim b)
        typeof(DirectMessageReportedEvent), // issue #106 (dilim b)
        typeof(ParentLinkedEvent), // issue #419
        typeof(ParentUnlinkedEvent), // issue #419
        typeof(StudentBadgeEarnedEvent), // issue #422 (badge outbox → exam API projeksiyonu)
        typeof(ParentHomeworkOverdueEvent), // issue #423
        typeof(ParentChildTestCompletedEvent), // issue #423
        typeof(BookingParentApprovalRequestedEvent), // issue #439
        typeof(BookingParentDecisionEvent), // issue #439
        typeof(ParentInvitationRequestedEvent), // issue #440
        typeof(StudentParentGraceReminderEvent), // issue #441
        typeof(BookingLifecycleEvent), // issue #315
        typeof(ActivityCompletedEvent), // issue #572
        typeof(SchoolChangedEvent), // issue #542
        typeof(OpenTextReviewedEvent), // issue #614
        typeof(ParentChildPlanEndingEvent), // issue #1091
        typeof(StudentGradePromotedEvent), // issue #1110
        typeof(StudentStudyNudgeEvent), // issue #519
        typeof(PlanPriceChangeNoticeEvent), // issue #1116
        typeof(ParentWeeklyReportEvent), // issue #1112
        typeof(AskTeacherNoticeEvent), // issue #1111
        typeof(AnnouncementPublishedEvent), // issue #1281
        typeof(StudentProgressResetEvent), // issue #505 (exam API → AssistantService)
        typeof(StudentLoginReplacedEvent), // issue #1372 (exam API → auth-api)
    };

    private static readonly Dictionary<string, Type> ByFullName =
        KnownEvents.ToDictionary(t => t.FullName!, StringComparer.Ordinal);

    /// <summary>The value producers must persist in <c>OutboxMessage.Type</c>.</summary>
    public static string NameFor(Type eventType)
    {
        ArgumentNullException.ThrowIfNull(eventType);
        return eventType.FullName
            ?? throw new InvalidOperationException($"Event type {eventType} has no FullName.");
    }

    public static string NameFor<T>() => NameFor(typeof(T));

    /// <summary>
    /// Resolves a stored type string. Handles the current format (FullName), the legacy
    /// format (AssemblyQualifiedName written by older producers), and returns null for a
    /// genuinely unknown type so the caller can dead-letter it instead of looping forever.
    /// </summary>
    public static Type? Resolve(string storedType)
    {
        if (string.IsNullOrWhiteSpace(storedType))
            return null;

        if (ByFullName.TryGetValue(storedType, out var exact))
            return exact;

        // Legacy rows stored "Namespace.Type, Assembly, Version=..., Culture=..., PublicKeyToken=..."
        var comma = storedType.IndexOf(',');
        if (comma > 0 && ByFullName.TryGetValue(storedType[..comma].Trim(), out var legacy))
            return legacy;

        // Last resort for anything else a legacy producer may have written.
        return Type.GetType(storedType);
    }
}
