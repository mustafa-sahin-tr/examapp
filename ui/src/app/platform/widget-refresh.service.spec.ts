import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of, throwError } from 'rxjs';

import { AuthService } from '../services/auth.service';
import { EntitlementStateService } from '../services/entitlement-state.service';
import { TopicPerformanceService } from '../services/topic-performance.service';
import { TodayDataService } from '../pages/today/today-data.service';
import { TodayItem } from '../pages/today/today-items';
import { translocoTestingModule } from '../shared/testing/transloco-testing';
import { StudyReminderService } from './study-reminder.service';
import { WidgetRefreshService } from './widget-refresh.service';
import { WidgetSnapshotService } from './widget-snapshot.service';

const item = (over: Partial<TodayItem>): TodayItem => ({
  key: 'a', kind: 'assignment', title: 'Kesirler testi', detailKey: 'detail.dueTomorrow', detailParams: { teacher: 'Elif' },
  done: false, urgent: true, minutes: 25, route: '/test/1', ...over,
});

describe('WidgetRefreshService (#1462)', () => {
  function setup(opts: { token?: string | null; analytics?: boolean; todayFails?: boolean } = {}) {
    const publish = vi.fn();
    const reschedule = vi.fn(async () => undefined);
    const load = vi.fn(() =>
      opts.todayFails ? throwError(() => new Error('offline')) : of({ now: new Date(), items: [item({}), item({ key: 'b', done: true })], streak: null, intention: null }),
    );
    const getMyProgressMap = vi.fn(() => of({ subjects: [], topics: [], next: { focus: null, stretch: null, keep: null } }));
    TestBed.configureTestingModule({
      imports: [translocoTestingModule()],
      providers: [
        { provide: AuthService, useValue: { getToken: () => (opts.token === undefined ? 'jwt' : opts.token), isAuthenticated$: new BehaviorSubject(false) } },
        { provide: TodayDataService, useValue: { load } },
        { provide: TopicPerformanceService, useValue: { getMyProgressMap } },
        { provide: EntitlementStateService, useValue: { has: (f: string) => f === 'analytics' && opts.analytics !== false } },
        { provide: WidgetSnapshotService, useValue: { publish } },
        { provide: StudyReminderService, useValue: { reschedule } },
      ],
    });
    return { service: TestBed.inject(WidgetRefreshService), publish, reschedule, load, getMyProgressMap };
  }

  it('refresh_PublishesTodayAndProgress_AndReschedulesTheReminder', async () => {
    const { service, publish, reschedule, load } = setup();
    await service.refresh();
    expect(load).toHaveBeenCalledWith(false);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[0][0].today).toMatchObject({ open: 1, done: 1 });
    expect(publish.mock.calls[1][0].progress).toMatchObject({ movedUp: 0, topics: [] });
    expect(reschedule).toHaveBeenCalledWith({ open: 1, next: 'Kesirler testi' });
  });

  it('secondRefreshWithinAMinute_IsSkipped_UnlessForced', async () => {
    const { service, load } = setup();
    await service.refresh();
    await service.refresh();
    expect(load).toHaveBeenCalledTimes(1);
    await service.refresh(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('signedOut_DoesNothing', async () => {
    const { service, load } = setup({ token: null });
    await service.refresh();
    expect(load).not.toHaveBeenCalled();
  });

  it('noAnalyticsPlan_SkipsTheProgressMap', async () => {
    const { service, getMyProgressMap, publish } = setup({ analytics: false });
    await service.refresh();
    expect(getMyProgressMap).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('offline_KeepsTheLastSnapshot', async () => {
    const { service, publish, reschedule } = setup({ todayFails: true });
    await service.refresh();
    expect(publish).not.toHaveBeenCalled();
    expect(reschedule).not.toHaveBeenCalled();
  });
});
