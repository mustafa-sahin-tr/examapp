import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AccountComponent } from './account.component';
import { AccountHubService } from '../../services/account-hub.service';
import { AuthService } from '../../services/auth.service';
import { translocoTestingModule } from '../../shared/testing/transloco-testing';
import { WEB_APP_VERSION } from '../../platform/app-version.service';

describe('AccountComponent (issue #1381)', () => {
    function render(roles: string[] = ['Student']) {
        TestBed.configureTestingModule({
            imports: [AccountComponent, translocoTestingModule()],
            providers: [provideRouter([]), { provide: AuthService, useValue: { hasRealmRole: (r: string) => roles.includes(r), logout: vi.fn() } }],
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
});
