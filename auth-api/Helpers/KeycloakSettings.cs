public class KeycloakSettings
{

    public string Host { get; set; } = string.Empty;
    public string UserUrl { get; set; } = string.Empty;
    public string TokenUrl { get; set; } = string.Empty;
    public string ClientId { get; set; } = string.Empty;
    public string ClientSecret { get; set; } = string.Empty;
    public string GrantType { get; set; } = "password";
    public string AdminClientId { get; set; } = string.Empty;
    public string AdminClientSecret { get; set; } = string.Empty;
    public string Authority { get; set; } = string.Empty;
    public string Audience { get; set; } = string.Empty;
    public bool RequireHttpsMetadata { get; set; } = false;
    public string RedirectUri { get; set; } = string.Empty;

    /// <summary>
    /// Issue #1380: redirect URIs of the native student tablet app (custom scheme, e.g.
    /// <c>com.mtafasahin.hedefokul:/oauth/callback</c>). A code exchange that names one of these exact values is an
    /// app login: the refresh token is returned in the body (the app keeps it in native storage) instead of the
    /// SameSite=Strict cookie, which a cross-origin WebView never sends. Must also be a redirect URI of the
    /// Keycloak client. Empty: app logins are refused.
    /// </summary>
    public List<string> AppRedirectUris { get; set; } = new();

    /// <summary>Keycloak token revocation endpoint (RFC 7009), relative to <see cref="Host"/>; used by app logout (#1380).</summary>
    public string RevokeUrl { get; set; } = "realms/exam-realm/protocol/openid-connect/revoke";
    public string RealmRolesUrl { get; set; } = string.Empty;
    public string LogoutUrl { get; set; } = string.Empty;

    // Hariç tutulacak sistem rolleri
    public List<string> ExcludedRoles { get; set; } = new List<string>
    {
        "default-roles-exam-realm",
        "uma_authorization",
        "offline_access"
    };
}
