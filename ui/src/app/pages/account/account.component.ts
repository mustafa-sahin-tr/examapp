import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective } from '@jsverse/transloco';
import { AccountHubService } from '../../services/account-hub.service';
import { AuthService } from '../../services/auth.service';
import { AppVersionService } from '../../platform/app-version.service';
import { UserMenuPreferencesComponent } from '../../shared/components/user-menu-preferences/user-menu-preferences.component';

/**
 * Account page (issue #1381): the tablet app's last tab. Who is signed in, then grouped rows like an iOS settings
 * list — the menu destinations that are not tabs, the user's own pages, the app version and sign out.
 */
@Component({
  selector: 'app-account',
  standalone: true,
  imports: [RouterLink, MatIconModule, TranslocoDirective, UserMenuPreferencesComponent],
  templateUrl: './account.component.html',
  styleUrls: ['./account.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountComponent {
  private readonly hub = inject(AccountHubService);
  readonly rows = this.hub.rows;
  readonly profile = this.hub.profile;
  private readonly auth = inject(AuthService);
  readonly isStudent = this.auth.hasRealmRole('Student');
  /** #1029: a parent-only account has no subscription page. */
  readonly isParentOnly =
    this.auth.hasRealmRole('Parent') && !['Student', 'Teacher', 'Admin'].some((r) => this.auth.hasRealmRole(r));
  readonly appVersion = inject(AppVersionService).label;

  logout(): void {
    void this.hub.logout();
  }
}
