import { HttpClient } from '@angular/common/http';
import { inject, Injectable, NgZone, signal } from '@angular/core';
import { Router } from '@angular/router';
import { jwtDecode } from 'jwt-decode';
import { firstValueFrom, timeout } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { safeReturnPath } from './app-auth';
import { TabletSessionService } from './tablet-session.service';

/** `/api/auth/app/login` response. */
interface AppLoginResponse {
  token: string;
  roles: string[];
  refreshToken: string;
  refreshExpiresIn: number;
}

/**
 * `idle` → form; `working` → spinner; `invalid` → wrong username / password; `tooMany` → rate limited; `offline` → no
 * connection; `failed` → anything else; `notStudent` → "use the website".
 */
export type TabletLoginStatus = 'idle' | 'working' | 'invalid' | 'tooMany' | 'offline' | 'failed' | 'notStudent';

/** HTTP error of `/api/auth/app/login` → status shown on the form. */
export function loginFailureStatus(error: unknown): TabletLoginStatus {
  const e = error as { status?: number; name?: string } | null;
  if (e?.name === 'TimeoutError' || e?.status === 0) return 'offline';
  switch (e?.status) {
    case 400:
    case 401:
      return 'invalid';
    case 403:
      return 'notStudent';
    case 429:
      return 'tooMany';
    default:
      return 'failed';
  }
}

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
 * Tablet app sign-in (issue #1464): the student types a username / email and password on the app's own screen;
 * auth-api returns an access token and an offline refresh token (students only). Also restores the session at
 * start-up from the stored refresh token when the WebView lost its `localStorage`, and opens widget deep links.
 */
@Injectable({ providedIn: 'root' })
export class TabletLoginFlowService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly zone = inject(NgZone);
  private readonly authService = inject(AuthService);
  private readonly session = inject(TabletSessionService);

  readonly status = signal<TabletLoginStatus>('idle');

  /** App initializer: deep-link listener (widgets), session restore, cold start from a widget. */
  async init(): Promise<void> {
    const { App } = await import('@capacitor/app');
    await App.addListener('appUrlOpen', ({ url }) => this.zone.run(() => this.openWidgetLink(url)));
    const launch = await App.getLaunchUrl();
    await this.restore();
    // Issue #1452: cold start from a widget opens its screen once the session is back.
    if (launch?.url) {
      this.openWidgetLink(launch.url);
    }
  }

  /** Signs in with the app's own form; on success the session is stored and the app opens `returnPath`. */
  async signIn(username: string, password: string, returnPath: string | null): Promise<void> {
    if (this.status() === 'working') {
      return;
    }
    this.status.set('working');
    try {
      const res = await firstValueFrom(
        this.http.post<AppLoginResponse>('/api/auth/app/login', { username: username.trim(), password }).pipe(timeout(15_000)),
      );
      // auth-api already refuses non-students (403, token revoked); this is a second check before anything is stored.
      if (!isStudentAccount(res.roles ?? [])) {
        this.status.set('notStudent');
        return;
      }
      await this.session.setRefreshToken(res.refreshToken);
      this.authService.applyAppSession(res.token);
      this.status.set('idle');
      await this.router.navigateByUrl(safeReturnPath(returnPath) ?? '/dashboard', { replaceUrl: true });
    } catch (error) {
      const status = loginFailureStatus(error);
      if (status === 'failed') {
        console.error('Tablet sign-in failed', error);
      }
      this.status.set(status);
    }
  }

  /** Leaves the "use the website" screen; the server already revoked the non-student's token. */
  dismissNonStudent(): void {
    this.status.set('idle');
  }

  /** Opens a website page (password reset, registration) in the system browser. */
  async openExternal(url: string): Promise<void> {
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url });
  }

  private openWidgetLink(url: string): void {
    // Issue #1452: a home screen widget opens the app on its screen (`com.mtafasahin.hedefokul://open/today`).
    const widgetPath = widgetLinkPath(url);
    if (widgetPath) {
      void this.router.navigateByUrl(widgetPath);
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
}

/** Screens a widget may open; anything else is ignored. */
const WIDGET_PATHS = new Set(['today', 'progress', 'my-week', 'dashboard']);

/** Issue #1452: `com.mtafasahin.hedefokul://open/<path>` → `/<path>` for a known screen, otherwise null. */
export function widgetLinkPath(url: string): string | null {
  const match = /^com\.mtafasahin\.hedefokul:\/\/open\/([a-z-]+)\/?$/.exec(url);
  return match && WIDGET_PATHS.has(match[1]) ? `/${match[1]}` : null;
}
