using System.ComponentModel.DataAnnotations;

public class LoginDto
{
    [Required]
    [EmailAddress]
    public string Email { get; set; }

    [Required]
    [MinLength(6)]
    public string Password { get; set; }
}

public class CodeDto
{
    [Required]    
    public string Code { get; set; }

    /// <summary>
    /// Issue #347: login başlatılırken istemcinin ürettiği PKCE <c>code_verifier</c> (RFC 7636 §4.1:
    /// 43-128 karakter, <c>[A-Za-z0-9-._~]</c>). Keycloak token ucuna <c>code_verifier</c> olarak iletilir;
    /// authorization isteğindeki S256 <c>code_challenge</c> ile eşleşmezse Keycloak <c>invalid_grant</c> döner.
    /// Zorunlu: verifier'sız değişim kabul edilmez (PKCE'siz başlatılmış akış tamamlanamaz).
    /// </summary>
    [Required]
    [RegularExpression(CodeVerifierPattern)]
    public string CodeVerifier { get; set; } = string.Empty;

    public const string CodeVerifierPattern = @"^[A-Za-z0-9\-._~]{43,128}$";

    /// <summary>
    /// Issue #1380: the redirect URI the native tablet app used in its authorization request. Empty for the web
    /// (auth-ui) flow, which uses <c>Keycloak:RedirectUri</c>. When set it must exactly match one of
    /// <c>Keycloak:AppRedirectUris</c>; otherwise the exchange is refused with 400.
    /// </summary>
    [MaxLength(256)]
    public string? RedirectUri { get; set; }
}

/// <summary>
/// Issue #1464: tablet app sign-in on the app's own screen. <c>Username</c> is an email or a username (parent-created
/// child accounts have no email, #438), so it is not validated as an email.
/// </summary>
public class AppLoginDto
{
    [Required]
    [MaxLength(256)]
    public string Username { get; set; } = string.Empty;

    [Required]
    [MaxLength(256)]
    public string Password { get; set; } = string.Empty;
}

/// <summary>Issue #1380: tablet app refresh / logout body; the app holds its refresh token in native storage.</summary>
public class AppRefreshTokenDto
{
    [Required]
    [MaxLength(8192)]
    public string RefreshToken { get; set; } = string.Empty;
}

/// <summary>Issue #1380: tablet app token response (refresh token in the body instead of a cookie).</summary>
public class AppTokenResponseDto
{
    public required string Token { get; set; }
    public required List<string> Roles { get; set; }
    public required string RefreshToken { get; set; }
    /// <summary>Seconds; 0 for an offline token (no fixed expiry, idle timeout only).</summary>
    public int RefreshExpiresIn { get; set; }
}
 

 public class UserProfileDto
{
    public int Id { get; set; }
    public string KeycloakId { get; set; }
    public string FullName { get; set; }
    public string Email { get; set; }
    public string Role { get; set; }
    public string Avatar { get; set;}
    public int ProfileId { get; set;}
    /// <summary>Kullanıcının dil tercihi (issue #181): "tr" | "en". Boş dönmez.</summary>
    public string PreferredLocale { get; set; } = ExamApp.Foundation.Localization.SupportedLocales.Default;
    // public string? SchoolName { get; set; } // Student bilgisi
    // public string? Department { get; set; } // opsiyonel
}

public class CompleteProfileDto
{
    [Required]
    public string Role { get; set; } = string.Empty;
}

public class RealmAccess
{
    public required List<string> roles {get;set;}
}

public class LoginResponseDto
{
    public required string Token { get; set; }
    public required List<string> Roles {get;set;}
}