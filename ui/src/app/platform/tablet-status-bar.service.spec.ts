import { TestBed } from '@angular/core/testing';
import { STATUS_BAR_COLORS, TabletStatusBarService } from './tablet-status-bar.service';
import { ColorSchemeService } from '../services/color-scheme.service';

describe('TabletStatusBarService', () => {
  it('uses the same colors as --ms-surface for each scheme', () => {
    const root = document.documentElement;
    const before = root.className;
    try {
      for (const scheme of ['dark', 'light'] as const) {
        root.classList.remove('dark-theme', 'light-theme');
        root.classList.add(`${scheme}-theme`);
        const surface = getComputedStyle(root).getPropertyValue('--ms-surface').trim().toUpperCase();
        expect(surface).toBe(STATUS_BAR_COLORS[scheme].toUpperCase());
      }
    } finally {
      root.className = before;
    }
  });

  it('starts without throwing outside the native shell', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(TabletStatusBarService);
    expect(() => TestBed.runInInjectionContext(() => service.init())).not.toThrow();
    TestBed.inject(ColorSchemeService).setScheme('light');
    TestBed.tick();
  });
});
