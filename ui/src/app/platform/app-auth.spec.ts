import { AppTarget } from './app-target.model';
import {
  APP_REDIRECT_URI,
  authorizeUrl,
  computeCodeChallenge,
  parseAppCallback,
  randomBase64Url,
  safeReturnPath,
  STATE_PATTERN,
} from './app-auth';
import { isStudentAccount } from './tablet-login-flow.service';

const tablet: AppTarget = { kind: 'tablet', apiOrigin: 'https://api.example' };

describe('app-auth (#1380)', () => {
  it('computeCodeChallenge_MatchesRfc7636AppendixB', async () => {
    // RFC 7636 Appendix B example values (not secrets).
    await expect(computeCodeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).resolves.toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('randomBase64Url_Has43CharStateShape', () => {
    expect(randomBase64Url(32)).toMatch(STATE_PATTERN);
  });

  it('authorizeUrl_UsesAppRedirectPkceAndOfflineScope', () => {
    const url = new URL(authorizeUrl(tablet, { state: 's'.repeat(43), codeChallenge: 'c'.repeat(43), locale: 'tr' }));
    expect(url.origin + url.pathname).toBe('https://api.example/realms/exam-realm/protocol/openid-connect/auth');
    expect(url.searchParams.get('redirect_uri')).toBe(APP_REDIRECT_URI);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toBe('openid offline_access');
    expect(url.searchParams.get('ui_locales')).toBe('tr');
    expect(url.searchParams.get('prompt')).toBe('login');
  });

  it('authorizeUrl_DropsMalformedLocale', () => {
    const url = new URL(authorizeUrl(tablet, { state: 's', codeChallenge: 'c', locale: 'tr&x=1' }));
    expect(url.searchParams.has('ui_locales')).toBe(false);
  });

  it('parseAppCallback_ReadsCodeStateAndError', () => {
    expect(parseAppCallback(`${APP_REDIRECT_URI}?code=abc&state=xyz`)).toEqual({ code: 'abc', state: 'xyz', error: null });
    expect(parseAppCallback(`${APP_REDIRECT_URI}?error=access_denied&state=xyz`)?.error).toBe('access_denied');
  });

  it('parseAppCallback_RejectsOtherUrls', () => {
    expect(parseAppCallback('https://evil.example/?code=abc')).toBeNull();
    expect(parseAppCallback(`${APP_REDIRECT_URI}extra?code=abc`)).toBeNull();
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
});
