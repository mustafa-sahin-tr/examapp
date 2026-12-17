import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoDirective, TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { AuthService } from '../../services/auth.service';
import { LocaleService } from '../../services/locale.service';
import { accountLinks } from '../../platform/app-auth';
import { APP_TARGET } from '../../platform/app-target';
import { TabletLoginFlowService } from '../../platform/tablet-login-flow.service';

/**
 * Tablet app sign-in (issue #1464; entry #1379). The student signs in on this screen with a username or email and
 * password; no browser window. Password reset and registration open the website in the system browser. A non-student
 * account sees a "use the website" message.
 */
@Component({
  selector: 'app-tablet-login',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    TranslocoDirective,
    TranslocoPipe,
  ],
  providers: [provideTranslocoScope('tablet-login')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="tablet-login" *transloco="let t; prefix: 'tablet-login'">
      <span class="tablet-login__logo" aria-hidden="true"><mat-icon>school</mat-icon></span>
      <h1 class="tablet-login__title">{{ 'brand.name' | transloco }}</h1>
      <p class="tablet-login__text">{{ t('subtitle') }}</p>
      @if (flow.status() === 'notStudent') {
        <p class="tablet-login__note" role="alert" data-testid="tablet-login-not-student">{{ t('notStudent') }}</p>
        <button mat-stroked-button type="button" (click)="flow.dismissNonStudent()" data-testid="tablet-login-switch">
          {{ t('switchAccount') }}
        </button>
      } @else {
        <form class="tablet-login__form" (ngSubmit)="submit()" data-testid="tablet-login-form">
          <mat-form-field appearance="outline">
            <mat-label>{{ t('username') }}</mat-label>
            <input
              matInput
              name="username"
              [(ngModel)]="username"
              autocomplete="username"
              autocapitalize="none"
              autocorrect="off"
              spellcheck="false"
              enterkeyhint="next"
              required
              data-testid="tablet-login-username"
            />
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>{{ t('password') }}</mat-label>
            <input
              matInput
              name="password"
              [type]="showPassword() ? 'text' : 'password'"
              [(ngModel)]="password"
              autocomplete="current-password"
              enterkeyhint="go"
              required
              data-testid="tablet-login-password"
            />
            <button
              mat-icon-button
              matSuffix
              type="button"
              (click)="showPassword.set(!showPassword())"
              [attr.aria-label]="showPassword() ? t('hidePassword') : t('showPassword')"
              [attr.aria-pressed]="showPassword()"
              data-testid="tablet-login-toggle-password"
            >
              <mat-icon>{{ showPassword() ? 'visibility_off' : 'visibility' }}</mat-icon>
            </button>
          </mat-form-field>
          @if (errorKey(); as key) {
            <p class="tablet-login__error" role="alert" data-testid="tablet-login-error">{{ t(key) }}</p>
          }
          <button
            mat-flat-button
            type="submit"
            class="tablet-login__submit"
            [disabled]="flow.status() === 'working' || !username().trim() || !password()"
            data-testid="tablet-login-button"
          >
            @if (flow.status() === 'working') {
              <mat-spinner diameter="20" [attr.aria-label]="t('working')" />
            } @else {
              {{ t('login') }}
            }
          </button>
        </form>
        <div class="tablet-login__links">
          <button mat-button type="button" (click)="open('forgotPassword')" data-testid="tablet-login-forgot">
            {{ t('forgotPassword') }}
          </button>
          <button mat-button type="button" (click)="open('register')" data-testid="tablet-login-register">
            {{ t('register') }}
          </button>
        </div>
      }
    </main>
  `,
  styles: `
    .tablet-login {
      min-height: 100dvh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      padding: 24px 16px;
      text-align: center;
    }
    .tablet-login__logo {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 96px;
      height: 96px;
      border-radius: 24px;
      background: var(--brand-mark-gradient);
      color: var(--brand-mark-fg);
    }
    .tablet-login__logo mat-icon {
      width: 56px;
      height: 56px;
      font-size: 56px;
    }
    .tablet-login__title {
      margin: 0;
      font-size: 32px;
    }
    .tablet-login__text,
    .tablet-login__note,
    .tablet-login__error {
      margin: 0;
    }
    .tablet-login__note {
      max-width: 420px;
      opacity: 0.8;
    }
    .tablet-login__form {
      display: flex;
      flex-direction: column;
      width: 100%;
      max-width: 400px;
      margin-top: 12px;
      text-align: start;
    }
    .tablet-login__error {
      margin-bottom: 12px;
      color: var(--mat-sys-error);
      font-size: 14px;
    }
    .tablet-login__submit {
      height: 48px;
    }
    .tablet-login__links {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 4px;
    }
  `,
})
export class TabletLoginComponent implements OnInit {
  protected readonly flow = inject(TabletLoginFlowService);
  private readonly authService = inject(AuthService);
  private readonly locale = inject(LocaleService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly username = signal('');
  protected readonly password = signal('');
  protected readonly showPassword = signal(false);

  /** Error text key under the `tablet-login` scope for the last failed attempt. */
  protected errorKey(): string | null {
    switch (this.flow.status()) {
      case 'invalid':
        return 'errors.invalid';
      case 'tooMany':
        return 'errors.tooMany';
      case 'offline':
        return 'errors.offline';
      case 'failed':
        return 'failed';
      default:
        return null;
    }
  }

  ngOnInit(): void {
    if (this.authService.hasToken()) {
      void this.router.navigateByUrl('/dashboard', { replaceUrl: true });
    }
  }

  protected submit(): void {
    if (!this.username().trim() || !this.password()) {
      return;
    }
    void this.flow.signIn(this.username(), this.password(), this.route.snapshot.queryParamMap.get('returnUrl'));
  }

  protected open(link: 'forgotPassword' | 'register'): void {
    void this.flow.openExternal(accountLinks(APP_TARGET, this.locale.locale())[link]);
  }
}
