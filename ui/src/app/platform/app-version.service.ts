import { Injectable, signal } from '@angular/core';
import { isTabletApp } from './platform-urls';

/** Web app version shown in the sidenav footer and Settings (was hard-coded in the layout template). */
export const WEB_APP_VERSION = '2.0.1';

/**
 * Version label of the running app. The web build shows {@link WEB_APP_VERSION}; the tablet app shows the native
 * store version and build number (`1.0 (2)`), which tells TestFlight / Play internal testers which build they run.
 * The Capacitor plugin is loaded lazily so the web / SSR bundle never touches Capacitor.
 */
@Injectable({ providedIn: 'root' })
export class AppVersionService {
  private readonly labelState = signal(isTabletApp() ? '' : WEB_APP_VERSION);

  /** Empty until the native version is read (tablet only). */
  readonly label = this.labelState.asReadonly();

  constructor() {
    if (isTabletApp()) {
      void this.readNativeVersion();
    }
  }

  private async readNativeVersion(): Promise<void> {
    try {
      const { App } = await import('@capacitor/app');
      const info = await App.getInfo();
      this.labelState.set(`${info.version} (${info.build})`);
    } catch {
      // Tablet build served in a browser (no native shell): keep the web version.
      this.labelState.set(WEB_APP_VERSION);
    }
  }
}
