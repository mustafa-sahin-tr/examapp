import { inject, Injectable, Injector, signal } from '@angular/core';
import { ServerReachabilityService } from '../platform/server-reachability.service';
import { MatDialog } from '@angular/material/dialog';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { isTabletApp } from '../platform/platform-urls';
import { ConfirmDialogComponent, ConfirmDialogData } from '../shared/components/confirm-dialog/confirm-dialog.component';
import { AuthService } from './auth.service';
import { OfflineDownloadsService } from './offline-downloads.service';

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
  private readonly injector = inject(Injector);

  readonly rows = signal<AccountHubRow[]>([]);
  readonly profile = signal<AccountHubProfile | null>(null);

  /**
   * Same as the layout's logout: no auth-ui in the tablet app (#1379). Tablet app (#1378): finished offline tests are
   * sent first when online; unsent answers (they stay on the device for this account) or no network (signing back in
   * needs one) are confirmed before signing out.
   */
  async logout(): Promise<void> {
    if (!isTabletApp()) {
      window.location.href = '/app/logout';
      return;
    }
    // #1404: no internet or the server cannot be reached — either way signing back in is not possible right now.
    const offline = (await this.injector.get(ServerReachabilityService).probe()) !== 'online';
    const downloads = this.injector.get(OfflineDownloadsService);
    let unsent = 0;
    try {
      if (!offline) await downloads.syncFinished();
      else await downloads.load();
      unsent = downloads.items().filter((item) => item.state === 'inProgress').length;
    } catch {
      unsent = 0;
    }
    if ((unsent > 0 || offline) && !(await this.confirmLogout(unsent, offline))) return;
    this.auth.logout();
  }

  private async confirmLogout(unsent: number, offline: boolean): Promise<boolean> {
    const t = this.injector.get(TranslocoService);
    const lines = [
      unsent > 0 ? t.translate('downloads.logout.unsent', { count: unsent }) : '',
      offline ? t.translate('downloads.logout.offline') : '',
    ].filter(Boolean);
    const ref = this.injector.get(MatDialog).open<ConfirmDialogComponent, ConfirmDialogData, boolean>(ConfirmDialogComponent, {
      data: {
        title: t.translate('downloads.logout.title'),
        message: lines.join(' '),
        confirmText: t.translate('downloads.logout.confirm'),
        cancelText: t.translate('downloads.logout.cancel'),
        icon: 'cloud_off',
        confirmColor: 'warn',
      },
    });
    return (await firstValueFrom(ref.afterClosed())) === true;
  }
}
