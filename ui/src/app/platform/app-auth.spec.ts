import { AppTarget } from './app-target.model';
import { accountLinks, safeReturnPath } from './app-auth';
import { isStudentAccount, loginFailureStatus } from './tablet-login-flow.service';

const tablet: AppTarget = { kind: 'tablet', apiOrigin: 'https://api.example' };

describe('app-auth (#1380, #1464)', () => {
  it('accountLinks_PointToKeycloakResetAndWebRegistration', () => {
    const links = accountLinks(tablet, 'tr');
    expect(links.forgotPassword).toBe('https://api.example/realms/exam-realm/login-actions/reset-credentials?client_id=exam-client&ui_locales=tr');
    expect(links.register).toBe('https://api.example/register');
    expect(accountLinks(tablet, 'tr"><x').forgotPassword).not.toContain('ui_locales');
  });

  it('safeReturnPath_AllowsOnlyRelativeAppPaths', () => {
    expect(safeReturnPath('/tests?x=1')).toBe('/tests?x=1');
    expect(safeReturnPath('//evil.example')).toBeNull();
    expect(safeReturnPath('https://evil.example')).toBeNull();
    expect(safeReturnPath('/\\evil.example')).toBeNull();
    expect(safeReturnPath(null)).toBeNull();
  });

  it('isStudentAccount_RequiresStudentWithoutStaffRoles', () => {
    expect(isStudentAccount(['Student', 'offline_access'])).toBe(true);
    expect(isStudentAccount(['Teacher', 'Student'])).toBe(false);
    expect(isStudentAccount(['Parent'])).toBe(false);
    expect(isStudentAccount([])).toBe(false);
  });

  it('loginFailureStatus_MapsHttpErrors', () => {
    expect(loginFailureStatus({ status: 401 })).toBe('invalid');
    expect(loginFailureStatus({ status: 400 })).toBe('invalid');
    expect(loginFailureStatus({ status: 403 })).toBe('notStudent');
    expect(loginFailureStatus({ status: 429 })).toBe('tooMany');
    expect(loginFailureStatus({ status: 0 })).toBe('offline');
    expect(loginFailureStatus({ name: 'TimeoutError' })).toBe('offline');
    expect(loginFailureStatus({ status: 503 })).toBe('failed');
  });
});
