import { REMINDER_ID_BASE, ReminderTexts, parseReminderSettings, reminderSchedule } from './study-reminder';

describe('study reminder schedule (#1462)', () => {
  const texts: ReminderTexts = {
    title: 'Çalışma zamanı',
    left: (count, next) => `${count} kaldı${next ? ` · ${next}` : ''}`,
    generic: 'Listene bak',
  };
  const on = { enabled: true, time: '19:00' };

  it('beforeTheTime_TodayNamesWhatIsLeft_ThenSixGenericDays', () => {
    const now = new Date(2026, 11, 17, 10, 0);
    const list = reminderSchedule(on, { open: 3, next: 'Matematik ödevi' }, now, texts);
    expect(list.length).toBe(7);
    expect(list[0]).toEqual({ id: REMINDER_ID_BASE, at: new Date(2026, 11, 17, 19, 0), title: 'Çalışma zamanı', body: '3 kaldı · Matematik ödevi' });
    expect(list[1].body).toBe('Listene bak');
    expect(list[6].at).toEqual(new Date(2026, 11, 23, 19, 0));
    expect(list[6].id).toBe(REMINDER_ID_BASE + 6);
  });

  it('allDoneToday_SkipsToday', () => {
    const list = reminderSchedule(on, { open: 0, next: null }, new Date(2026, 11, 17, 10, 0), texts);
    expect(list.length).toBe(6);
    expect(list[0].at).toEqual(new Date(2026, 11, 18, 19, 0));
  });

  it('afterTheTime_StartsTomorrow', () => {
    const list = reminderSchedule(on, { open: 2, next: null }, new Date(2026, 11, 17, 19, 0), texts);
    expect(list[0].at).toEqual(new Date(2026, 11, 18, 19, 0));
    expect(list[0].body).toBe('Listene bak');
  });

  it('unknownList_TodayIsGeneric', () => {
    const list = reminderSchedule(on, null, new Date(2026, 11, 17, 8, 0), texts);
    expect(list[0].body).toBe('Listene bak');
  });

  it('off_OrBadTime_SchedulesNothing', () => {
    const now = new Date(2026, 11, 17, 8, 0);
    expect(reminderSchedule({ enabled: false, time: '19:00' }, null, now, texts)).toEqual([]);
    expect(reminderSchedule({ enabled: true, time: '25:00' }, null, now, texts)).toEqual([]);
  });

  it('parseSettings_DefaultsOnMissingOrBadValues', () => {
    expect(parseReminderSettings(null)).toEqual({ enabled: false, time: '19:00' });
    expect(parseReminderSettings('{bad')).toEqual({ enabled: false, time: '19:00' });
    expect(parseReminderSettings('{"enabled":true,"time":"7:5"}')).toEqual({ enabled: true, time: '19:00' });
    expect(parseReminderSettings('{"enabled":true,"time":"07:30"}')).toEqual({ enabled: true, time: '07:30' });
  });
});
