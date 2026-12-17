import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { TabletLoginComponent } from './tablet-login.component';
import { AuthService } from '../../services/auth.service';
import { TabletSessionService } from '../../platform/tablet-session.service';
import { TabletLoginFlowService } from '../../platform/tablet-login-flow.service';
import { translocoTestingModule } from '../../shared/testing/transloco-testing';

/** Unsigned test token with the given realm roles (test-only). */
function token(roles: string[]): string {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${b64({ alg: 'none' })}.${b64({ sub: 's', realm_access: { roles } })}.`;
}

describe('TabletLoginComponent (#1464)', () => {
  async function render() {
    const applyAppSession = vi.fn();
    const setRefreshToken = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      imports: [TabletLoginComponent, translocoTestingModule()],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { hasToken: () => false, applyAppSession, getToken: () => null } },
        { provide: TabletSessionService, useValue: { setRefreshToken } },
      ],
    });
    const fixture = TestBed.createComponent(TabletLoginComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const http = TestBed.inject(HttpTestingController);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const type = async (username: string, password: string) => {
      const u = el.querySelector('[data-testid="tablet-login-username"]') as HTMLInputElement;
      const p = el.querySelector('[data-testid="tablet-login-password"]') as HTMLInputElement;
      u.value = username;
      u.dispatchEvent(new Event('input'));
      p.value = password;
      p.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      await fixture.whenStable();
    };
    const submit = async () => {
      (el.querySelector('[data-testid="tablet-login-button"]') as HTMLButtonElement).click();
      fixture.detectChanges();
    };
    const settle = async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
      await fixture.whenStable();
      fixture.detectChanges();
    };
    return { fixture, el, http, navigate, applyAppSession, setRefreshToken, type, submit, settle };
  }

  it('emptyForm_DisablesSignIn', async () => {
    const { el } = await render();
    expect((el.querySelector('[data-testid="tablet-login-button"]') as HTMLButtonElement).disabled).toBe(true);
    expect(el.querySelector('[data-testid="tablet-login-forgot"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="tablet-login-register"]')).not.toBeNull();
  });

  it('student_SignsIn_StoresTheSession_AndOpensTheDashboard', async () => {
    const { http, type, submit, settle, navigate, applyAppSession, setRefreshToken } = await render();
    await type(' kid.user ', 'example-pw');
    await submit();
    const req = http.expectOne('/api/auth/app/login');
    expect(req.request.body).toEqual({ username: 'kid.user', password: 'example-pw' });
    const access = token(['Student']);
    req.flush({ token: access, roles: ['Student'], refreshToken: 'example-offline', refreshExpiresIn: 0 });
    await settle();
    expect(setRefreshToken).toHaveBeenCalledWith('example-offline');
    expect(applyAppSession).toHaveBeenCalledWith(access);
    expect(navigate).toHaveBeenCalledWith('/dashboard', { replaceUrl: true });
  });

  it('wrongPassword_ShowsTheError_AndKeepsTheForm', async () => {
    const { el, http, type, submit, settle, applyAppSession } = await render();
    await type('kid.user', 'wrong-example');
    await submit();
    http.expectOne('/api/auth/app/login').flush({ message: 'x' }, { status: 401, statusText: 'Unauthorized' });
    await settle();
    expect(el.querySelector('[data-testid="tablet-login-error"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="tablet-login-form"]')).not.toBeNull();
    expect(applyAppSession).not.toHaveBeenCalled();
  });

  it('teacher_SeesUseTheWebsite', async () => {
    const { el, http, type, submit, settle } = await render();
    await type('teacher@test.local', 'example-pw');
    await submit();
    http.expectOne('/api/auth/app/login').flush({ code: 'app.studentsOnly' }, { status: 403, statusText: 'Forbidden' });
    await settle();
    expect(el.querySelector('[data-testid="tablet-login-not-student"]')).not.toBeNull();
    expect(TestBed.inject(TabletLoginFlowService).status()).toBe('notStudent');
  });
});
