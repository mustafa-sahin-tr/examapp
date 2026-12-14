import { HttpClient } from '@angular/common/http';
import { inject, Injectable, NgZone, signal } from '@angular/core';
import { Router } from '@angular/router';
import { jwtDecode } from 'jwt-decode';
import { firstValueFrom, timeout } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { LocaleService } from '../services/locale.service';
import {
  APP_REDIRECT_URI,
  CODE_VERIFIER_PATTERN,
  STATE_PATTERN,
  authorizeUrl,
  computeCodeChallenge,
  parseAppCallback,
  randomBase64Url,
  safeReturnPath,
} from './app-auth';
import { APP_TARGET } from './app-target';
import { TabletSessionService } from './tablet-session.service';

/** Pending login, kept until the browser comes back (the WebView may be reloaded meanwhile on Android). */
const FLOW_KEY = 'tablet_login_flow';
const FLOW_MAX_AGE_MS = 30 * 60 * 1000;

interface PendingLogin {
  state: string;
  codeVerifier: string;
  returnPath: string | null;
  createdAt: number;
}

interface AppExchangeResponse {
  token: string;
  roles: string[];
  refreshToken: string;
  refreshExpiresIn: number;
}

/** `idle` → login button; `working` → spinner; `failed` → retry; `notStudent` → "use the website". */
export type TabletLoginStatus = 'idle' | 'working' | 'failed' | 'notStudent';

/** The app is for students only (epic #1045). Same priority as auth-ui `pickAppRole`: Admin > Teacher > Student > Parent. */
export function isStudentAccount(roles: readonly string[]): boolean {
  return roles.includes('Student') && !roles.includes('Admin') && !roles.includes('Teacher');
}

function rolesOfToken(token: string): string[] {
  try {
    const roles = jwtDecode<{ realm_access?: { roles?: unknown } }>(token)?.realm_access?.roles;
    return Array.isArray(roles) ? roles.filter((r): r is string => typeof r === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Tablet app login (issue #1380): Keycloak in the system browser + custom-scheme redirect back to the app, PKCE and
 * `state` made here (like auth-ui, #347), code exchanged at auth-api with the app redirect URI. Also restores the
 * session at start-up from the stored refresh token when the WebView lost its `localStorage`.
 */
@Injectable({ providedIn: 'root' })
export class TabletLoginFlowService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly zone = inject(NgZone);
  private readonly authService = inject(AuthService);
  private readonly localeService = inject(LocaleService);
  private readonly session = inject(TabletSessionService);

  readonly status = signal<TabletLoginStatus>('idle');

  /** App initializer: deep-link listener, cold-start launch URL, session restore. */
  async init(): Promise<void> {
    const { App } = await import('@capacitor/app');
    await App.addListener('appUrlOpen', ({ url }) => this.zone.run(() => void this.handleUrl(url)));
    const launch = await App.getLaunchUrl();
    if (launch?.url && parseAppCallback(launch.url)) {
      void this.handleUrl(launch.url);
      return;
    }
    await this.restore();
    // Issue #1452: cold start from a widget opens its screen once the session is back.
    const widgetPath = launch?.url ? widgetLinkPath(launch.url) : null;
    if (widgetPath) {
      void this.router.navigateByUrl(widgetPath);
    }
  }

  /** Opens Keycloak in the system browser. */
  async start(returnPath: string | null): Promise<void> {
    this.status.set('working');
    try {
      const state = randomBase64Url(32);
      const codeVerifier = randomBase64Url(32);
      const codeChallenge = await computeCodeChallenge(codeVerifier);
      const pending: PendingLogin = { state, codeVerifier, returnPath: safeReturnPath(returnPath), createdAt: Date.now() };
      localStorage.setItem(FLOW_KEY, JSON.stringify(pending));
      const url = authorizeUrl(APP_TARGET, { state, codeChallenge, locale: this.localeService.locale() });
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url });
      // The user may close the browser without logging in; let them press the button again.
      const handle = await Browser.addListener('browserFinished', () => {
        void handle.remove();
        this.zone.run(() => {
          if (this.status() === 'working') {
            this.status.set('idle');
          }
        });
      });
    } catch (error) {
      console.error('Tablet login could not start', error);
      this.status.set('failed');
    }
  }

  /** Leaves the "use the website" screen; the server already revoked the non-student's token. */
  dismissNonStudent(): void {
    this.status.set('idle');
  }

  private async handleUrl(url: string): Promise<void> {
    // Issue #1452: a home screen widget opens the app on its screen (`com.mtafasahin.hedefokul://open/today`).
    const widgetPath = widgetLinkPath(url);
    if (widgetPath) {
      void this.router.navigateByUrl(widgetPath);
      return;
    }
    const callback = parseAppCallback(url);
    if (!callback) {
      return;
    }
    this.status.set('working');
    const { Browser } = await import('@capacitor/browser');
    void Browser.close().catch(() => undefined);

    const pending = this.consumePending(callback.state);
    if (!pending || callback.error || !callback.code) {
      this.status.set('failed');
      return;
    }

    try {
      const res = await firstValueFrom(
        this.http
          .post<AppExchangeResponse>('/api/auth/exchange', {
            code: callback.code,
            codeVerifier: pending.codeVerifier,
            redirectUri: APP_REDIRECT_URI,
          })
          .pipe(timeout(15_000)),
      );
      // auth-api already refuses non-students (403, token revoked); this is a second check before anything is stored.
      if (!isStudentAccount(res.roles ?? [])) {
        this.status.set('notStudent');
        return;
      }
      await this.session.setRefreshToken(res.refreshToken);
      this.authService.applyAppSession(res.token);
      this.status.set('idle');
      await this.router.navigateByUrl(pending.returnPath ?? '/dashboard', { replaceUrl: true });
    } catch (error) {
      if ((error as { status?: number })?.status === 403) {
        this.status.set('notStudent');
        return;
      }
      console.error('Tablet login exchange failed', error);
      this.status.set('failed');
    }
  }

  /** Start-up: no access token in the WebView but a stored refresh token → new access token. */
  private async restore(): Promise<void> {
    if (this.authService.getToken()) {
      return;
    }
    try {
      const token = await this.session.refresh();
      if (isStudentAccount(rolesOfToken(token))) {
        this.authService.applyAppSession(token);
      } else {
        await this.session.logout();
      }
    } catch {
      // No stored session (or offline / rejected): the guard sends the student to the login page.
    }
  }

  private consumePending(state: string | null): PendingLogin | null {
    const raw = localStorage.getItem(FLOW_KEY);
    localStorage.removeItem(FLOW_KEY);
    if (!raw || !state || !STATE_PATTERN.test(state)) {
      return null;
    }
    try {
      const p = JSON.parse(raw) as Partial<PendingLogin>;
      if (
        p.state !== state ||
        typeof p.codeVerifier !== 'string' ||
        !CODE_VERIFIER_PATTERN.test(p.codeVerifier) ||
        typeof p.createdAt !== 'number' ||
        Date.now() - p.createdAt > FLOW_MAX_AGE_MS
      ) {
        return null;
      }
      return { state: p.state, codeVerifier: p.codeVerifier, returnPath: safeReturnPath(p.returnPath), createdAt: p.createdAt };
    } catch {
      return null;
    }
  }
}

/** Screens a widget may open; anything else is ignored. */
const WIDGET_PATHS = new Set(['today', 'progress', 'my-week', 'dashboard']);

/** Issue #1452: `com.mtafasahin.hedefokul://open/<path>` → `/<path>` for a known screen, otherwise null. */
export function widgetLinkPath(url: string): string | null {
  const match = /^com\.mtafasahin\.hedefokul:\/\/open\/([a-z-]+)\/?$/.exec(url);
  return match && WIDGET_PATHS.has(match[1]) ? `/${match[1]}` : null;
}
