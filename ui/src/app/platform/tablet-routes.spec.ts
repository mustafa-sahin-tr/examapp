import { Route, Routes } from '@angular/router';

import { routes } from '../app.routes';
import { TABLET_ROUTE_PATHS, isTabletRoute, tabletRoutes } from './tablet-routes';

function allPaths(config: Routes, prefix = ''): string[] {
  return config.flatMap((route: Route) => {
    const path = [prefix, route.path ?? ''].filter(Boolean).join('/');
    return [path, ...(route.children ? allPaths(route.children, path) : [])];
  });
}

describe('tabletRoutes (#1379)', () => {
  const tablet = tabletRoutes(routes);
  const paths = new Set(allPaths(tablet));

  it('tabletRoutes_KeepsStudentScreens', () => {
    for (const path of ['dashboard', 'tests', 'testsolve/:testInstanceId', 'activity/:testInstanceId', 'practice', 'my-mock-exams']) {
      expect(paths.has(path)).toBe(true);
    }
  });

  it('tabletRoutes_KeepsEveryScreenTheTabBarOpens_issue1381', () => {
    // Account tab, search button and Downloads tab (#1378) of the tablet top bar; a missing one fell to the dashboard.
    for (const path of ['account', 'search', 'downloads']) {
      expect(paths.has(path)).toBe(true);
    }
  });

  it('isTabletRoute_MatchesStaticAndParameterPaths', () => {
    expect(isTabletRoute('/my-target')).toBe(true);
    expect(isTabletRoute('/flashcards/3')).toBe(true);
    expect(isTabletRoute('/tests?tab=inprogress')).toBe(true);
    expect(isTabletRoute('/tutors')).toBe(false);
    expect(isTabletRoute('/teacher-messages')).toBe(false);
  });

  it('tabletRoutes_DropsNonStudentScreensAndPurchases', () => {
    for (const path of ['exam', 'labeling', 'admin', 'school-admin/overview', 'parent', 'my-children', 'teacher/coach', 'register', 'welcome', 'plans', 'subscription', 'tutors', 'lessons/:bookingId/video']) {
      expect(paths.has(path)).toBe(false);
    }
  });

  it('tabletRoutes_AddsLoginEntryAndDashboardFallbacks', () => {
    expect(tablet[0].path).toBe('tablet-login');
    const root = tablet.find((r) => r.path === '')?.redirectTo as () => string;
    expect(root()).toBe('dashboard');
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(root()).toBe('downloads'); // #1378: opened offline
    onLine.mockRestore();
    expect(tablet.at(-1)).toEqual({ path: '**', redirectTo: 'dashboard' });
  });

  it('tabletRoutePaths_AllExistInAppRoutes', () => {
    const webPaths = new Set(allPaths(routes));
    for (const path of TABLET_ROUTE_PATHS) {
      expect(webPaths.has(path)).toBe(true);
    }
  });
});
