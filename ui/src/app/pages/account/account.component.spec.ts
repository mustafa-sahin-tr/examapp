import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AccountComponent } from './account.component';
import { AccountHubService } from '../../services/account-hub.service';
import { AuthService } from '../../services/auth.service';
import { translocoTestingModule } from '../../shared/testing/transloco-testing';
import { WEB_APP_VERSION } from '../../platform/app-version.service';
import { signal } from '@angular/core';
import { StudyReminderService } from '../../platform/study-reminder.service';

describe('AccountComponent (issue #1381)', () => {
    function render(roles: string[] = ['Student'], reminder?: Partial<StudyReminderService>) {
        TestBed.configureTestingModule({
            imports: [AccountComponent, translocoTestingModule()],
            providers: [
                provideRouter([]),
                { provide: AuthService, useValue: { hasRealmRole: (r: string) => roles.includes(r), logout: vi.fn() } },
                ...(reminder ? [{ provide: StudyReminderService, useValue: reminder }] : []),
            ],
        });
        const hub = TestBed.inject(AccountHubService);
        hub.profile.set({ name: 'Ali Yıldız', initials: 'AY', avatarUrl: '', roleKey: 'student', gradeName: '5. Sınıf' });
        hub.rows.set([
            { id: 'badges', labelKey: 'menu.badges', icon: 'military_tech', route: '/badges', badge: 0 },
            { id: 'teacher-messages', labelKey: 'menu.teacherMessages', icon: 'forum', route: '/teacher-messages', badge: 3 },
        ]);
        const fixture = TestBed.createComponent(AccountComponent);
        fixture.detectChanges();
        return { fixture, hub, el: fixture.nativeElement as HTMLElement };
    }

    it('listsWhoIsSignedIn_TheMoreRows_Version_AndSignOut', () => {
        const { el, hub } = render();
        expect(el.querySelector('[data-testid="account-who"]')?.textContent).toContain('Ali Yıldız');
        const row = el.querySelector('[data-testid="account-row-teacher-messages"]');
        expect(row?.getAttribute('href')).toBe('/teacher-messages');
        expect(row?.textContent).toContain('3');
        expect(el.querySelector('[data-testid="account-row-profile"]')).not.toBeNull();
        expect(el.querySelector('[data-testid="account-version"]')?.textContent?.trim()).toBe(WEB_APP_VERSION);

        const logout = vi.spyOn(hub, 'logout').mockResolvedValue(undefined);
        (el.querySelector('[data-testid="account-logout"]') as HTMLButtonElement).click();
        expect(logout).toHaveBeenCalled();
    });

    it('student_HasProfileSubscriptionNotifications_AndThemeLanguagePreferences', () => {
        const { el } = render();
        expect(el.querySelector('[data-testid="account-row-subscription"]')).not.toBeNull();
        expect(el.querySelector('[data-testid="account-row-notifications"]')).not.toBeNull();
        expect(el.querySelector('[data-testid="account-preferences"] #ump-theme')).not.toBeNull();
        expect(el.querySelector('[data-testid="account-preferences"] #ump-language')).not.toBeNull();
    });

    it('parentOnly_HasNoSubscriptionRow_NorStudentProfile (#1029)', () => {
        const { el } = render(['Parent']);
        expect(el.querySelector('[data-testid="account-row-subscription"]')).toBeNull();
        expect(el.querySelector('[data-testid="account-row-profile"]')).toBeNull();
    });

    it('web_HasNoStudyReminder (#1462)', () => {
        const { el } = render();
        expect(el.querySelector('[data-testid="account-reminder"]')).toBeNull();
    });

    it('tabletStudent_TurnsTheReminderOn_ThenShowsTheTime (#1462)', async () => {
        const settings = signal({ enabled: false, time: '19:00' });
        const setEnabled = vi.fn(async (on: boolean) => {
            settings.set({ enabled: on, time: '19:00' });
            return true;
        });
        const setTime = vi.fn(async () => undefined);
        const { el, fixture } = render(['Student'], { supported: true, settings, permission: signal('prompt'), setEnabled, setTime } as never);
        expect(el.querySelector('[data-testid="account-reminder-time"]')).toBeNull();

        (el.querySelector('[data-testid="account-reminder-toggle"] button') as HTMLButtonElement).click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(setEnabled).toHaveBeenCalledWith(true);
        const time = el.querySelector('[data-testid="account-reminder-time"]') as HTMLInputElement;
        expect(time.value).toBe('19:00');

        time.value = '07:30';
        time.dispatchEvent(new Event('change'));
        expect(setTime).toHaveBeenCalledWith('07:30');
        expect(el.querySelector('[data-testid="account-reminder-denied"]')).toBeNull();
    });

    it('permissionRefused_TurnsTheSwitchBackOff_AndExplains (#1462)', async () => {
        const setEnabled = vi.fn(async () => false);
        const { el, fixture } = render(['Student'], {
            supported: true, settings: signal({ enabled: false, time: '19:00' }), permission: signal('denied'), setEnabled, setTime: vi.fn(),
        } as never);
        (el.querySelector('[data-testid="account-reminder-toggle"] button') as HTMLButtonElement).click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(el.querySelector('[data-testid="account-reminder-denied"]')).not.toBeNull();
        expect(el.querySelector('[data-testid="account-reminder-time"]')).toBeNull();
    });

    it('parentOnTablet_HasNoStudyReminder (#1462)', () => {
        const { el } = render(['Parent'], { supported: true, settings: signal({ enabled: false, time: '19:00' }), permission: signal('prompt') } as never);
        expect(el.querySelector('[data-testid="account-reminder"]')).toBeNull();
    });
});
