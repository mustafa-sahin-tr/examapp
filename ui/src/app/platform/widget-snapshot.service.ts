import { Injectable } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';

import { isTabletApp } from './platform-urls';
import { WidgetSnapshot } from './widget-snapshot';

interface WidgetBridgePlugin {
  update(options: { json: string }): Promise<void>;
  clear(): Promise<void>;
}

const WidgetBridge = registerPlugin<WidgetBridgePlugin>('WidgetBridge');

/** The last snapshot on the device, so a part written by one page keeps the others' parts. */
const STORAGE_KEY = 'hedefokul.widgetSnapshot';

/**
 * Issue #1452: hands the iOS home screen widgets their data. Pages publish their part (Today: list + streak, Progress map:
 * topics); the parts are merged with the last snapshot and sent to the native `WidgetBridge` (iOS: shared App Group, Android:
 * the app's SharedPreferences), which stores them and redraws the widgets. Only in the tablet app; on the web every call is a no-op.
 */
@Injectable({ providedIn: 'root' })
export class WidgetSnapshotService {
  readonly enabled = isTabletApp() && ['ios', 'android'].includes(Capacitor.getPlatform());

  publish(part: Partial<Pick<WidgetSnapshot, 'today' | 'streak' | 'progress'>>, lang: string): void {
    if (!this.enabled) return;
    const snapshot: WidgetSnapshot = { ...this.read(), ...part, v: 1, lang, updatedAt: new Date().toISOString() };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    } catch {
      // Storage may be unavailable; the widget still gets this snapshot.
    }
    void WidgetBridge.update({ json: JSON.stringify(snapshot) }).catch(() => undefined);
  }

  /** Sign-out: the widgets show "open the app" again. */
  clear(): void {
    if (!this.enabled) return;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    void WidgetBridge.clear().catch(() => undefined);
  }

  private read(): WidgetSnapshot {
    const empty: WidgetSnapshot = { v: 1, updatedAt: '', lang: 'tr', today: null, streak: null, progress: null };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? { ...empty, ...(JSON.parse(raw) as Partial<WidgetSnapshot>) } : empty;
    } catch {
      return empty;
    }
  }
}
