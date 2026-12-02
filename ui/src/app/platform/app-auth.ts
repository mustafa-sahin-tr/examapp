import { AppTarget } from './app-target.model';

/**
 * Tablet app login (issue #1380): the app opens Keycloak in the system browser (SFSafariViewController /
 * Custom Tabs) with its own PKCE + state and gets the code back on this custom-scheme redirect. The value must be
 * listed in auth-api `Keycloak:AppRedirectUris` and in the Keycloak client's redirect URIs, and its scheme is
 * registered natively (iOS `CFBundleURLTypes`, Android intent filter).
 */
export const APP_REDIRECT_URI = 'com.mtafasahin.hedefokul:/oauth/callback';

const REALM = 'exam-realm';
const CLIENT_ID = 'exam-client';

/** 43-char base64url, the same shape auth-ui uses for `state` and the PKCE verifier (RFC 7636 §4.1). */
export const STATE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

/** S256 challenge. The app WebView origin (`capacitor://localhost`, `https://localhost`) is a secure context. */
export async function computeCodeChallenge(codeVerifier: string): Promise<string> {
  if (!CODE_VERIFIER_PATTERN.test(codeVerifier)) {
    throw new Error('Invalid PKCE code_verifier');
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  return base64UrlEncode(new Uint8Array(digest));
}

export interface AuthorizeParams {
  state: string;
  codeChallenge: string;
  locale?: string | null;
}

/**
 * Keycloak authorization URL on the API origin. `offline_access` makes the refresh token an offline token: it
 * survives the 30-minute SSO idle timeout, so the session outlives app restarts (idle limit: the realm's offline
 * session idle timeout, capped by the offline session max lifespan).
 */
export function authorizeUrl(target: AppTarget, params: AuthorizeParams): string {
  const query = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: APP_REDIRECT_URI,
    response_type: 'code',
    scope: 'openid offline_access',
    state: params.state,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
    // Always show the login form: an app that claims our custom scheme cannot get a code silently from the
    // browser's Keycloak SSO session (#1380 security review).
    prompt: 'login',
  });
  if (params.locale && /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})?$/.test(params.locale)) {
    query.set('ui_locales', params.locale);
  }
  return `${target.apiOrigin}/realms/${REALM}/protocol/openid-connect/auth?${query.toString()}`;
}

/** Callback values from the redirect URL; `null` when the URL is not our redirect URI. */
export interface AppCallback {
  code: string | null;
  state: string | null;
  error: string | null;
}

export function parseAppCallback(url: string): AppCallback | null {
  if (!url.startsWith(APP_REDIRECT_URI)) {
    return null;
  }
  const rest = url.slice(APP_REDIRECT_URI.length);
  if (rest !== '' && !rest.startsWith('?') && !rest.startsWith('#')) {
    return null;
  }
  const query = new URLSearchParams(rest.replace(/^[?#]/, '').split('#')[0]);
  return { code: query.get('code'), state: query.get('state'), error: query.get('error') };
}

/** Only same-app relative paths survive as a post-login target (no `//host`, no scheme). */
export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return null;
  }
  return value.length <= 512 ? value : null;
}
