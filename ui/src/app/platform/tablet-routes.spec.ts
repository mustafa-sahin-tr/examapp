import { Route, Routes } from '@angular/router';

import { routes } from '../app.routes';
import { TABLET_ROUTE_PATHS, tabletRoutes } from './tablet-routes';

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

  it('tabletRoutes_DropsNonStudentScreensAndPurchases', () => {
    for (const path of ['exam', 'labeling', 'admin', 'school-admin/overview', 'parent', 'my-children', 'teacher/coach', 'register', 'welcome', 'plans', 'subscription', 'tutors', 'lessons/:bookingId/video']) {
      expect(paths.has(path)).toBe(false);
    }
  });

  it('tabletRoutes_AddsLoginEntryAndDashboardFallbacks', () => {
    expect(tablet[0].path).toBe('tablet-login');
    expect(tablet.find((r) => r.path === '')?.redirectTo).toBe('dashboard');
    expect(tablet.at(-1)).toEqual({ path: '**', redirectTo: 'dashboard' });
  });

  it('tabletRoutePaths_AllExistInAppRoutes', () => {
    const webPaths = new Set(allPaths(routes));
    for (const path of TABLET_ROUTE_PATHS) {
      expect(webPaths.has(path)).toBe(true);
    }
  });
});
