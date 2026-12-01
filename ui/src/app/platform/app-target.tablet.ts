import { AppTarget } from './app-target.model';

/**
 * Tablet app build target (issue #1379): student-only routes, API on the demo gateway.
 * Replaces `app-target.ts` in the `tablet` build configuration (angular.json `fileReplacements`).
 */
export const APP_TARGET: AppTarget = { kind: 'tablet', apiOrigin: 'https://hedefokul.com' };
