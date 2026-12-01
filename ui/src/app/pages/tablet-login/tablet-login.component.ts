import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective, TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';

/**
 * Tablet app login entry (issue #1379). Anonymous users land here instead of auth-ui (`/app/login`),
 * which does not exist inside the app. The login itself (system browser + deep link back) is #1380.
 */
@Component({
  selector: 'app-tablet-login',
  imports: [MatIconModule, TranslocoDirective, TranslocoPipe],
  providers: [provideTranslocoScope('tablet-login')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="tablet-login" *transloco="let t; prefix: 'tablet-login'">
      <span class="tablet-login__logo" aria-hidden="true"><mat-icon>school</mat-icon></span>
      <h1 class="tablet-login__title">{{ 'brand.name' | transloco }}</h1>
      <p class="tablet-login__text">{{ t('subtitle') }}</p>
      <p class="tablet-login__note">{{ t('comingSoon') }}</p>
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
      padding: 24px;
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
    .tablet-login__note {
      margin: 0;
    }
    .tablet-login__note {
      opacity: 0.7;
    }
  `,
})
export class TabletLoginComponent {}
