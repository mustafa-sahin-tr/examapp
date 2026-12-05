using ExamApp.Api.Services.Interfaces;
using ExamApp.Foundation.Contracts;
using MassTransit;

namespace ExamApp.Api.Consumers;

/// <summary>
/// Issue #1372: a newer login of a student replaced an older one (exam API, <c>StudentLoginSessionGuard</c>). Ends the old
/// Keycloak session so its refresh token stops working and the old device falls back to the login page.
///
/// Why in auth-api: Keycloak administration lives here. The exam API already refuses the old login's tokens by itself, so a
/// lost event only leaves the old Keycloak session to expire on its own. The session is ended only when it belongs to the
/// event's user (<see cref="IKeycloakService.EndUserSessionAsync"/> checks). Idempotent: an already ended session is a no-op.
/// Keycloak errors retry (1s/5s/15s) and then go to <c>auth-api_error</c>.
/// </summary>
public sealed class StudentLoginReplacedConsumer : IConsumer<StudentLoginReplacedEvent>
{
    private readonly IKeycloakService _keycloak;
    private readonly ILogger<StudentLoginReplacedConsumer> _logger;

    public StudentLoginReplacedConsumer(IKeycloakService keycloak, ILogger<StudentLoginReplacedConsumer> logger)
    {
        _keycloak = keycloak;
        _logger = logger;
    }

    public async Task Consume(ConsumeContext<StudentLoginReplacedEvent> context)
    {
        var message = context.Message;
        if (string.IsNullOrWhiteSpace(message.KeycloakUserId) || string.IsNullOrWhiteSpace(message.OldSessionId))
        {
            _logger.LogWarning("StudentLoginReplacedEvent {EventId} without user or session id; skipped.", message.EventId);
            return;
        }

        var ended = await _keycloak.EndUserSessionAsync(message.KeycloakUserId, message.OldSessionId, context.CancellationToken);
        _logger.LogInformation(
            "Replaced student login {Outcome} (event {EventId}).", ended ? "ended" : "already gone", message.EventId);
    }
}

public sealed class StudentLoginReplacedConsumerDefinition : ConsumerDefinition<StudentLoginReplacedConsumer>
{
    protected override void ConfigureConsumer(
        IReceiveEndpointConfigurator endpointConfigurator,
        IConsumerConfigurator<StudentLoginReplacedConsumer> consumerConfigurator,
        IRegistrationContext context)
    {
        consumerConfigurator.UseMessageRetry(r => r.Intervals(
            TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(15)));
    }
}
