import { Injectable, NgZone, inject } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { catchError, distinctUntilChanged, firstValueFrom, of } from 'rxjs';

import { AuthService } from '../services/auth.service';
import { EntitlementStateService } from '../services/entitlement-state.service';
import { TopicPerformanceService } from '../services/topic-performance.service';
import { WeeklyStreak } from '../models/weekly-streak.model';
import { TodayDataService } from '../pages/today/today-data.service';
import { TodayItem } from '../pages/today/today-items';
import { isTabletApp } from './platform-urls';
import { StudyReminderService } from './study-reminder.service';
import { Translate, progressPart, streakPart, todayPart } from './widget-snapshot';
import { WidgetSnapshotService } from './widget-snapshot.service';

/** A refresh within this window after the last one is skipped (the app often goes background / foreground quickly). */
export const REFRESH_MIN_INTERVAL_MS = 60_000;

/**
 * Issue #1462: the widgets and the study reminder are fed when the tablet app opens or comes back to the foreground, not only
 * on the Today / Progress map screens. Failures are silent; the widget keeps its last snapshot.
 */
@Injectable({ providedIn: 'root' })
export class WidgetRefreshService {
  private readonly auth = inject(AuthService);
  private readonly zone = inject(NgZone);
  private readonly transloco = inject(TranslocoService);
  private readonly today = inject(TodayDataService);
  private readonly topics = inject(TopicPerformanceService);
  private readonly entitlements = inject(EntitlementStateService);
  private readonly widget = inject(WidgetSnapshotService);
  private readonly reminder = inject(StudyReminderService);

  private lastRun = 0;
  private running = false;

  /** App initializer (tablet app): refresh on sign-in / session restore and on every return to the foreground. */
  async init(): Promise<void> {
    if (!isTabletApp()) return;
    this.auth.isAuthenticated$.pipe(distinctUntilChanged()).subscribe((signedIn) => {
      if (signedIn) void this.refresh(true);
    });
    try {
      const { App } = await import('@capacitor/app');
      await App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) this.zone.run(() => void this.refresh());
      });
    } catch {
      // No app plugin: only the sign-in refresh.
    }
  }

  /** Publishes the Today part of the widget and reschedules the reminder (also called by the Today screen). */
  publishToday(items: TodayItem[], streak: WeeklyStreak | null, translate: Translate): void {
    const part = todayPart(items, translate);
    this.widget.publish({ today: part, streak: streakPart(streak) }, this.transloco.getActiveLang());
    void this.reminder.reschedule(part ? { open: part.open, next: part.next?.title ?? null } : null);
  }

  async refresh(force = false): Promise<void> {
    if (!this.auth.getToken() || this.running) return;
    const now = Date.now();
    if (!force && now - this.lastRun < REFRESH_MIN_INTERVAL_MS) return;
    this.running = true;
    this.lastRun = now;
    try {
      const lang = this.transloco.getActiveLang();
      await firstValueFrom(this.transloco.selectTranslation(`today/${lang}`));
      const today = await firstValueFrom(this.today.load(false));
      this.publishToday(today.items, today.streak, (key, params) => this.transloco.translate(`today.${key}`, params, lang));
      if (this.entitlements.has('analytics')) {
        const map = await firstValueFrom(this.topics.getMyProgressMap().pipe(catchError(() => of(null))));
        if (map) this.widget.publish({ progress: progressPart(map) }, lang);
      }
    } catch {
      // Offline or signed out meanwhile: keep the last snapshot.
    } finally {
      this.running = false;
    }
  }
}
