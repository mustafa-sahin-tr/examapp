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
  ios: {
    // iPadOS defaults a WebView to desktop mode (Mac user agent, no safe-area insets): pages ran under the status bar
    // and the layout was cut on the right (#1381). The app is a touch tablet layout, so ask for the mobile mode.
    preferredContentMode: 'mobile',
  },
  plugins: {
    // Start the iOS WebView below the status bar; `TabletStatusBarService` colors the bar after the app theme.
    StatusBar: { overlaysWebView: false, style: 'DARK', backgroundColor: '#130F25' },
  },
  // WebView debugging stays at Capacitor's default: on for debug builds (Safari / chrome://inspect, #1381), off for release.
};

export default config;
