import { Injectable, Injector, NgZone, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';

import { isTabletApp } from './platform-urls';
import {
  REMINDER_IDS,
  ReminderToday,
  StudyReminderSettings,
  isValidTime,
  parseReminderSettings,
  reminderSchedule,
} from './study-reminder';

const STORAGE_KEY = 'hedefokul.studyReminder';

export type ReminderPermission = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale' | 'unknown';

/**
 * Issue #1462: the daily study reminder as local notifications (tablet app only). The setting lives on the device; the next
 * seven days are scheduled and replaced on every refresh with the latest Today list. Tapping a reminder opens `/today`.
 */
@Injectable({ providedIn: 'root' })
export class StudyReminderService {
  // Router and Transloco are resolved when used: AuthService injects this service (sign-out cancels), and must stay light.
  private readonly injector = inject(Injector);
  private readonly zone = inject(NgZone);

  readonly supported = isTabletApp();
  readonly settings = signal<StudyReminderSettings>(this.readSettings());
  readonly permission = signal<ReminderPermission>('unknown');

  /** The last known Today list, so changing the time keeps today's text. */
  private lastToday: ReminderToday | null = null;

  /** App initializer: tapping a reminder opens the Today screen. */
  async init(): Promise<void> {
    if (!this.supported) return;
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      await LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
        if (REMINDER_IDS.includes(event.notification.id)) {
          this.zone.run(() => void this.injector.get(Router).navigateByUrl('/today'));
        }
      });
      this.permission.set((await LocalNotifications.checkPermissions()).display);
    } catch {
      // Plugin missing in an older native build: the reminder row stays hidden-able via `permission`.
    }
  }

  /** Turns the reminder on (asks for permission) or off; returns false when permission was refused. */
  async setEnabled(enabled: boolean): Promise<boolean> {
    if (!this.supported) return false;
    if (enabled) {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      let state = (await LocalNotifications.checkPermissions()).display;
      if (state !== 'granted' && state !== 'denied') {
        state = (await LocalNotifications.requestPermissions()).display;
      }
      this.permission.set(state);
      if (state !== 'granted') {
        this.save({ ...this.settings(), enabled: false });
        return false;
      }
    }
    this.save({ ...this.settings(), enabled });
    await this.reschedule(this.lastToday);
    return true;
  }

  async setTime(time: string): Promise<void> {
    if (!isValidTime(time)) return;
    this.save({ ...this.settings(), time });
    await this.reschedule(this.lastToday);
  }

  /** Replaces the scheduled reminders; `today` is the current Today list (null when it could not be loaded). */
  async reschedule(today: ReminderToday | null): Promise<void> {
    if (!this.supported) return;
    if (today) this.lastToday = today;
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      await LocalNotifications.cancel({ notifications: REMINDER_IDS.map((id) => ({ id })) });
      const settings = this.settings();
      if (!settings.enabled) return;
      const transloco = this.injector.get(TranslocoService);
      const t = (key: string, params?: Record<string, unknown>) => transloco.translate(`studyReminder.${key}`, params);
      const reminders = reminderSchedule(settings, this.lastToday, new Date(), {
        title: t('title'),
        left: (count, next) => (next ? t('leftWithNext', { count, next }) : t('left', { count })),
        generic: t('generic'),
      });
      if (!reminders.length) return;
      await LocalNotifications.schedule({
        notifications: reminders.map((r) => ({ id: r.id, title: r.title, body: r.body, schedule: { at: r.at, allowWhileIdle: true } })),
      });
    } catch {
      // Not allowed or plugin missing: nothing to schedule.
    }
  }

  /** Sign-out: no reminders for a signed-out device; the setting stays for the next sign-in. */
  async cancelAll(): Promise<void> {
    this.lastToday = null;
    if (!this.supported) return;
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      await LocalNotifications.cancel({ notifications: REMINDER_IDS.map((id) => ({ id })) });
    } catch {
      // ignore
    }
  }

  private save(settings: StudyReminderSettings): void {
    this.settings.set(settings);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Storage unavailable: the setting lasts until the app closes.
    }
  }

  private readSettings(): StudyReminderSettings {
    try {
      return parseReminderSettings(localStorage.getItem(STORAGE_KEY));
    } catch {
      return parseReminderSettings(null);
    }
  }
}
