import { AppTarget } from './app-target.model';

/**
 * Build target (issue #1379). The web build uses this file; the tablet app build (`ng build -c tablet`)
 * replaces it with `app-target.tablet.ts` through `fileReplacements` in angular.json.
 *
 * - `web`: the app and the API share one origin, so API calls stay relative (`/api/...`).
 * - `tablet`: the app runs from the Capacitor WebView origin (`capacitor://localhost`, `https://localhost`),
 *   so API, SignalR and storage image URLs need the absolute API origin.
 */
export const APP_TARGET: AppTarget = { kind: 'web', apiOrigin: '' };
