import { APP_TARGET } from './app-target';
import { AppTarget } from './app-target.model';

/** Paths served by the gateway that the tablet app must call on the API origin (issue #1379). */
const GATEWAY_PATH_PREFIXES = ['/api/', '/hub/', '/img/'] as const;

/** In-app login entry of the tablet build; the real login flow comes with #1380. */
export const TABLET_LOGIN_PATH = '/tablet-login';

export function isTabletApp(target: AppTarget = APP_TARGET): boolean {
  return target.kind === 'tablet';
}

/** Is this a root-relative gateway path (`/api/…`, `/hub/…`, `/img/…`)? */
export function isGatewayPath(url: string): boolean {
  return GATEWAY_PATH_PREFIXES.some((prefix) => url.startsWith(prefix));
}

/**
 * Absolute URL for a gateway path in the tablet build; unchanged on the web (same origin) and for
 * anything that is not a root-relative gateway path (absolute URLs, `data:`, `blob:`, app assets).
 */
export function gatewayUrl(url: string, target: AppTarget = APP_TARGET): string {
  return target.apiOrigin && isGatewayPath(url) ? target.apiOrigin + url : url;
}

/** Where an anonymous user goes to log in (`returnUrl` is an in-app path). */
export function loginUrl(returnUrl?: string, target: AppTarget = APP_TARGET): string {
  const base = isTabletApp(target) ? TABLET_LOGIN_PATH : '/app/login';
  return returnUrl ? `${base}?returnUrl=${encodeURIComponent(returnUrl)}` : base;
}

