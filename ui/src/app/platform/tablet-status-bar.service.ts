import { effect, inject, Injectable } from '@angular/core';
import { ColorScheme, ColorSchemeService } from '../services/color-scheme.service';

/** Status bar background per color scheme; same values as `--ms-surface` in `styles.scss`. */
export const STATUS_BAR_COLORS: Record<ColorScheme, string> = { dark: '#130F25', light: '#FFFFFF' };

/**
 * Tablet app status bar (issue #1381). On iOS the WebView would otherwise run under the status bar (top bar of
 * every page hidden behind it); `overlaysWebView: false` in `capacitor.config.ts` starts the WebView below it, and
 * this keeps the bar's background and text color in step with the app's color scheme (light text on the dark
 * theme, dark text on the light one). Android 15+ ignores the background color and draws its own bar.
 * The plugin is loaded lazily so the web / SSR bundle never touches Capacitor.
 */
@Injectable({ providedIn: 'root' })
export class TabletStatusBarService {
  private readonly colorScheme = inject(ColorSchemeService);

  init(): void {
    effect(() => {
      void this.apply(this.colorScheme.colorScheme());
    });
  }

  private async apply(scheme: ColorScheme): Promise<void> {
    try {
      const { StatusBar, Style } = await import('@capacitor/status-bar');
      await StatusBar.setStyle({ style: scheme === 'dark' ? Style.Dark : Style.Light });
      await StatusBar.setBackgroundColor({ color: STATUS_BAR_COLORS[scheme] });
    } catch {
      // Not running in the native shell (e.g. the tablet build served in a browser): nothing to style.
    }
  }
}
