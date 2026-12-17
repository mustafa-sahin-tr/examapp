/** Issue #1462: the daily study reminder's settings and schedule (pure, tested without the native plugin). */

export interface StudyReminderSettings {
  enabled: boolean;
  /** Local time, `HH:mm`. */
  time: string;
}

export const DEFAULT_REMINDER: StudyReminderSettings = { enabled: false, time: '19:00' };

/** How many days ahead are scheduled; every refresh (app open, Today screen) reschedules them. */
export const REMINDER_DAYS = 7;

/** Notification ids `146200 … 146206` (one per day offset), so a reschedule replaces exactly these. */
export const REMINDER_ID_BASE = 146200;

export const REMINDER_IDS = Array.from({ length: REMINDER_DAYS }, (_, i) => REMINDER_ID_BASE + i);

/** What is left today: the open count and the next item's title, or null when nothing is known (not loaded yet). */
export interface ReminderToday {
  open: number;
  next: string | null;
}

export interface ReminderTexts {
  title: string;
  /** Today, items left. */
  left: (count: number, next: string | null) => string;
  /** Later days (and today when the list is unknown). */
  generic: string;
}

export interface ScheduledReminder {
  id: number;
  at: Date;
  title: string;
  body: string;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTime(value: string): boolean {
  return TIME_PATTERN.test(value);
}

/**
 * The next `REMINDER_DAYS` reminders at the chosen time. Today's reminder is skipped when its time has passed or the Today list
 * is empty / all done; when the list is unknown, today gets the generic text.
 */
export function reminderSchedule(settings: StudyReminderSettings, today: ReminderToday | null, now: Date, texts: ReminderTexts): ScheduledReminder[] {
  const match = TIME_PATTERN.exec(settings.time);
  if (!settings.enabled || !match) return [];
  const [hours, minutes] = [Number(match[1]), Number(match[2])];
  const result: ScheduledReminder[] = [];
  for (let offset = 0; offset < REMINDER_DAYS; offset++) {
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hours, minutes, 0, 0);
    if (at.getTime() <= now.getTime()) continue;
    let body = texts.generic;
    if (offset === 0 && today) {
      if (today.open === 0) continue;
      body = texts.left(today.open, today.next);
    }
    result.push({ id: REMINDER_ID_BASE + offset, at, title: texts.title, body });
  }
  return result;
}

export function parseReminderSettings(raw: string | null): StudyReminderSettings {
  if (!raw) return DEFAULT_REMINDER;
  try {
    const value = JSON.parse(raw) as Partial<StudyReminderSettings>;
    return {
      enabled: value.enabled === true,
      time: typeof value.time === 'string' && isValidTime(value.time) ? value.time : DEFAULT_REMINDER.time,
    };
  } catch {
    return DEFAULT_REMINDER;
  }
}
