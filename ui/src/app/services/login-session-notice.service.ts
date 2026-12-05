import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { AuthService } from './auth.service';
import type { LoginSessionErrorBody } from '../shared/interceptors/login-session.interceptor';
import { LoginSessionNoticeDialogComponent } from '../shared/components/login-session-notice/login-session-notice-dialog.component';

/**
 * Issue #1372: shows the one-login notice once (many requests fail together) and signs this device out when it closes.
 */
@Injectable({ providedIn: 'root' })
export class LoginSessionNoticeService {
  private readonly dialog = inject(MatDialog);
  private readonly auth = inject(AuthService);
  private open = false;

  show(body: LoginSessionErrorBody): void {
    if (this.open) return;
    this.open = true;
    this.dialog
      .open(LoginSessionNoticeDialogComponent, { data: body, disableClose: true, maxWidth: '440px', autoFocus: 'dialog' })
      .afterClosed()
      .subscribe(() => this.auth.logoutThisDevice());
  }
}
