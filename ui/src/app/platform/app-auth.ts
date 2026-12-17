import { AppTarget } from './app-target.model';

/**
 * Tablet app sign-in helpers. Since #1464 the student signs in on the app's own screen (`POST /api/auth/app/login`);
 * the system-browser login of #1380 is gone from the app (auth-api still accepts its code exchange for older builds).
 */

const REALM = 'exam-realm';
const CLIENT_ID = 'exam-client';

const LOCALE_PATTERN = /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})?$/;

/** Website pages the sign-in screen opens in the system browser: password reset (Keycloak) and registration. */
export function accountLinks(target: AppTarget, locale?: string | null): { forgotPassword: string; register: string } {
  const query = new URLSearchParams({ client_id: CLIENT_ID });
  if (locale && LOCALE_PATTERN.test(locale)) {
    query.set('ui_locales', locale);
  }
  return {
    forgotPassword: `${target.apiOrigin}/realms/${REALM}/login-actions/reset-credentials?${query.toString()}`,
    register: `${target.apiOrigin}/register`,
  };
}

/** Only same-app relative paths survive as a post-login target (no `//host`, no scheme). */
export function safeReturnPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return null;
  }
  return value.length <= 512 ? value : null;
}
