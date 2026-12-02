import { isTabletApp } from './platform-urls';

/** Web preview switch for the tablet layout (tab bar, split detail; #1381). */
export const TABLET_LAYOUT_PREVIEW_KEY = 'hedefokul.topTabs';

/**
 * Should the tablet-app layout be used (top tab bar instead of the sidenav, split detail pages; issue #1381)?
 * True in the tablet app; on the web only with `localStorage['hedefokul.topTabs'] = '1'` (preview / live checks).
 * Callers still apply it only at tablet widths (≥ 769px).
 */
export function usesTabletLayout(): boolean {
  if (isTabletApp()) {
    return true;
  }
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(TABLET_LAYOUT_PREVIEW_KEY) === '1';
  } catch {
    return false;
  }
}
