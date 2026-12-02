import { ChangeDetectionStrategy, Component, inject, OnInit } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoDirective, TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { AuthService } from '../../services/auth.service';
import { TabletLoginFlowService } from '../../platform/tablet-login-flow.service';

/**
 * Tablet app login entry (issue #1379). Anonymous users land here instead of auth-ui (`/app/login`),
 * which does not exist inside the app. The button opens Keycloak in the system browser (#1380); a non-student
 * account sees a "use the website" message.
 */
@Component({
  selector: 'app-tablet-login',
  imports: [MatButtonModule, MatIconModule, MatProgressSpinnerModule, TranslocoDirective, TranslocoPipe],
  providers: [provideTranslocoScope('tablet-login')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="tablet-login" *transloco="let t; prefix: 'tablet-login'">
      <span class="tablet-login__logo" aria-hidden="true"><mat-icon>school</mat-icon></span>
      <h1 class="tablet-login__title">{{ 'brand.name' | transloco }}</h1>
      <p class="tablet-login__text">{{ t('subtitle') }}</p>
      @switch (flow.status()) {
        @case ('working') {
          <mat-spinner diameter="40" [attr.aria-label]="t('working')" />
        }
        @case ('notStudent') {
          <p class="tablet-login__note" role="alert" data-testid="tablet-login-not-student">{{ t('notStudent') }}</p>
          <button mat-stroked-button type="button" (click)="flow.dismissNonStudent()" data-testid="tablet-login-switch">
            {{ t('switchAccount') }}
          </button>
        }
        @default {
          @if (flow.status() === 'failed') {
            <p class="tablet-login__note" role="alert" data-testid="tablet-login-failed">{{ t('failed') }}</p>
          }
          <button mat-flat-button type="button" (click)="login()" data-testid="tablet-login-button">
            {{ t('login') }}
          </button>
        }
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
      max-width: 420px;
      opacity: 0.8;
    }
    .tablet-login button {
      min-width: 220px;
      margin-top: 12px;
    }
  `,
})
export class TabletLoginComponent implements OnInit {
  protected readonly flow = inject(TabletLoginFlowService);
  private readonly authService = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  ngOnInit(): void {
    if (this.authService.hasToken()) {
      void this.router.navigateByUrl('/dashboard', { replaceUrl: true });
    }
  }

  protected login(): void {
    void this.flow.start(this.route.snapshot.queryParamMap.get('returnUrl'));
  }
}
