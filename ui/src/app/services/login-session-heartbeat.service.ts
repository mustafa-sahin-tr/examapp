import { HttpClient } from '@angular/common/http';
import { DestroyRef, Injectable, NgZone, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { NavigationEnd, Router } from '@angular/router';
import { filter, interval } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from './auth.service';

/** Solve pages whose open test counts as "being solved" (offline pages of the tablet app are not reported). */
const SOLVE_URL = /^\/(?:testsolve|activity)\/(\d+)(?:[/?#]|$)/;

/** Every minute: the exam API keeps a test "in progress" for 3 minutes after the last report. */
export const LOGIN_SESSION_HEARTBEAT_MS = 60_000;

export function solvingInstanceIdOf(url: string): number | null {
  const match = SOLVE_URL.exec(url);
  const id = match ? Number(match[1]) : NaN;
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * Issue #1372: while a student has a test or activity open, reports it to the exam API (on opening and then every
 * minute). A login on another device is refused while these reports keep coming. Fire and forget: errors are ignored
 * (a replaced or refused login is handled by `loginSessionInterceptor`).
 */
@Injectable({ providedIn: 'root' })
export class LoginSessionHeartbeatService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly zone = inject(NgZone);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private started = false;

  init(): void {
    // Browser only; the timer runs outside Angular so it never keeps the app "unstable" (SSR, hydration).
    if (this.started || !this.browser) return;
    this.started = true;
    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.report());
    this.zone.runOutsideAngular(() =>
      interval(LOGIN_SESSION_HEARTBEAT_MS)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => this.zone.run(() => this.report()))
    );
  }

  report(): void {
    const testInstanceId = solvingInstanceIdOf(this.router.url);
    if (testInstanceId === null || !this.auth.hasToken() || !this.auth.hasRealmRole('Student')) return;
    this.http.post('/api/exam/login-session/heartbeat', { testInstanceId }).subscribe({ error: () => undefined });
  }
}
