using System.IdentityModel.Tokens.Jwt;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using System.Linq;
using ExamApp.Api.Data;
using ExamApp.Api.Helpers;
using ExamApp.Api.Models.Dtos;
using ExamApp.Api.Models.Requests;
using ExamApp.Api.Models.Responses;
using ExamApp.Api.Services.Interfaces;
using ExamApp.Foundation.Contracts;
using ExamApp.Foundation.Localization;
using ExamApp.Foundation.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Localization;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace ExamApp.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    public class AuthController : ControllerBase
    {
        /// <summary>
        /// exam API'deki <c>LoginEvent.AttemptedIdentifier</c> kolonu 256 karakterle sınırlı; daha uzun bir
        /// girdi orada 400 alıp consumer'ı dead-letter'a düşürmesin diye kırpılır (issue #100).
        /// </summary>
        private const int AttemptedIdentifierMaxLength = 256;

        /// <summary>Issue #1380: 403 body code of an app login by a non-student; the app shows "use the website".</summary>
        public const string AppStudentsOnlyCode = "app.studentsOnly";

        /// <summary>Issue #1380: same rule as the app (<c>isStudentAccount</c>): Student and neither Teacher nor Admin.</summary>
        public static bool IsAppStudent(IReadOnlyCollection<string> roles) =>
            PickAppRole(roles) == "Student";

        protected readonly AppDbContext _context;
        private readonly KeycloakSettings _keycloakSettings;
        private readonly IKeycloakService _keycloakService;
        private readonly ILogger<AuthController> _logger;
        private readonly IStringLocalizer<Messages> _localizer;

        public AuthController(AppDbContext context,
             IOptions<KeycloakSettings> options, IHttpClientFactory factory,
             IKeycloakService keycloakService,
             ILogger<AuthController> logger,
             IStringLocalizer<Messages>? localizer = null)
            : base()
        {
            // Opsiyonel: testler controller'ı `new` ile kurar (bkz. api/ExamApp.Api/Resources/README.md).
            _localizer = localizer ?? FallbackMessageLocalizer.Instance;
            _context = context;
            _keycloakSettings = options.Value;
            _keycloakService = keycloakService;
            _logger = logger;
        }

        [Authorize]
        [HttpPost("refresh")]
        public async Task<IActionResult> RefreshProfileInformation()
        {
            // 1) Token içindeki Sub claim (user.Id) alınır
            var sub = User.FindFirstValue(ClaimTypes.NameIdentifier);
            var profile = await GetUserProfile(sub);
            return Ok(profile);
        }

        [Authorize]
        [HttpGet("user-profile")]
        public async Task<IActionResult> UserProfile()
        {
            // 1) Token içindeki Sub claim (user.Id) alınır
            var sub = User.FindFirstValue(ClaimTypes.NameIdentifier);
            var profile = await GetUserProfile(sub);
            return Ok(profile);
        }

        // Issue #219: toplu ad/e-posta/KeycloakId çözümü yalnızca servisler (exam API) içindir;
        // son kullanıcı token'ı ile çağrılamaz. Gateway'de de /api/auth/users/lookup engellidir.
        [Authorize(Policy = "Service")]
        [HttpPost("users/lookup")]
        public async Task<IActionResult> GetUsersByIds([FromBody] BulkUserLookupRequest request)
        {
            if (request == null || request.UserIds == null || request.UserIds.Count == 0)
            {
                return BadRequest("UserIds cannot be empty");
            }

            var distinctIds = request.UserIds.Distinct().ToList();
            if (request.IncludeAccountStatus && distinctIds.Count > MaxAccountStatusLookupIds)
            {
                // Hesap durumu toplu okunur (#262: devre dışı kullanıcı taraması), ama tarama sonuçsuzsa kullanıcı başı GET'e
                // düşer; sayfalı admin listeleri (≤ 100) dışında izin verme.
                return BadRequest(new { message = _localizer["auth.usersLookup.accountStatusTooManyIds", MaxAccountStatusLookupIds].Value });
            }

            var users = await _context.Users
                .Where(u => !u.IsDeleted && distinctIds.Contains(u.Id))
                .Select(u => new UserLookupResponse
                {
                    Id = u.Id,
                    KeycloakId = u.KeycloakId,
                    FullName = u.FullName,
                    Email = u.Email,
                    Avatar = u.AvatarUrl ?? string.Empty,
                    Role = u.Role.ToString()
                })
                .ToListAsync();

            if (request.IncludeAccountStatus && users.Count > 0)
            {
                await FillAccountStatusAsync(users);
            }

            return Ok(users);
        }

        // Issue #1030: admin plan ataması için ad / e-posta araması; lookup gibi yalnız servis (exam API), gateway'de engelli.
        [Authorize(Policy = "Service")]
        [HttpPost("users/search")]
        public async Task<IActionResult> SearchUsers([FromBody] UserSearchRequest request)
        {
            var term = request?.Query?.Trim() ?? string.Empty;
            if (term.Length < UserSearchRequest.MinQueryLength)
                return BadRequest("Query is too short");

            string? role = null;
            if (!string.IsNullOrWhiteSpace(request!.Role))
            {
                if (!Enum.TryParse<UserRole>(request.Role, ignoreCase: true, out var parsed) || !Enum.IsDefined(parsed))
                    return BadRequest("Unknown role");
                role = parsed.ToString();
            }

            var pattern = $"%{term.ToLower().Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_")}%";
            var query = _context.Users.Where(u => !u.IsDeleted
                && (EF.Functions.Like(u.FullName.ToLower(), pattern, "\\") || EF.Functions.Like(u.Email.ToLower(), pattern, "\\")));
            if (role is not null)
                query = query.Where(u => u.Role == role);

            var users = await query
                .OrderBy(u => u.FullName).ThenBy(u => u.Id)
                .Take(UserSearchRequest.MaxResults)
                .Select(u => new UserLookupResponse
                {
                    Id = u.Id,
                    KeycloakId = u.KeycloakId,
                    FullName = u.FullName,
                    Email = u.Email,
                    Avatar = u.AvatarUrl ?? string.Empty,
                    Role = u.Role.ToString()
                })
                .ToListAsync();
            return Ok(users);
        }

        /// <summary>
        /// Issue #152: Keycloak <c>enabled</c> okumasının üst süre sınırı. Exam API → auth-api çağrısı ServiceDefaults'un
        /// 10 sn attempt timeout'una tabi; bütçe bunun altında kalmalı ki yavaş Keycloak lookup'ın tamamını düşürmesin.
        /// </summary>
        private static readonly TimeSpan AccountStatusBudget = TimeSpan.FromSeconds(5);

        /// <summary>Issue #152 review: <c>IncludeAccountStatus=true</c> iken en fazla bu kadar (tekil) id.</summary>
        internal const int MaxAccountStatusLookupIds = 100;

        /// <summary>
        /// Fail-soft: Keycloak erişilemez/yapılandırılmamış ya da bütçe dolduysa okunamayan kullanıcıların
        /// <c>Enabled</c> alanı null kalır; lookup yine 200 döner (ad/e-posta auth DB'den gelir).
        /// </summary>
        private async Task FillAccountStatusAsync(List<UserLookupResponse> users)
        {
            var requestAborted = HttpContext?.RequestAborted ?? CancellationToken.None;
            using var budget = CancellationTokenSource.CreateLinkedTokenSource(requestAborted);
            budget.CancelAfter(AccountStatusBudget);

            try
            {
                var keycloakIds = users.Select(u => u.KeycloakId).Where(id => !string.IsNullOrWhiteSpace(id)).ToList();
                var statuses = await _keycloakService.GetUsersEnabledAsync(keycloakIds, budget.Token);
                foreach (var user in users)
                {
                    if (!string.IsNullOrWhiteSpace(user.KeycloakId) && statuses.TryGetValue(user.KeycloakId, out var enabled))
                    {
                        user.Enabled = enabled;
                    }
                }

                var unknown = users.Count(u => u.Enabled is null);
                if (unknown > 0)
                {
                    _logger.LogWarning("[users/lookup] {Unknown}/{Total} kullanıcının Keycloak hesap durumu okunamadı; Enabled=null döndü.",
                        unknown, users.Count);
                }
            }
            catch (Exception ex) when (ex is KeycloakException or HttpRequestException or Polly.ExecutionRejectedException
                                       || (ex is OperationCanceledException && !requestAborted.IsCancellationRequested))
            {
                _logger.LogWarning(ex, "[users/lookup] Keycloak hesap durumu okunamadı; {Count} kullanıcı için Enabled=null.", users.Count);
            }
        }







        [Authorize]
        [HttpPost("logout")]
        public async Task<IActionResult> Logout()
        {
            var userId = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (string.IsNullOrEmpty(userId))
                return Unauthorized();

            await _keycloakService.LogoutAsync(userId);

            Response.Cookies.Delete("refresh_token");

            return NoContent();
        }


        /// <summary>
        /// Issue #1372: ends only THIS login (the token's Keycloak session), not every login of the user like
        /// <c>logout</c>. Used when a student's login was replaced by a newer one, or refused because a test is going on on
        /// the other device: signing out there must not end the other device's login. Always 204.
        /// </summary>
        [Authorize]
        [HttpPost("logout-session")]
        public async Task<IActionResult> LogoutSession()
        {
            var userId = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            var sessionId = User.FindFirst("sid")?.Value ?? User.FindFirst(ClaimTypes.Sid)?.Value;
            if (string.IsNullOrEmpty(userId))
                return Unauthorized();

            if (!string.IsNullOrEmpty(sessionId))
            {
                try
                {
                    await _keycloakService.EndUserSessionAsync(userId, sessionId, HttpContext.RequestAborted);
                }
                catch (Exception ex) when (ex is KeycloakException or HttpRequestException or TaskCanceledException)
                {
                    _logger.LogWarning(ex, "Logout of one session failed");
                }
            }
            Response.Cookies.Delete("refresh_token");
            return NoContent();
        }

        [HttpPost("login")]
        [EnableRateLimiting(AuthRateLimiting.AuthAttemptsPolicy)]
        public async Task<IActionResult> Login(LoginDto request)
        {
            TokenResponseDto tokenDto;
            try
            {
                tokenDto = await _keycloakService.LoginAsync(request.Email, request.Password, HttpContext.RequestAborted);
            }
            catch (KeycloakException ex)
            {
                // Login denemesi Keycloak seviyesinde reddedildi (kötü kimlik bilgisi vb.) — henüz
                // bir sub'a erişimimiz yok. Issue #100: doğrulanmamış e-posta KeycloakUserId'ye
                // YAZILMAZ (başkasının e-postası "kimlik" gibi kalıcılaşmasın); ayrı AttemptedIdentifier
                // alanında taşınır. Şifre/token event'e YAZILMAZ.
                await TryWriteLoginAttemptedEventAsync(
                    keycloakUserId: null,
                    role: "Unknown",
                    success: false,
                    attemptedIdentifier: NormalizeAttemptedIdentifier(request.Email));

                // Issue #231: istemciye yalnızca genel mesaj; Keycloak ayrıntısı log'da kalır.
                // Sınıflandırılmamış hatalar global handler'a (log + gövdesinde stack olmayan 500) bırakılır.
                var failure = KeycloakTokenFailureResult(ex, "login", "auth.login.invalidCredentials");
                if (failure is null)
                {
                    throw;
                }
                return failure;
            }

            var handler = new JwtSecurityTokenHandler();
            var jwt = handler.ReadJwtToken(tokenDto.AccessToken); // token string’i buraya
            // Issue #438: veli tarafından açılan çocuk hesabında e-posta YOK — "email" claim'i zorunlu okunmaz.
            var sub = jwt.Claims.First(c => c.Type == "sub").Value;

            var realm_access = jwt.Claims.FirstOrDefault(c => c.Type == "realm_access")?.Value;
            List<string> roles = new List<string>();
            if (!string.IsNullOrEmpty(realm_access))
            {
                var realmAccess = JsonSerializer.Deserialize<RealmAccess>(realm_access);
                if (realmAccess != null && realmAccess.roles != null)
                {
                    roles = realmAccess.roles.Where(role =>
                        {
                            return !string.IsNullOrEmpty(role) && // Boş isimli rolleri hariç tut
                            (_keycloakSettings.ExcludedRoles == null || !_keycloakSettings.ExcludedRoles.Contains(role)) && // Konfigürasyonda belirtilen rolleri hariç tut
                            !role.StartsWith("default-roles") && // Default role gruplarını hariç tut
                            !role.Contains("uma_"); // UMA authorization rollerini hariç tut
                        })
                        .ToList();
                }
            }

            await TryWriteLoginAttemptedEventAsync(
                keycloakUserId: sub,
                role: PickAppRole(roles) ?? roles.FirstOrDefault() ?? "Unknown",
                success: true);

            // return Content(content, "application/json");
            var loginResponseDto = new LoginResponseDto
            {
                Token = tokenDto.AccessToken,
                Roles = roles
            };

            return Ok(loginResponseDto);
        }

        [HttpPost("refresh-token")]
        public async Task<IActionResult> RefreshToken()
        {
            // 1. Refresh token'ı cookie'den al
            var refreshToken = Request.Cookies["refresh_token"];
            if (string.IsNullOrWhiteSpace(refreshToken))
                return Unauthorized(new { message = _localizer["auth.refresh.invalidToken"].Value });

            // 2. Keycloak token endpoint'ine isteği hazırla
            TokenResponseDto tokenData;
            try
            {
                tokenData = await _keycloakService.RefreshTokenAsync(refreshToken, HttpContext.RequestAborted);
            }
            catch (KeycloakException ex)
            {
                // Süresi dolmuş/iptal edilmiş refresh token → 401, Keycloak erişilemez → 503 (#231 review).
                var failure = KeycloakTokenFailureResult(ex, "refresh token", "auth.refresh.invalidToken");
                if (failure is null)
                {
                    throw;
                }
                return failure;
            }
            // 3. Yeni refresh token varsa, cookie’yi güncelle
            if (!string.IsNullOrEmpty(tokenData.RefreshToken))
            {
                Response.Cookies.Append("refresh_token", tokenData.RefreshToken, new CookieOptions
                {
                    HttpOnly = true,
                    Secure = true,
                    SameSite = SameSiteMode.Strict,
                    MaxAge = TimeSpan.FromSeconds(tokenData.RefreshExpiresIn),
                    Path = "/"
                });
            }
            // 4. Access token'ı UI’a dön
            return Ok(new
            {
                accessToken = tokenData.AccessToken,
                expiresIn = tokenData.ExpiresIn
            });
        }


        /// <summary>
        /// Issue #1380: tablet app token refresh. The refresh token comes in the body (the app stores it natively)
        /// and the rotated one goes back in the body; no cookies. 401 when Keycloak rejects it (expired / revoked).
        /// Own generous per-IP limit (<see cref="AuthRateLimiting.AppTokenPolicy"/>): a classroom of tablets shares one NAT IP.
        /// </summary>
        [HttpPost("app/refresh-token")]
        [EnableRateLimiting(AuthRateLimiting.AppTokenPolicy)]
        public async Task<IActionResult> RefreshAppToken(AppRefreshTokenDto dto)
        {
            TokenResponseDto tokenData;
            try
            {
                tokenData = await _keycloakService.RefreshTokenAsync(dto.RefreshToken, HttpContext.RequestAborted);
            }
            catch (KeycloakException ex)
            {
                var failure = KeycloakTokenFailureResult(ex, "app refresh token", "auth.refresh.invalidToken");
                if (failure is null)
                {
                    throw;
                }
                return failure;
            }

            return Ok(new
            {
                accessToken = tokenData.AccessToken,
                expiresIn = tokenData.ExpiresIn,
                // Keycloak may keep the same refresh token (no rotation); the app then keeps its current one.
                refreshToken = string.IsNullOrEmpty(tokenData.RefreshToken) ? dto.RefreshToken : tokenData.RefreshToken,
                refreshExpiresIn = tokenData.RefreshExpiresIn
            });
        }

        /// <summary>
        /// Issue #1380: tablet app logout. Revokes the app's refresh / offline token at Keycloak (an offline session
        /// outlives the admin "log out user" call). Always 204: the app clears its storage regardless.
        /// </summary>
        [HttpPost("app/logout")]
        [EnableRateLimiting(AuthRateLimiting.AppTokenPolicy)]
        public async Task<IActionResult> LogoutApp(AppRefreshTokenDto dto)
        {
            try
            {
                await _keycloakService.RevokeRefreshTokenAsync(dto.RefreshToken, HttpContext.RequestAborted);
            }
            catch (Exception ex) when (ex is KeycloakException or HttpRequestException or TaskCanceledException)
            {
                _logger.LogWarning(ex, "App logout: token revocation failed");
            }
            return NoContent();
        }

        /// <summary>
        /// Issue #1464: tablet app sign-in on the app's own screen (username or email + password). Keycloak password grant
        /// with an offline token, students only (same rules as the app code exchange of #1380). Own per-IP limit
        /// (<see cref="AuthRateLimiting.AppLoginPolicy"/>): a classroom signs in at once from one NAT IP.
        /// </summary>
        [HttpPost("app/login")]
        [EnableRateLimiting(AuthRateLimiting.AppLoginPolicy)]
        public async Task<IActionResult> LoginApp(AppLoginDto dto)
        {
            TokenResponseDto tokenDto;
            try
            {
                tokenDto = await _keycloakService.LoginAppAsync(dto.Username.Trim(), dto.Password, HttpContext.RequestAborted);
            }
            catch (KeycloakException ex)
            {
                // Same as the web login: the attempted identifier goes to its own field, never the password.
                await TryWriteLoginAttemptedEventAsync(
                    keycloakUserId: null,
                    role: "Unknown",
                    success: false,
                    attemptedIdentifier: NormalizeAttemptedIdentifier(dto.Username));

                var failure = KeycloakTokenFailureResult(ex, "app login", "auth.login.invalidCredentials");
                if (failure is null)
                {
                    throw;
                }
                return failure;
            }

            return await CompleteAppLoginAsync(tokenDto);
        }

        /// <summary>
        /// Issue #1380 / #1464: finishes a tablet app sign-in (code exchange or password). The app is for students only,
        /// enforced here and not just in the app: otherwise any role could obtain a long-lived offline token through it;
        /// a non-student's token is revoked at once. The refresh token goes back in the body (the app keeps it in native
        /// storage; a cross-origin WebView never sends cookies).
        /// </summary>
        private async Task<IActionResult> CompleteAppLoginAsync(TokenResponseDto tokenDto)
        {
            var jwt = new JwtSecurityTokenHandler().ReadJwtToken(tokenDto.AccessToken);
            var sub = jwt.Claims.First(c => c.Type == "sub").Value;
            var roles = ReadAppRoles(jwt);

            if (!IsAppStudent(roles))
            {
                try
                {
                    await _keycloakService.RevokeRefreshTokenAsync(tokenDto.RefreshToken, HttpContext.RequestAborted);
                }
                catch (Exception ex) when (ex is KeycloakException or HttpRequestException or TaskCanceledException)
                {
                    _logger.LogWarning(ex, "App login of a non-student: token revocation failed");
                }
                return StatusCode(StatusCodes.Status403Forbidden, new { code = AppStudentsOnlyCode });
            }

            await EnsureLocalUserAsync(jwt, roles);
            await TryWriteLoginAttemptedEventAsync(
                keycloakUserId: sub,
                role: PickAppRole(roles) ?? roles.FirstOrDefault() ?? "Unknown",
                success: true);

            return Ok(new AppTokenResponseDto
            {
                Token = tokenDto.AccessToken,
                Roles = roles,
                RefreshToken = tokenDto.RefreshToken,
                RefreshExpiresIn = tokenDto.RefreshExpiresIn
            });
        }

        /// <summary>Realm roles of the token without default / UMA / configured-excluded roles (same filter as login).</summary>
        private List<string> ReadAppRoles(JwtSecurityToken jwt)
        {
            var realmAccessJson = jwt.Claims.FirstOrDefault(c => c.Type == "realm_access")?.Value;
            if (string.IsNullOrEmpty(realmAccessJson))
            {
                return [];
            }
            var realmAccess = JsonSerializer.Deserialize<RealmAccess>(realmAccessJson);
            return (realmAccess?.roles ?? [])
                .Where(role => !string.IsNullOrEmpty(role)
                    && (_keycloakSettings.ExcludedRoles == null || !_keycloakSettings.ExcludedRoles.Contains(role))
                    && !role.StartsWith("default-roles")
                    && !role.Contains("uma_"))
                .ToList();
        }

        [HttpPost("exchange")]
        [EnableRateLimiting(AuthRateLimiting.AuthAttemptsPolicy)]
        public async Task<IActionResult> EchangeCode(CodeDto dto)
        {
            // Issue #1380: a redirect URI in the body marks a native tablet app login; only exact allowlisted values.
            var isAppLogin = !string.IsNullOrEmpty(dto.RedirectUri);
            if (isAppLogin && !_keycloakSettings.AppRedirectUris.Contains(dto.RedirectUri!, StringComparer.Ordinal))
            {
                return BadRequest(new { message = _localizer["auth.exchange.invalidCode"].Value });
            }

            TokenResponseDto tokenDto;
            try
            {
                tokenDto = isAppLogin
                    ? await _keycloakService.ExchangeAppTokenAsync(dto.Code, dto.CodeVerifier, dto.RedirectUri!, HttpContext.RequestAborted)
                    : await _keycloakService.ExchangeTokenAsync(dto.Code, dto.CodeVerifier, HttpContext.RequestAborted);
            }
            catch (KeycloakException ex)
            {
                // Authorization code exchange'i başarısız oldu — henüz bir sub'a erişimimiz yok
                // (code tek kullanımlık/kısa ömürlü, kimlik belirleyici olarak taşınmaz).
                await TryWriteLoginAttemptedEventAsync(
                    keycloakUserId: null,
                    role: "Unknown",
                    success: false);

                var failure = KeycloakTokenFailureResult(ex, "code exchange", "auth.exchange.invalidCode");
                if (failure is null)
                {
                    throw;
                }
                return failure;
            }

            if (isAppLogin)
            {
                return await CompleteAppLoginAsync(tokenDto);
            }

            var handler = new JwtSecurityTokenHandler();
            var jwt = handler.ReadJwtToken(tokenDto.AccessToken); // token string’i buraya
            // Issue #438: veli tarafından açılan çocuk hesabında e-posta YOK — "email" claim'i zorunlu okunmaz.
            var sub = jwt.Claims.First(c => c.Type == "sub").Value;

            var realm_access = jwt.Claims.FirstOrDefault(c => c.Type == "realm_access")?.Value;
            List<string> roles = new List<string>();
            if (!string.IsNullOrEmpty(realm_access))
            {
                var realmAccess = JsonSerializer.Deserialize<RealmAccess>(realm_access);
                if (realmAccess != null && realmAccess.roles != null)
                {
                    roles = realmAccess.roles.Where(role =>
                        {
                            return !string.IsNullOrEmpty(role) && // Boş isimli rolleri hariç tut
                            (_keycloakSettings.ExcludedRoles == null || !_keycloakSettings.ExcludedRoles.Contains(role)) && // Konfigürasyonda belirtilen rolleri hariç tut
                            !role.StartsWith("default-roles") && // Default role gruplarını hariç tut
                            !role.Contains("uma_"); // UMA authorization rollerini hariç tut
                        })
                        .ToList();
                }
            }

            // Provision our local Users row on first login (Keycloak-native
            // registration is the only sign-up path, #1009). Also keeps the
            // stored role in sync once the user picks one via profile completion.
            await EnsureLocalUserAsync(jwt, roles);

            await TryWriteLoginAttemptedEventAsync(
                keycloakUserId: sub,
                role: PickAppRole(roles) ?? roles.FirstOrDefault() ?? "Unknown",
                success: true);

            Response.Cookies.Append("refresh_token", tokenDto.RefreshToken, new CookieOptions
            {
                HttpOnly = true,
                Secure = true,
                SameSite = SameSiteMode.Strict,
                MaxAge = TimeSpan.FromSeconds(tokenDto.RefreshExpiresIn),
                Path = "/"
            });

            var loginResponseDto = new LoginResponseDto
            {
                Token = tokenDto.AccessToken,
                Roles = roles
            };

            return Ok(loginResponseDto);
        }

        /// <summary>
        /// Ensures a local <c>Users</c> row exists for the authenticated Keycloak
        /// subject and its stored role tracks the realm role once assigned.
        /// </summary>
        private async Task EnsureLocalUserAsync(JwtSecurityToken jwt, List<string> appRoles)
        {
            var sub = jwt.Claims.First(c => c.Type == "sub").Value;
            var email = jwt.Claims.FirstOrDefault(c => c.Type == "email")?.Value ?? string.Empty;
            var fullName = jwt.Claims.FirstOrDefault(c => c.Type == "name")?.Value
                ?? $"{jwt.Claims.FirstOrDefault(c => c.Type == "given_name")?.Value} {jwt.Claims.FirstOrDefault(c => c.Type == "family_name")?.Value}".Trim();
            if (string.IsNullOrWhiteSpace(fullName)) fullName = email;

            // The app role (Student/Teacher/Parent) — empty until profile completion assigns it.
            // Admin bilinçli olarak Users.Role'e yazılmaz (bkz. PickStoredAppRole).
            var appRole = PickStoredAppRole(appRoles) ?? string.Empty;

            var user = await _context.Users.FirstOrDefaultAsync(u => u.KeycloakId == sub);
            if (user == null)
            {
                _context.Users.Add(new User
                {
                    KeycloakId = sub,
                    Email = email,
                    FullName = fullName,
                    Role = appRole,
                    // issue #277 review (item 3): auth-api'nin KENDİ doğrudan yazımı da
                    // RoleUpdatedAtUtc'yi damgalar — UserRoleChangedConsumer'ın tazelik
                    // karşılaştırması (event'ten önce mi sonra mı) bu satırı da hesaba katsın,
                    // gecikmiş/tekrarlanmış bir event bu daha yeni senkronu geri almasın.
                    RoleUpdatedAtUtc = string.IsNullOrEmpty(appRole) ? null : DateTime.UtcNow
                });
                await _context.SaveChangesAsync();
                return;
            }

            if (!string.IsNullOrEmpty(appRole) && !string.Equals(user.Role, appRole, StringComparison.OrdinalIgnoreCase))
            {
                user.Role = appRole;
                user.RoleUpdatedAtUtc = DateTime.UtcNow;
                await _context.SaveChangesAsync();
            }
        }

        /// <summary>
        /// Allows an already-authenticated (Keycloak SSO) user with no app role yet
        /// to pick one (Student/Teacher/Parent) and have it persisted both locally
        /// and on their Keycloak realm role mapping. Operates only on the caller's
        /// own identity (sub claim) — never accepts a target user id.
        /// </summary>
        [Authorize]
        [HttpPost("complete-profile")]
        public async Task<IActionResult> CompleteProfile([FromBody] CompleteProfileDto request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.Role) ||
                !AllowedAppRoles.Contains(request.Role, StringComparer.OrdinalIgnoreCase))
            {
                return BadRequest("Role must be one of: Student, Teacher, Parent.");
            }

            var sub = User.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(sub))
                return Unauthorized();

            // !IsDeleted filter mirrors GetUserProfile's lookup — a deactivated account
            // must not be able to self-grant a Keycloak role while its JWT is still valid.
            var user = await _context.Users.FirstOrDefaultAsync(u => u.KeycloakId == sub && !u.IsDeleted);
            if (user == null)
            {
                // Should have been provisioned at /exchange login time (or the account was
                // soft-deleted). Distinct from "role already set" (409 below) so the
                // frontend/ops can tell a genuinely broken/missing profile apart from an
                // already-completed one instead of both looking like "already done".
                return NotFound("No local user profile found for this account. Please log in again.");
            }

            // Optimization/UX check only — NOT the concurrency safety boundary. Two
            // concurrent requests can both pass this check before either writes; the
            // ExecuteUpdateAsync below is what actually enforces "only once".
            if (!string.IsNullOrEmpty(user.Role))
            {
                return Conflict("Role is already set for this account.");
            }

            // Normalize to the canonical casing used elsewhere (Student/Teacher/Parent).
            var role = AllowedAppRoles.First(r => r.Equals(request.Role, StringComparison.OrdinalIgnoreCase));

            try
            {
                // Keycloak call happens first, deliberately. SetRoleAsync is now exclusive
                // (it removes any existing app-role mapping before adding the new one), so
                // even if two concurrent requests both reach this line — one with "Teacher",
                // one with "Student" — Keycloak can never end up with both roles stacked;
                // whichever call's POST lands last simply leaves the user with exactly one
                // app role. If this call fails, we bail out here without touching the local
                // DB, so we never report 200 while Keycloak didn't actually get the role.
                await _keycloakService.SetRoleAsync(user.KeycloakId, role);
            }
            catch (KeycloakException ex)
            {
                // Keycloak ayrıntısı (hata gövdesi, kullanıcı id) istemciye değil log'a (#231 review).
                _logger.LogWarning(ex, "complete-profile: Keycloak rol ataması başarısız (sub={Sub}, role={Role})", sub, role);
                return StatusCode(StatusCodes.Status502BadGateway,
                    new { message = _localizer["auth.completeProfile.roleAssignmentFailed"].Value });
            }

            // This single conditional UPDATE is the real one-time guard for the *local*
            // DB: it only affects a row if Role is still empty at write time, so exactly
            // one concurrent request's local write wins (no read-then-write gap). If we
            // lose this race (0 rows affected), another request already completed the
            // profile locally first; Keycloak still ends up correct (exclusive, single
            // role) either way, so we treat this the same as "already set".
            // issue #277 review (item 3): RoleUpdatedAtUtc de damgalanır — UserRoleChangedConsumer'ın
            // tazelik karşılaştırması bu doğrudan yazımı da hesaba katsın (bkz. EnsureLocalUserAsync).
            var affected = await _context.Users
                .Where(u => u.KeycloakId == sub && (u.Role == null || u.Role == ""))
                .ExecuteUpdateAsync(s => s
                    .SetProperty(u => u.Role, role)
                    .SetProperty(u => u.RoleUpdatedAtUtc, DateTime.UtcNow)
                    .SetProperty(u => u.UpdateTime, DateTime.UtcNow));

            if (affected == 0)
            {
                return Conflict("Role is already set for this account.");
            }

            var profile = await GetUserProfile(sub);
            return Ok(profile);
        }

        /// <summary>
        /// Oturum sahibinin dil tercihini günceller (issue #181). Sadece çağıranın kendi
        /// kimliği (sub claim) üzerinde çalışır — hedef kullanıcı id'si kabul edilmez.
        /// Değer normalize edilir ("tr-TR" → "tr"); desteklenmeyen dil 400 döner.
        /// </summary>
        [Authorize]
        [HttpPut("me/locale")]
        [ProducesResponseType(typeof(UserProfileDto), StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        [ProducesResponseType(StatusCodes.Status404NotFound)]
        public async Task<IActionResult> UpdatePreferredLocale([FromBody] UpdatePreferredLocaleRequest request)
        {
            if (request == null || string.IsNullOrWhiteSpace(request.PreferredLocale))
            {
                return Problem(
                    title: "Invalid locale",
                    detail: "preferredLocale is required.",
                    statusCode: StatusCodes.Status400BadRequest);
            }

            if (!SupportedLocales.TryNormalize(request.PreferredLocale, out var locale))
            {
                return Problem(
                    title: "Unsupported locale",
                    detail: $"preferredLocale must be one of: {string.Join(", ", SupportedLocales.All)}.",
                    statusCode: StatusCodes.Status400BadRequest);
            }

            var sub = User.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(sub))
                return Unauthorized();

            // !IsDeleted filtresi GetUserProfile ile aynı — pasifleştirilmiş bir hesap,
            // JWT'si hâlâ geçerliyken bile profilini değiştirememeli.
            var user = await _context.Users.FirstOrDefaultAsync(u => u.KeycloakId == sub && !u.IsDeleted);
            if (user == null)
            {
                return Problem(
                    title: "Profile not found",
                    detail: "No local user profile found for this account.",
                    statusCode: StatusCodes.Status404NotFound);
            }

            if (!string.Equals(user.PreferredLocale, locale, StringComparison.Ordinal))
            {
                user.PreferredLocale = locale;

                // Issue #185: BadgeService'e senkron çağrı yapılmaz — hedef kullanıcının yeni
                // dili outbox üzerinden taşınır. Değer gerçekten değiştiğinde YAZILIR (no-op'ta
                // gürültü event'i olmasın diye). Aynı SaveChanges ile user satırıyla atomik.
                _context.OutboxMessages.Add(new OutboxMessage
                {
                    Type = OutboxEventRegistry.NameFor<UserPreferredLocaleChangedEvent>(),
                    Content = JsonSerializer.Serialize(new UserPreferredLocaleChangedEvent
                    {
                        UserId = user.Id,
                        KeycloakId = user.KeycloakId,
                        PreferredLocale = locale,
                        ChangedAtUtc = DateTime.UtcNow
                    })
                });

                await _context.SaveChangesAsync();
            }

            var profile = await GetUserProfile(sub);
            return Ok(profile);
        }

        private static readonly string[] AllowedAppRoles = { "Student", "Teacher", "Parent" };

        // Uygulama rolü önceliği. Realm'de ek yetki rolleri (örn. QuestionTrainer) de bulunabilir ve
        // Keycloak'un realm_access.roles sırası garanti değildir — "ilk rol" yerine bu liste kullanılır.
        private static readonly string[] AppRolePriority = { "Admin", "Teacher", "Student", "Parent" };

        /// <summary>
        /// Rol listesinden uygulama rolünü öncelik sırasıyla (Admin &gt; Teacher &gt; Student &gt; Parent,
        /// büyük/küçük harf duyarsız) seçer; kanonik yazımı döner. Uygulama rolü yoksa <c>null</c>.
        /// Login audit (<c>LoginAttemptedEvent.Role</c>) için kullanılır.
        /// </summary>
        internal static string? PickAppRole(IEnumerable<string> roles) => PickByPriority(roles, AppRolePriority);

        /// <summary>
        /// <see cref="PickAppRole"/> ile aynı, ama Admin hariç — <c>Users.Role</c>'e yazılabilecek rol
        /// (Teacher &gt; Student &gt; Parent). Admin bugün yerel Users satırına yazılmaz; bu davranış korunur.
        /// </summary>
        internal static string? PickStoredAppRole(IEnumerable<string> roles) =>
            PickByPriority(roles, AppRolePriority.Where(r => r != "Admin"));

        private static string? PickByPriority(IEnumerable<string> roles, IEnumerable<string> priority)
        {
            var set = new HashSet<string>(roles.Where(r => !string.IsNullOrEmpty(r)), StringComparer.OrdinalIgnoreCase);
            return priority.FirstOrDefault(set.Contains);
        }

        // Issue #240: realm rol kataloğu (Admin, exam-service dahil) anonim erişime kapalı. Kayıt formu
        // artık bu uca değil sabit uygulama rollerine (Student/Teacher/Parent) dayanıyor; başka çağıran yok.
        [Authorize(Roles = "Admin")]
        [HttpGet("roles")]
        public async Task<IActionResult> GetRoles()
        {
            // Hata yolu global handler'a bırakılır (#231 review): exception log'lanır, istemciye
            // Keycloak host/URL/mesaj içermeyen ProblemDetails gider (erişilemezse 503, diğerleri 500).
            _logger.LogDebug("GetRoles: realm rolleri Keycloak'tan okunuyor");
            var roles = await _keycloakService.GetRealmRolesAsync();
            _logger.LogDebug("GetRoles: {Count} rol bulundu", roles?.Count ?? 0);
            return Ok(roles);
        }

        /// <summary>
        /// Login denemesi (başarılı/başarısız) sonucunu outbox'a yazar (issue #84). Response'u
        /// bloklamaz/geciktirmez: aynı DbContext/transaction içinde ekleyip <c>SaveChangesAsync</c>
        /// çağırmak yeterli — asıl RabbitMQ publish'ini ayrı bir process olan
        /// <c>identity-outbox-publisher</c> yapar. Şifre/token gibi hassas veri taşınmaz; sadece
        /// sub/role/zaman/sonuç; başarısız login'de ek olarak doğrulanmamış tanımlayıcı
        /// (<see cref="LoginAttemptedEvent.AttemptedIdentifier"/>, issue #100).
        /// </summary>
        private async Task WriteLoginAttemptedEventAsync(string? keycloakUserId, string role, bool success, string? attemptedIdentifier)
        {
            var outboxId = Guid.NewGuid();
            var @event = new LoginAttemptedEvent
            {
                EventId = outboxId,
                KeycloakUserId = keycloakUserId,
                AttemptedIdentifier = attemptedIdentifier,
                Role = role,
                OccurredAtUtc = DateTime.UtcNow,
                Success = success
            };

            _context.OutboxMessages.Add(new OutboxMessage
            {
                Id = outboxId,
                Type = OutboxEventRegistry.NameFor<LoginAttemptedEvent>(),
                Content = JsonSerializer.Serialize(@event)
            });

            await _context.SaveChangesAsync();
        }

        /// <summary>
        /// Keycloak token uç noktası hatasını istemciye güvenli bir yanıta eşler (issue #231):
        /// <c>invalid_grant</c> → 401, Keycloak erişilemez → 503; ikisi de yalnızca <c>{ message }</c>
        /// (yerelleştirilmiş, iç ayrıntı yok). Ayrıntı log'a yazılır. Sınıflandırılmamış hata için
        /// <c>null</c> döner — çağıran rethrow eder ve global handler 500 ProblemDetails üretir.
        /// </summary>
        private IActionResult? KeycloakTokenFailureResult(KeycloakException ex, string operation, string invalidGrantMessageKey)
        {
            switch (ex.Kind)
            {
                case KeycloakFailureKind.InvalidGrant:
                    _logger.LogWarning("Keycloak {Operation} rejected: {Reason}", operation, ex.Message);
                    return StatusCode(StatusCodes.Status401Unauthorized,
                        new { message = _localizer[invalidGrantMessageKey].Value });
                case KeycloakFailureKind.ProviderUnavailable:
                    _logger.LogWarning(ex, "Keycloak {Operation} failed: identity provider unavailable", operation);
                    return StatusCode(StatusCodes.Status503ServiceUnavailable,
                        new { message = _localizer["auth.login.providerUnavailable"].Value });
                default:
                    return null;
            }
        }

        /// <summary>
        /// Wraps <see cref="WriteLoginAttemptedEventAsync"/> so a transient outbox-write
        /// failure never breaks the login response: a caller whose Keycloak authentication
        /// already succeeded (or failed) must still get that result, not an unrelated 500
        /// from the audit side-effect.
        /// </summary>
        private async Task TryWriteLoginAttemptedEventAsync(string? keycloakUserId, string role, bool success, string? attemptedIdentifier = null)
        {
            try
            {
                await WriteLoginAttemptedEventAsync(keycloakUserId, role, success, attemptedIdentifier);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Login outbox event yazılamadı (sub={Sub}, success={Success}); login akışı bloklanmadı.", keycloakUserId, success);
            }
        }

        /// <summary>
        /// Başarısız login'de girilen tanımlayıcıyı trim'ler ve <see cref="AttemptedIdentifierMaxLength"/>'e
        /// kırpar. Boş girdi → null.
        /// </summary>
        private static string? NormalizeAttemptedIdentifier(string? value)
        {
            if (string.IsNullOrWhiteSpace(value))
                return null;
            var trimmed = value.Trim();
            return trimmed.Length <= AttemptedIdentifierMaxLength ? trimmed : trimmed[..AttemptedIdentifierMaxLength];
        }

        private async Task<UserProfileDto> GetUserProfile(string sub)
        {
            var user = await _context.Users
                                .Where(u => !u.IsDeleted)
                                .FirstOrDefaultAsync(u => u.KeycloakId == sub);

            if (user == null)
                return null;

            return new UserProfileDto
            {
                Avatar = user.AvatarUrl ?? string.Empty,
                Email = user.Email,
                Role = user.Role.ToString(),
                FullName = user.FullName,
                Id = user.Id,
                KeycloakId = sub,
                // Eski satırlarda kolon default'u "tr"; yine de boş/bozuk değeri
                // varsayılana indirgeyerek tüketicilere hep geçerli bir dil kodu veriyoruz.
                PreferredLocale = SupportedLocales.Normalize(user.PreferredLocale)
            };
        }
    }
}
