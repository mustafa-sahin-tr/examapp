import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective } from '@jsverse/transloco';
import type { LoginSessionErrorBody } from '../../interceptors/login-session.interceptor';

/** Issue #1372: "opened on another device" / "a test is going on on another device" notice. */
@Component({
  selector: 'app-login-session-notice-dialog',
  imports: [MatDialogModule, MatButtonModule, MatIconModule, TranslocoDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t; prefix: 'loginSession'">
      <h2 mat-dialog-title class="title">
        <mat-icon aria-hidden="true">{{ blocked ? 'timer' : 'devices' }}</mat-icon>
        {{ blocked ? t('blockedTitle') : t('replacedTitle') }}
      </h2>
      <mat-dialog-content>
        @if (blocked) {
          <p data-testid="login-blocked">{{ t('blockedText') }}</p>
          @if (data.testName || data.deviceLabel) {
            <p class="meta">
              @if (data.testName) { {{ t('blockedTest', { name: data.testName }) }} }
              @if (data.deviceLabel) { {{ t('blockedDevice', { device: data.deviceLabel }) }} }
            </p>
          }
          <p>{{ t('blockedHint') }}</p>
        } @else {
          <p data-testid="login-replaced">{{ t('replacedText') }}</p>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-flat-button mat-dialog-close>{{ t('ok') }}</button>
      </mat-dialog-actions>
    </ng-container>
  `,
  styles: [
    `
      .title { display: flex; align-items: center; gap: 8px; }
      .meta { color: var(--ms-text-secondary, inherit); }
    `,
  ],
})
export class LoginSessionNoticeDialogComponent {
  readonly data = inject<LoginSessionErrorBody>(MAT_DIALOG_DATA);
  readonly blocked = this.data.code === 'loginBlockedByActiveTest';
}
