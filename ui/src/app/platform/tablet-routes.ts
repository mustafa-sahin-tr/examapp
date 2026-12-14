import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { ServerReachabilityService } from './server-reachability.service';
import { Route, Routes } from '@angular/router';
import { PARENT_REQUIRED_PATH } from '../models/parent-status.model';
import { TABLET_LOGIN_PATH } from './platform-urls';

/**
 * Student screens available in the tablet app (issue #1379). Every other route of `app.routes.ts`
 * (teacher, admin, school admin, parent, coach, authoring, registration, plans and purchases, tutoring
 * and video lessons) is left out of the tablet router, so it cannot be reached in the app.
 * Plans / subscription stay out on purpose: no purchase flows in the store app (#1045).
 */
export const TABLET_ROUTE_PATHS: ReadonlySet<string> = new Set([
  'dashboard',
  'today', // #1450
  'my-week', // #1451
  'downloads',
  'account', // #1381: Account tab
  'search', // #1381: search button in the tab bar
  'tests',
  'test/:testId',
  'testsolve/:testInstanceId',
  'offline/:testInstanceId', // #1378: solve a download
  'offline-activity/:testInstanceId', // #1378: solve a downloaded activity
  'activity/:testInstanceId',
  'student-profile',
  'progress', // #1447: progress map
  'progress/topic/:topicId',
  'student-settings',
  PARENT_REQUIRED_PATH,
  'programs',
  'programs/:id/detail',
  'program-create',
  'badges',
  'certificates',
  'notifications',
  'study',
  'study-page/:id',
  'my-target',
  'my-score-calculator',
  'my-mock-exams',
  'my-mock-exams/:id/result',
  'my-homework',
  'my-calendar',
  'practice',
  'saved-questions',
  'mistakes',
  'flashcards',
  'flashcards/review',
  'flashcards/:id',
  'placement',
  'study-plan',
  'ask-teacher',
  'settings',
  'privacy-policy',
  'terms',
]);

/** Whether an app URL (`/my-target`, `/flashcards/3`) is a screen of the tablet app's router. */
export function isTabletRoute(url: string): boolean {
  const segments = url.split(/[?#]/)[0].replace(/^\/+/, '').split('/');
  for (const path of TABLET_ROUTE_PATHS) {
    const parts = path.split('/');
    if (parts.length === segments.length && parts.every((p, i) => p.startsWith(':') || p === segments[i])) return true;
  }
  return false;
}

/** Issue #1404: the start route asks the server (short ping) and opens Downloads when it cannot be reached. */
export const tabletStartGuard: CanActivateFn = async () => {
  const router = inject(Router);
  const state = await inject(ServerReachabilityService).probe();
  return router.parseUrl(state === 'online' ? '/dashboard' : '/downloads');
};

function keep(route: Route): Route | null {
  if (route.path === '' && route.children) {
    // Layout shell (`path: ''` with children): keep it with only the allowed children.
    const children = filterRoutes(route.children);
    return children.length > 0 ? { ...route, children } : null;
  }
  return route.path !== undefined && TABLET_ROUTE_PATHS.has(route.path) ? route : null;
}

function filterRoutes(routes: Routes): Routes {
  return routes.map(keep).filter((route): route is Route => route !== null);
}

/**
 * Tablet router config: the allowed student routes, the in-app login entry, `/` to the dashboard (Downloads when
 * offline, #1378) and unknown paths to the dashboard (its auth guard sends anonymous users to the login entry).
 */
export function tabletRoutes(routes: Routes): Routes {
  return [
    {
      path: TABLET_LOGIN_PATH.slice(1),
      loadComponent: () =>
        import('../pages/tablet-login/tablet-login.component').then((m) => m.TabletLoginComponent),
    },
    // #1378 / #1404: opened without a network, or with the server unreachable → Downloads (the dashboard is all server
    // data); otherwise the dashboard.
    { path: '', pathMatch: 'full', canActivate: [tabletStartGuard], children: [] },
    ...filterRoutes(routes),
    { path: '**', redirectTo: 'dashboard' },
  ];
}
