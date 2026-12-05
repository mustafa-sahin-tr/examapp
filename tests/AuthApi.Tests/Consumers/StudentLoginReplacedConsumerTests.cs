using ExamApp.Api.Consumers;
using ExamApp.Api.Services.Interfaces;
using ExamApp.Foundation.Contracts;
using MassTransit;
using Microsoft.Extensions.Logging.Abstractions;

namespace AuthApi.Tests.Consumers;

/// <summary>Issue #1372: the replaced login's Keycloak session is ended; a message without ids does nothing.</summary>
public class StudentLoginReplacedConsumerTests
{
    private static ConsumeContext<StudentLoginReplacedEvent> Context(StudentLoginReplacedEvent message)
    {
        var ctx = Substitute.For<ConsumeContext<StudentLoginReplacedEvent>>();
        ctx.Message.Returns(message);
        ctx.CancellationToken.Returns(CancellationToken.None);
        return ctx;
    }

    [Fact]
    public async Task Ends_the_old_session_of_the_user()
    {
        var keycloak = Substitute.For<IKeycloakService>();
        keycloak.EndUserSessionAsync("kc-1", "sid-old", Arg.Any<CancellationToken>()).Returns(true);
        var consumer = new StudentLoginReplacedConsumer(keycloak, NullLogger<StudentLoginReplacedConsumer>.Instance);

        await consumer.Consume(Context(new StudentLoginReplacedEvent
        {
            EventId = Guid.NewGuid(), KeycloakUserId = "kc-1", OldSessionId = "sid-old", ReplacedAtUtc = DateTime.UtcNow,
        }));

        await keycloak.Received(1).EndUserSessionAsync("kc-1", "sid-old", Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Missing_ids_are_skipped()
    {
        var keycloak = Substitute.For<IKeycloakService>();
        var consumer = new StudentLoginReplacedConsumer(keycloak, NullLogger<StudentLoginReplacedConsumer>.Instance);

        await consumer.Consume(Context(new StudentLoginReplacedEvent { EventId = Guid.NewGuid(), KeycloakUserId = "kc-1" }));

        await keycloak.DidNotReceiveWithAnyArgs().EndUserSessionAsync(default!, default!, default);
    }
}
