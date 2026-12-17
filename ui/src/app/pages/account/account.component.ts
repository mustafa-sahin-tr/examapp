import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslocoDirective } from '@jsverse/transloco';
import { AccountHubService } from '../../services/account-hub.service';
import { AuthService } from '../../services/auth.service';
import { AppVersionService } from '../../platform/app-version.service';
import { StudyReminderService } from '../../platform/study-reminder.service';
import { UserMenuPreferencesComponent } from '../../shared/components/user-menu-preferences/user-menu-preferences.component';

/**
 * Account page (issue #1381): the tablet app's last tab. Who is signed in, then grouped rows like an iOS settings
 * list — the menu destinations that are not tabs, the user's own pages, the app version and sign out.
 */
@Component({
  selector: 'app-account',
  standalone: true,
  imports: [RouterLink, MatIconModule, MatSlideToggleModule, MatFormFieldModule, MatInputModule, TranslocoDirective, UserMenuPreferencesComponent],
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

  /** Issue #1462: daily study reminder (tablet app, students). */
  readonly reminder = inject(StudyReminderService);
  readonly showReminder = this.reminder.supported && this.isStudent;
  readonly reminderDenied = signal(false);

  async toggleReminder(change: MatSlideToggleChange): Promise<void> {
    const ok = await this.reminder.setEnabled(change.checked);
    this.reminderDenied.set(!ok && change.checked);
    if (!ok) change.source.checked = false;
  }

  setReminderTime(event: Event): void {
    void this.reminder.setTime((event.target as HTMLInputElement).value);
  }

  logout(): void {
    void this.hub.logout();
  }
}
