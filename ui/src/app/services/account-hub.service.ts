import { inject, Injectable, signal } from '@angular/core';
import { isTabletApp } from '../platform/platform-urls';
import { AuthService } from './auth.service';

/** One row of the Account page: a menu destination that is not a tab (#1381). */
export interface AccountHubRow {
  id: string;
  /** Root dictionary key under `layout.` (same as the sidenav). */
  labelKey: string;
  icon: string;
  route: string;
  badge: number;
}

export interface AccountHubProfile {
  name: string;
  initials: string;
  avatarUrl: string;
  /** `layout.profile.role.<roleKey>`; null when the user has no known role. */
  roleKey: string | null;
  gradeName: string;
}

/**
 * Account page of the tablet app (issue #1381): the layout publishes the menu items that are not in the tab bar
 * (already filtered by role, plan and feature flags) and the signed-in user's header, so the page lists exactly
 * what the sidenav would.
 */
@Injectable({ providedIn: 'root' })
export class AccountHubService {
  private readonly auth = inject(AuthService);

  readonly rows = signal<AccountHubRow[]>([]);
  readonly profile = signal<AccountHubProfile | null>(null);

  /** Same as the layout's logout: no auth-ui in the tablet app (#1379). */
  logout(): void {
    if (isTabletApp()) {
      this.auth.logout();
      return;
    }
    window.location.href = '/app/logout';
  }
}
