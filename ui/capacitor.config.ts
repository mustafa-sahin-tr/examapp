import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Hedef Okul student tablet app (epic #1045, issue #1379).
 * Web assets come from the `tablet` Angular build (`npm run tablet:build`), which contains only the student
 * routes and calls the API on the demo origin (see `src/app/platform/app-target.tablet.ts`).
 */
const config: CapacitorConfig = {
  appId: 'com.mtafasahin.hedefokul',
  appName: 'Hedef Okul',
  webDir: 'dist/tablet/browser',
  // WebView debugging stays at Capacitor's default: on for debug builds (Safari / chrome://inspect, #1381), off for release.
};

export default config;
