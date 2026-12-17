using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text.Json;
using AuthApi.Tests.Support;
using ExamApp.Api.Controllers;
using ExamApp.Api.Data;
using ExamApp.Api.Helpers;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Services.Interfaces;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NSubstitute;
using NSubstitute.ExceptionExtensions;
using Shouldly;
using Xunit;

namespace AuthApi.Tests.Controllers;

/// <summary>
/// Issue #1380: native tablet app login. An allowlisted app redirect URI gets the refresh token in the body (no
/// cookie); unknown redirect URIs are refused before Keycloak is called; refresh / logout take the token in the body.
/// </summary>
public class AuthControllerAppLoginTests : IDisposable
{
    // RFC 7636 Appendix B example verifier (not a secret, test-only).
    private const string TestCodeVerifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    private const string AppRedirectUri = "com.example.app:/oauth/callback";

    private readonly TestDb _db = TestDb.Create();

    private AuthController NewController(IKeycloakService keycloak, AppDbContext context, out DefaultHttpContext http)
    {
        var settings = new KeycloakSettings { AppRedirectUris = [AppRedirectUri] };
        var controller = new AuthController(
            context, Options.Create(settings), Substitute.For<IHttpClientFactory>(), keycloak,
            Substitute.For<ILogger<AuthController>>());
        http = new DefaultHttpContext();
        controller.ControllerContext = new ControllerContext { HttpContext = http };
        return controller;
    }

    private static TokenResponseDto Tokens(string sub, params string[] roles)
    {
        var claims = new List<Claim> { new("sub", sub), new("email", $"{sub}@test.local") };
        claims.Add(new Claim("realm_access", JsonSerializer.Serialize(new { roles })));
        return new TokenResponseDto
        {
            AccessToken = new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(claims: claims)), // unsigned, test-only
            RefreshToken = "example-offline-token", // test-only
            TokenType = "Bearer",
            ExpiresIn = 300,
            RefreshExpiresIn = 0,
            Scope = "openid offline_access",
        };
    }

    [Fact]
    public async Task EchangeCode_allowlistedAppRedirect_returnsRefreshTokenInBodyWithoutCookie()
    {
        await using var context = _db.NewContext();
        var keycloak = Substitute.For<IKeycloakService>();
        keycloak.ExchangeAppTokenAsync("code-app", TestCodeVerifier, AppRedirectUri, Arg.Any<CancellationToken>())
            .Returns(Tokens("kc-app-student", "Student"));

        var result = await NewController(keycloak, context, out var http)
            .EchangeCode(new CodeDto { Code = "code-app", CodeVerifier = TestCodeVerifier, RedirectUri = AppRedirectUri });

        var body = result.ShouldBeOfType<OkObjectResult>().Value.ShouldBeOfType<AppTokenResponseDto>();
        body.RefreshToken.ShouldBe("example-offline-token");
        body.Roles.ShouldContain("Student");
        http.Response.Headers.SetCookie.ToString().ShouldBeEmpty();
        await keycloak.DidNotReceiveWithAnyArgs().ExchangeTokenAsync(default!, default!, default);
    }

    [Theory]
    [InlineData("Teacher")]
    [InlineData("Teacher,Student")]
    [InlineData("Admin")]
    [InlineData("Parent")]
    [InlineData("")]
    public async Task EchangeCode_appLoginOfNonStudent_isForbiddenAndTokenRevoked(string roleList)
    {
        var roles = roleList.Split(',', StringSplitOptions.RemoveEmptyEntries);
        await using var context = _db.NewContext();
        var keycloak = Substitute.For<IKeycloakService>();
        keycloak.ExchangeAppTokenAsync("code-staff", TestCodeVerifier, AppRedirectUri, Arg.Any<CancellationToken>())
            .Returns(Tokens("kc-app-staff", roles));

        var result = await NewController(keycloak, context, out var http)
            .EchangeCode(new CodeDto { Code = "code-staff", CodeVerifier = TestCodeVerifier, RedirectUri = AppRedirectUri });

        result.ShouldBeOfType<ObjectResult>().StatusCode.ShouldBe(StatusCodes.Status403Forbidden);
        http.Response.Headers.SetCookie.ToString().ShouldBeEmpty();
        await keycloak.Received(1).RevokeRefreshTokenAsync("example-offline-token", Arg.Any<CancellationToken>());
    }

    [Theory]
    [InlineData("com.example.app:/oauth/callback/")]
    [InlineData("COM.EXAMPLE.APP:/oauth/callback")]
    [InlineData("https://evil.example/callback")]
    public async Task EchangeCode_unknownRedirect_isRefusedBeforeKeycloak(string redirectUri)
    {
        await using var context = _db.NewContext();
        var keycloak = Substitute.For<IKeycloakService>();

        var result = await NewController(keycloak, context, out _)
            .EchangeCode(new CodeDto { Code = "code-x", CodeVerifier = TestCodeVerifier, RedirectUri = redirectUri });

        result.ShouldBeOfType<BadRequestObjectResult>();
        await keycloak.DidNotReceiveWithAnyArgs().ExchangeAppTokenAsync(default!, default!, default!, default);
        await keycloak.DidNotReceiveWithAnyArgs().ExchangeTokenAsync(default!, default!, default);
    }

    [Fact]
    public async Task EchangeCode_webFlow_stillSetsCookieAndHidesRefreshToken()
    {
        await using var context = _db.NewContext();
        var keycloak = Substitute.For<IKeycloakService>();
        keycloak.ExchangeTokenAsync("code-web", TestCodeVerifier, Arg.Any<CancellationToken>())
            .Returns(Tokens("kc-web-student", "Student"));

        var result = await NewController(keycloak, context, out var http)
            .EchangeCode(new CodeDto { Code = "code-web", CodeVerifier = TestCodeVerifier });

        result.ShouldBeOfType<OkObjectResult>().Value.ShouldBeOfType<LoginResponseDto>();
        http.Response.Headers.SetCookie.ToString().ShouldContain("refresh_token=");
    }

    [Fact]
    public async Task RefreshAppToken_returnsRotatedTokenInBody()
    {
        await using var context = _db.NewContext();
        var keycloak = Substitute.For<IKeycloakService>();
        var rotated = Tokens("kc-app-student", "Student");
        rotated.RefreshToken = "example-rotated-token"; // test-only
        keycloak.RefreshTokenAsync("example-offline-token", Arg.Any<CancellationToken>()).Returns(rotated);

        var result = await NewController(keycloak, context, out var http)
            .RefreshAppToken(new AppRefreshTokenDto { RefreshToken = "example-offline-token" });

        var json = JsonSerializer.Serialize(result.ShouldBeOfType<OkObjectResult>().Value);
        json.ShouldContain("\"refreshToken\":\"example-rotated-token\"");
        http.Response.Headers.SetCookie.ToString().ShouldBeEmpty();
    }

    [Fact]
    public async Task LogoutApp_revokesTokenAndAlwaysReturnsNoContent()
    {
        await using var context = _db.NewContext();
        var keycloak = Substitute.For<IKeycloakService>();
        keycloak.RevokeRefreshTokenAsync(Arg.Any<string>(), Arg.Any<CancellationToken>())
            .ThrowsAsync(new KeycloakException("down"));

        var result = await NewController(keycloak, context, out _)
            .LogoutApp(new AppRefreshTokenDto { RefreshToken = "example-offline-token" });

        result.ShouldBeOfType<NoContentResult>();
        await keycloak.Received(1).RevokeRefreshTokenAsync("example-offline-token", Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task LoginApp_student_returnsRefreshTokenInBody_andProvisionsTheUser()
    {
        await using var context = _db.NewContext();
        var keycloak = Substitute.For<IKeycloakService>();
        keycloak.LoginAppAsync("kid.user", "example-pw", Arg.Any<CancellationToken>()) // test-only credential
            .Returns(Tokens("kc-app-kid", "Student"));

        var result = await NewController(keycloak, context, out var http)
            .LoginApp(new AppLoginDto { Username = "  kid.user ", Password = "example-pw" });

        var body = result.ShouldBeOfType<OkObjectResult>().Value.ShouldBeOfType<AppTokenResponseDto>();
        body.RefreshToken.ShouldBe("example-offline-token");
        body.Roles.ShouldContain("Student");
        http.Response.Headers.SetCookie.ToString().ShouldBeEmpty();
        await using var check = _db.NewContext();
        check.Users.Any(u => u.KeycloakId == "kc-app-kid").ShouldBeTrue();
    }

    [Theory]
    [InlineData("Teacher")]
    [InlineData("Teacher,Student")]
    [InlineData("Admin")]
    [InlineData("Parent")]
    public async Task LoginApp_nonStudent_isForbiddenAndTokenRevoked(string roleList)
    {
        await using var context = _db.NewContext();
        var keycloak = Substitute.For<IKeycloakService>();
        keycloak.LoginAppAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<CancellationToken>())
            .Returns(Tokens("kc-app-staff2", roleList.Split(',')));

        var result = await NewController(keycloak, context, out _)
            .LoginApp(new AppLoginDto { Username = "teacher@test.local", Password = "example-pw" });

        var forbidden = result.ShouldBeOfType<ObjectResult>();
        forbidden.StatusCode.ShouldBe(StatusCodes.Status403Forbidden);
        JsonSerializer.Serialize(forbidden.Value).ShouldContain(AuthController.AppStudentsOnlyCode);
        await keycloak.Received(1).RevokeRefreshTokenAsync("example-offline-token", Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task LoginApp_wrongPassword_is401()
    {
        await using var context = _db.NewContext();
        var keycloak = Substitute.For<IKeycloakService>();
        keycloak.LoginAppAsync(Arg.Any<string>(), Arg.Any<string>(), Arg.Any<CancellationToken>())
            .ThrowsAsync(new KeycloakException("invalid_grant", 401, KeycloakFailureKind.InvalidGrant));

        var result = await NewController(keycloak, context, out _)
            .LoginApp(new AppLoginDto { Username = "kid.user", Password = "wrong-example" });

        result.ShouldBeOfType<ObjectResult>().StatusCode.ShouldBe(StatusCodes.Status401Unauthorized);
        await keycloak.DidNotReceiveWithAnyArgs().RevokeRefreshTokenAsync(default!, default);
    }

    public void Dispose() => _db.Dispose();
}
