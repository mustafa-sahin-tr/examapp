import { AppTarget } from './app-target.model';
import { gatewayUrl, isTabletApp, loginUrl } from './platform-urls';

const web: AppTarget = { kind: 'web', apiOrigin: '' };
const tablet: AppTarget = { kind: 'tablet', apiOrigin: 'https://api.example' };

describe('platform-urls (#1379)', () => {
  it('isTabletApp_FollowsTargetKind', () => {
    expect(isTabletApp(web)).toBe(false);
    expect(isTabletApp(tablet)).toBe(true);
  });

  it('gatewayUrl_Web_KeepsRelativePaths', () => {
    expect(gatewayUrl('/api/exam/dashboard', web)).toBe('/api/exam/dashboard');
    expect(gatewayUrl('/hub/badges', web)).toBe('/hub/badges');
  });

  it('gatewayUrl_Tablet_PrefixesGatewayPaths', () => {
    expect(gatewayUrl('/api/exam/dashboard?x=1', tablet)).toBe('https://api.example/api/exam/dashboard?x=1');
    expect(gatewayUrl('/hub/badges', tablet)).toBe('https://api.example/hub/badges');
    expect(gatewayUrl('/img/questions/a.png?X-Amz-Signature=s', tablet)).toBe(
      'https://api.example/img/questions/a.png?X-Amz-Signature=s'
    );
  });

  it('gatewayUrl_Tablet_LeavesOtherUrlsAlone', () => {
    for (const url of ['/i18n/tr.json', 'assets/images/logo.svg', 'https://other.example/api/x', 'data:image/png;base64,AA', '/apix']) {
      expect(gatewayUrl(url, tablet)).toBe(url);
    }
  });

  it('loginUrl_Web_GoesToAuthUi', () => {
    expect(loginUrl(undefined, web)).toBe('/app/login');
    expect(loginUrl('/tests?page=2', web)).toBe('/app/login?returnUrl=%2Ftests%3Fpage%3D2');
  });

  it('loginUrl_Tablet_GoesToInAppEntry', () => {
    expect(loginUrl(undefined, tablet)).toBe('/tablet-login');
    expect(loginUrl('/tests', tablet)).toBe('/tablet-login?returnUrl=%2Ftests');
  });
});
