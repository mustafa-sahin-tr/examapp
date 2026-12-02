import type { MockedObject } from "vitest";
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, throwError } from 'rxjs';

import { DashboardComponent } from './dashboard.component';
import { AssignedWorksheet } from '../../models/assignment';
import { TestService } from '../../services/test.service';
import { Paged, Test } from '../../models/test-instance';
import { BadgeService, BadgeProgressItem, BadgeProgressResponse } from '../../services/badge.service';
import { StudentResetService } from '../../services/student-reset.service';
import { StudentService } from '../../services/student.service';
import { LocaleService } from '../../services/locale.service';
import { FlashcardService } from '../../services/flashcard.service';
import { CoachService } from '../../services/coach.service';
import { PracticeService } from '../../services/practice.service';
import { AuthService, UserProfile } from '../../services/auth.service';
import { StudentParentService } from '../../services/student-parent.service';
import { DailySet } from '../../models/practice';
import { TranslocoTestingModule } from '@jsverse/transloco';
import trTranslations from '../../../../public/i18n/tr.json';
import { DEFAULT_LOCALE, SUPPORTED_LOCALE_CODES, localeDefinitionOf } from '../../models/locale';

/** Tarih biçimi tarayıcı diline bağlı kalmasın: aktif dil sabit 'tr' (issue #188 kompakt kart bitiş etiketi). */
const localeServiceStub = {
    locale: signal('tr' as const).asReadonly(),
    localeDefinition: signal(localeDefinitionOf('tr')).asReadonly(),
};

/**
 * Testler Turkce metinleri dogrudan assert ettigi icin gercek `public/i18n/tr.json` sozlugu yuklenir
 * (issue #180) — sozlukteki bir anahtar bozulursa test kirilir, sahte ceviri kullanilmaz.
 */
const translocoTesting = TranslocoTestingModule.forRoot({
    langs: { tr: trTranslations },
    translocoConfig: {
        availableLangs: [...SUPPORTED_LOCALE_CODES],
        defaultLang: DEFAULT_LOCALE,
    },
    preloadLangs: true,
});

/** Fixed "now" so relative last-login labels are deterministic. */
const NOW_ISO = '2026-09-09T12:00:00Z';

function buildBadge(overrides: Partial<BadgeProgressItem>): BadgeProgressItem {
    return {
        badgeDefinitionId: 'id',
        name: 'name',
        description: 'desc',
        iconUrl: 'icon.svg',
        pathKey: null,
        pathName: null,
        pathOrder: null,
        currentValue: 0,
        targetValue: 10,
        isCompleted: false,
        earnedDateUtc: null,
        ...overrides,
    };
}

function badgeProgressResponse(badges: BadgeProgressItem[]): BadgeProgressResponse {
    return {
        summary: {
            userId: 1,
            totalQuestions: 0,
            correctQuestions: 0,
            accuracyPercentage: 0,
            totalPoints: 0,
            currentCorrectStreak: 0,
            bestCorrectStreak: 0,
            totalTimeSeconds: 0,
            totalActiveDays: 0,
            currentActivityStreak: 0,
            bestActivityStreak: 0,
            lastAnsweredAtUtc: null,
            lastUpdatedUtc: null,
        },
        badgeProgress: badges,
        subjectBreakdown: [],
    };
}

function dailySetFixture(overrides: Partial<DailySet> = {}): DailySet {
    return {
        date: '2026-09-09',
        status: 'NotStarted',
        total: 5,
        targetCount: 5,
        answered: 0,
        correct: 0,
        wrong: 0,
        skipped: 0,
        sessionId: null,
        scope: null,
        ...overrides,
    };
}

describe('DashboardComponent', () => {
    let component: DashboardComponent;
    let testServiceSpy: MockedObject<TestService>;
    let badgeServiceSpy: MockedObject<BadgeService>;
    let studentServiceSpy: MockedObject<StudentService>;
    let flashcardServiceSpy: { getDueCount: ReturnType<typeof vi.fn> };
    let practiceServiceSpy: MockedObject<PracticeService>;
    let authUser: WritableSignal<UserProfile | null>;

    function createComponent(): DashboardComponent {
        const fixture = TestBed.createComponent(DashboardComponent);
        return fixture.componentInstance;
    }

    beforeEach(() => {
        localStorage.removeItem('user');
        authUser = signal<UserProfile | null>({ id: 16 } as UserProfile);
        testServiceSpy = {
            getActiveAssignments: vi.fn().mockName("TestService.getActiveAssignments"),
            listWorksheets: vi.fn().mockName("TestService.listWorksheets")
        } as unknown as MockedObject<TestService>;
        badgeServiceSpy = {
            getUserActivity: vi.fn().mockName("BadgeService.getUserActivity"),
            getUserBadgeProgress: vi.fn().mockName("BadgeService.getUserBadgeProgress")
        } as unknown as MockedObject<BadgeService>;
        studentServiceSpy = {
            getLastLogin: vi.fn().mockName("StudentService.getLastLogin")
        } as unknown as MockedObject<StudentService>;

        testServiceSpy.getActiveAssignments.mockReturnValue(of([]));
        testServiceSpy.listWorksheets.mockReturnValue(of({ items: [], totalCount: 0, pageNumber: 1, pageSize: 12 } as unknown as Paged<Test>));
        badgeServiceSpy.getUserActivity.mockReturnValue(of({ userId: 16, startDateUtc: NOW_ISO, endDateUtc: NOW_ISO, days: [] }));
        badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(badgeProgressResponse([])));
        studentServiceSpy.getLastLogin.mockReturnValue(of({ lastLoginAtUtc: null }));
        practiceServiceSpy = {
            getDailySet: vi.fn().mockName("PracticeService.getDailySet"),
            getDueReview: vi.fn().mockName("PracticeService.getDueReview")
        } as unknown as MockedObject<PracticeService>;
        practiceServiceSpy.getDailySet.mockReturnValue(of(dailySetFixture()));
        practiceServiceSpy.getDueReview.mockReturnValue(of({ totalCount: 0, items: [] }));
        flashcardServiceSpy = { getDueCount: vi.fn().mockReturnValue(of(0)) };

        TestBed.configureTestingModule({
            imports: [DashboardComponent, translocoTesting],
            providers: [
                { provide: TestService, useValue: testServiceSpy },
                { provide: FlashcardService, useValue: flashcardServiceSpy },
                { provide: CoachService, useValue: { getMyGoals: () => of([]) } },
                { provide: BadgeService, useValue: badgeServiceSpy },
                { provide: StudentResetService, useValue: {
                        resetMyData: vi.fn().mockName("StudentResetService.resetMyData")
                    } },
                { provide: StudentService, useValue: studentServiceSpy },
                { provide: LocaleService, useValue: localeServiceStub },
                { provide: PracticeService, useValue: practiceServiceSpy },
                { provide: Router, useValue: {
                        navigate: vi.fn().mockName("Router.navigate")
                    } },
                // Issue #361: okul onayı bandı reaktif profili okur (bekleyen üyelik yok → render edilmez).
                { provide: AuthService, useValue: { user: authUser } },
                // Issue #440/#441: veli durumu kartı (durum yok → render edilmez; HTTP yok).
                { provide: StudentParentService, useValue: {
                        resend: vi.fn().mockName("StudentParentService.resend"),
                        reload: vi.fn().mockName("StudentParentService.reload")
                    } },
            ],
        });
    });

    let clockInstalled = false;

    afterEach(() => {
        if (clockInstalled) {
            vi.useRealTimers();
            clockInstalled = false;
        }
    });

    describe('continue shelf (issue #1381)', () => {
        it('startedTests_ShowShelfWithProgress_SeeAllOpensInProgressTab', () => {
            testServiceSpy.listWorksheets.mockReturnValue(of({
                items: [{ id: 7, name: 'Fractions', imageUrl: '', questionCount: 10,
                    instance: { totalQuestions: 10, correctAnswers: 3, wrongAnswers: 1 } }],
                totalCount: 1, pageNumber: 1, pageSize: 12,
            } as unknown as Paged<Test>));
            const fixture = TestBed.createComponent(DashboardComponent);
            fixture.detectChanges();
            const el: HTMLElement = fixture.nativeElement;
            expect(el.querySelector('[data-test="continue-shelf"]')).not.toBeNull();
            expect(fixture.componentInstance.progressPercent(fixture.componentInstance.continueTests()[0])).toBe(40);
            (el.querySelector('[data-test="continue-see-all"]') as HTMLButtonElement).click();
            expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/tests'], { queryParams: { tab: 'inprogress' } });
        });

        it('noStartedTests_HidesShelf', () => {
            const fixture = TestBed.createComponent(DashboardComponent);
            fixture.detectChanges();
            expect(fixture.nativeElement.querySelector('[data-test="continue-shelf"]')).toBeNull();
        });
    });

    describe('lastLoginLabel', () => {
        beforeEach(() => {
            vi.useFakeTimers();
            clockInstalled = true;
            vi.setSystemTime(new Date(NOW_ISO));
        });

        it('lastLoginLabel_OneDayAgo_ReturnsDayLabel', () => {
            studentServiceSpy.getLastLogin.mockReturnValue(of({ lastLoginAtUtc: '2026-09-08T12:00:00Z' }));
            component = createComponent();

            component.ngOnInit();

            expect(component.lastLoginLabel()).toBe('1 gün önce');
        });

        it('lastLoginLabel_TwoHoursAgo_ReturnsHourLabel', () => {
            studentServiceSpy.getLastLogin.mockReturnValue(of({ lastLoginAtUtc: '2026-09-09T10:00:00Z' }));
            component = createComponent();

            component.ngOnInit();

            expect(component.lastLoginLabel()).toBe('2 saat önce');
        });

        it('lastLoginLabel_FiveMinutesAgo_ReturnsMinuteLabel', () => {
            studentServiceSpy.getLastLogin.mockReturnValue(of({ lastLoginAtUtc: '2026-09-09T11:55:00Z' }));
            component = createComponent();

            component.ngOnInit();

            expect(component.lastLoginLabel()).toBe('5 dakika önce');
        });

        it('lastLoginLabel_JustNow_ReturnsAzOnceLabel', () => {
            studentServiceSpy.getLastLogin.mockReturnValue(of({ lastLoginAtUtc: NOW_ISO }));
            component = createComponent();

            component.ngOnInit();

            expect(component.lastLoginLabel()).toBe('az önce');
        });

        it('lastLoginLabel_LastLoginAtUtcIsNull_ReturnsNull', () => {
            studentServiceSpy.getLastLogin.mockReturnValue(of({ lastLoginAtUtc: null }));
            component = createComponent();

            component.ngOnInit();

            expect(component.lastLoginAtUtc()).toBeNull();
            expect(component.lastLoginLabel()).toBeNull();
        });
    });

    describe('loadLastLogin error handling', () => {
        it('ngOnInit_GetLastLoginFails_LastLoginAtUtcStaysNullWithoutThrowing', () => {
            studentServiceSpy.getLastLogin.mockReturnValue(throwError(() => new Error('network down')));
            component = createComponent();

            expect(() => component.ngOnInit()).not.toThrow();

            expect(component.lastLoginAtUtc()).toBeNull();
            expect(component.lastLoginLabel()).toBeNull();
        });
    });

    describe('upcomingBadges', () => {
        it('upcomingBadges_MixOfCompletedAndIncomplete_ExcludesCompletedSortsByRemainingAscAndLimitsToThree', () => {
            const badges = [
                buildBadge({ badgeDefinitionId: 'far', currentValue: 10, targetValue: 100, isCompleted: false }), // remaining 90
                buildBadge({ badgeDefinitionId: 'done', currentValue: 10, targetValue: 10, isCompleted: true }),
                buildBadge({ badgeDefinitionId: 'near', currentValue: 9, targetValue: 10, isCompleted: false }), // remaining 1
                buildBadge({ badgeDefinitionId: 'mid', currentValue: 5, targetValue: 10, isCompleted: false }), // remaining 5
                buildBadge({ badgeDefinitionId: 'furthest', currentValue: 0, targetValue: 200, isCompleted: false }), // remaining 200
            ];
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(badgeProgressResponse(badges)));
            component = createComponent();

            component.ngOnInit();

            const upcoming = component.upcomingBadges();
            expect(upcoming.length).toBe(3);
            expect(upcoming.map((item) => item.badge.badgeDefinitionId)).toEqual(['near', 'mid', 'far']);
            expect(upcoming.some((item) => item.badge.badgeDefinitionId === 'done')).toBe(false);
        });

        it('upcomingBadges_IncompleteBadge_ComputesPercentFromCurrentAndTarget', () => {
            const badges = [buildBadge({ badgeDefinitionId: 'half', currentValue: 5, targetValue: 10, isCompleted: false })];
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(badgeProgressResponse(badges)));
            component = createComponent();

            component.ngOnInit();

            expect(component.upcomingBadges()[0].percent).toBe(50);
            expect(component.upcomingBadges()[0].remaining).toBe(5);
        });
    });

    describe('allBadgesCompleted', () => {
        it('allBadgesCompleted_AllBadgesCompleted_ReturnsTrueAndUpcomingBadgesEmpty', () => {
            const badges = [
                buildBadge({ badgeDefinitionId: 'a', currentValue: 10, targetValue: 10, isCompleted: true }),
                buildBadge({ badgeDefinitionId: 'b', currentValue: 5, targetValue: 5, isCompleted: true }),
            ];
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(badgeProgressResponse(badges)));
            component = createComponent();

            component.ngOnInit();

            expect(component.allBadgesCompleted()).toBe(true);
            expect(component.upcomingBadges()).toEqual([]);
        });

        it('allBadgesCompleted_SomeBadgesIncomplete_ReturnsFalse', () => {
            const badges = [
                buildBadge({ badgeDefinitionId: 'a', currentValue: 10, targetValue: 10, isCompleted: true }),
                buildBadge({ badgeDefinitionId: 'b', currentValue: 1, targetValue: 5, isCompleted: false }),
            ];
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(badgeProgressResponse(badges)));
            component = createComponent();

            component.ngOnInit();

            expect(component.allBadgesCompleted()).toBe(false);
        });

        it('allBadgesCompleted_NoBadgesAtAll_ReturnsFalse', () => {
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(badgeProgressResponse([])));
            component = createComponent();

            component.ngOnInit();

            expect(component.allBadgesCompleted()).toBe(false);
        });
    });

    describe('earnedBadges (regression)', () => {
        it('earnedBadges_MixOfCompletedAndIncomplete_ContainsOnlyCompletedSortedByEarnedDateDesc', () => {
            const badges = [
                buildBadge({
                    badgeDefinitionId: 'older',
                    isCompleted: true,
                    earnedDateUtc: '2026-01-01T00:00:00Z',
                }),
                buildBadge({ badgeDefinitionId: 'incomplete', isCompleted: false, earnedDateUtc: null }),
                buildBadge({
                    badgeDefinitionId: 'newer',
                    isCompleted: true,
                    earnedDateUtc: '2026-06-01T00:00:00Z',
                }),
            ];
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(badgeProgressResponse(badges)));
            component = createComponent();

            component.ngOnInit();

            const earned = component.earnedBadges();
            expect(earned.map((b) => b.badgeDefinitionId)).toEqual(['newer', 'older']);
        });

        it('loadUserBadgeProgress_ApiErrors_EarnedBadgesAndAllBadgeProgressBecomeEmpty', () => {
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(throwError(() => new Error('boom')));
            component = createComponent();

            expect(() => component.ngOnInit()).not.toThrow();

            expect(component.earnedBadges()).toEqual([]);
            expect(component.allBadgeProgress()).toEqual([]);
            expect(component.badgeProgressError()).toBe(true);
        });
    });

    describe('badge medallions (issue #149)', () => {
        const DAY = 24 * 60 * 60 * 1000;

        function render(badges: BadgeProgressItem[]): HTMLElement {
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(badgeProgressResponse(badges)));
            const fixture = TestBed.createComponent(DashboardComponent);
            fixture.detectChanges();
            return fixture.nativeElement as HTMLElement;
        }

        it('earned_Renders56pxMedallionsFocusableWithImgRoleAriaLabelAndTooltip', () => {
            const root = render([
                buildBadge({
                    badgeDefinitionId: 'recent',
                    name: 'Soru Avcısı III',
                    description: '250 soru',
                    icon: 'gps_fixed',
                    isCompleted: true,
                    currentValue: 10,
                    earnedDateUtc: new Date(Date.now() - DAY).toISOString(),
                }),
                buildBadge({
                    badgeDefinitionId: 'old',
                    name: 'İlk Cevap',
                    isCompleted: true,
                    currentValue: 10,
                    earnedDateUtc: '2026-01-05T00:00:00Z',
                }),
            ]);

            const items = Array.from(root.querySelectorAll<HTMLElement>('.earned-badges-grid .badge-icon'));
            expect(items.length).toBe(2);
            for (const item of items) {
                expect(item.getAttribute('tabindex')).toBe('0');
                expect(item.getAttribute('role')).toBe('img');
                expect(item.classList).toContain('mat-mdc-tooltip-trigger');
                expect(item.querySelector('app-badge-medallion')?.getAttribute('style')).toContain('--bm-size: 56px');
            }
            expect(items[0].getAttribute('aria-label')).toBe('Yeni kazanıldı: Soru Avcısı III');
            expect(items[0].querySelector('app-badge-medallion')?.getAttribute('data-state')).toBe('new');
            expect(items[1].getAttribute('aria-label')).toBe('Kazanıldı: İlk Cevap, 5 Oca');
            expect(items[1].querySelector('app-badge-medallion')?.getAttribute('data-state')).toBe('earned');
            expect(root.querySelector('.earned-badges-grid img:not(app-badge-medallion img)')).toBeNull();
        });

        it('earnedTooltip_NewBadge_IncludesNewEarnedLineAndDescription', () => {
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(badgeProgressResponse([
                buildBadge({
                    name: 'Soru Avcısı III',
                    description: '250 soru',
                    isCompleted: true,
                    earnedDateUtc: new Date(Date.now() - DAY).toISOString(),
                }),
            ])));
            component = createComponent();
            component.ngOnInit();

            expect(component.earnedBadgeViews()[0].tooltip).toBe('Soru Avcısı III\nYeni kazanıldı\n250 soru');
        });

        it('upcoming_CountsUseLocaleNumberFormat', () => {
            const root = render([buildBadge({ name: 'Maraton', currentValue: 1250, targetValue: 5000 })]);

            expect(root.querySelector('.upcoming-badge-count')?.textContent?.trim()).toBe('1.250 / 5.000');
        });

        it('earned_InvisibleBidiControlsStrippedFromTooltipAndAriaLabel', () => {
            const evil = String.fromCharCode(0x202e) + 'Avcı' + String.fromCharCode(0x200b);
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(badgeProgressResponse([
                buildBadge({ name: evil, description: evil, isCompleted: true, earnedDateUtc: '2026-01-05T00:00:00Z' }),
            ])));
            component = createComponent();
            component.ngOnInit();

            const view = component.earnedBadgeViews()[0];
            expect(view.tooltip).toBe(['Avcı', 'Avcı'].join(String.fromCharCode(10)));
            expect(view.ariaLabel).toBe('Kazanıldı: Avcı, 5 Oca');
        });

        it('upcoming_44pxMedallionWithLockedStateVisibleAndInProgressCount', () => {
            const root = render([
                buildBadge({ badgeDefinitionId: 'progress', name: 'Seri', currentValue: 8, targetValue: 10 }),
                buildBadge({ badgeDefinitionId: 'locked', name: 'Usta', currentValue: 0, targetValue: 10 }),
            ]);

            const rows = Array.from(root.querySelectorAll<HTMLElement>('.upcoming-badge'));
            expect(rows.length).toBe(2);
            const states = rows.map((row) => row.querySelector('app-badge-medallion')?.getAttribute('data-state'));
            expect(states).toEqual(['in-progress', 'locked']);
            expect(rows[0].querySelector('app-badge-medallion')?.getAttribute('style')).toContain('--bm-size: 44px');
            // <56px: ilerleme halkası yok, yanındaki çubuk taşır.
            expect(rows[0].querySelector('[data-testid="badge-medallion-ring"]')).toBeNull();
            expect(rows[0].querySelector('[role="progressbar"]')).not.toBeNull();
            expect(rows.map((row) => row.querySelector('.upcoming-badge-count')?.textContent?.trim())).toEqual([
                '8 / 10',
                'Kilitli · 0 / 10',
            ]);
        });
    });

    // Issue #721: tek "sıradaki iş".
    describe('flashcards due (issue #699)', () => {
        function render(load: () => void): HTMLElement {
            load();
            const fixture = TestBed.createComponent(DashboardComponent);
            fixture.detectChanges();
            return fixture.nativeElement as HTMLElement;
        }

        it('dueCards_ShowTheCount', () => {
            const el = render(() => flashcardServiceSpy.getDueCount.mockReturnValue(of(4)));
            expect(el.querySelector('[data-test="flashcards-due"]')?.textContent).toContain('4');
        });

        it('noDueCards_HidesTheBand', () => {
            const el = render(() => flashcardServiceSpy.getDueCount.mockReturnValue(of(0)));
            expect(el.querySelector('[data-test="flashcards-due"]')).toBeNull();
        });

        it('countError_DoesNotBreakThePage', () => {
            const el = render(() => flashcardServiceSpy.getDueCount.mockReturnValue(throwError(() => new Error('x'))));
            expect(el.querySelector('[data-test="flashcards-due"]')).toBeNull();
        });
    });

    describe('nextStep (issue #721)', () => {
        function vm(endAt: string | null): never {
            return { assignment: { endAt, worksheetId: 7 }, test: { name: 'Ödev' } } as never;
        }

        function setup(status: DailySet['status'], assignments: never[], due = 0): DashboardComponent {
            component.loading.set(false);
            component.dailyLoading.set(false);
            component.dailySet.set(dailySetFixture({ status }));
            component['assignments'].set(assignments);
            component.dueReviewCount.set(due);
            return component;
        }

        const soon = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();
        const later = () => new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();

        it('assignmentDueSoon_ComesBeforeTheDailySet', () => {
            expect(setup('NotStarted', [vm(later()), vm(soon())]).nextStep()?.kind).toBe('dueSoon');
        });

        it('dailySetPending_ShowsNoSeparateStep', () => {
            expect(setup('InProgress', [vm(later())], 3).nextStep()).toBeNull();
        });

        it('dailyDone_ReviewComesBeforeAssignment', () => {
            expect(setup('Completed', [vm(later())], 3).nextStep()).toMatchObject({ kind: 'review', count: 3 });
        });

        it('dailyDone_NoReview_NextAssignment', () => {
            expect(setup('Completed', [vm(null)]).nextStep()?.kind).toBe('assignment');
        });

        it('nothingLeft_OffersPractice', () => {
            expect(setup('Empty', []).nextStep()?.kind).toBe('practice');
        });

        it('stillLoading_ShowsNothing', () => {
            setup('Completed', []);
            component.dailyLoading.set(true);
            expect(component.nextStep()).toBeNull();
        });
    });

    describe('assignment compact cards (issue #188)', () => {
        function assignment(overrides: Partial<AssignedWorksheet>): AssignedWorksheet {
            return {
                assignmentId: 1,
                worksheetId: 100,
                name: 'Atanan Test',
                description: '',
                gradeId: 1,
                maxDurationSeconds: 600,
                isPracticeTest: false,
                questionCount: 10,
                startAt: '2026-01-01T00:00:00Z',
                endAt: null,
                isGradeAssignment: false,
                assignmentStatus: 'NotStarted',
                hasStarted: false,
                isCompleted: false,
                ...overrides,
            };
        }

        function compactCards(fixture: ComponentFixture<DashboardComponent>): HTMLElement[] {
            const root = fixture.nativeElement as HTMLElement;
            return Array.from(root.querySelectorAll<HTMLElement>('app-compact-test-card'));
        }

        it('render_ThreeAssignments_RendersOneCompactCardPerAssignmentWithTitleAndDue', () => {
            const endAt = '2026-03-12T10:00:00Z';
            testServiceSpy.getActiveAssignments.mockReturnValue(of([
                assignment({ assignmentId: 1, worksheetId: 100, name: 'Birinci', endAt }),
                assignment({ assignmentId: 2, worksheetId: 200, name: 'İkinci', imageUrl: 'b.png' }),
                assignment({ assignmentId: 3, worksheetId: 300, name: 'Üçüncü' }),
            ]));
            const fixture = TestBed.createComponent(DashboardComponent);

            fixture.detectChanges();

            const cards = compactCards(fixture);
            expect(cards.length).toBe(3);
            expect(cards.map((c) => c.querySelector('.ctc__title')?.textContent?.trim())).toEqual([
                'Birinci',
                'İkinci',
                'Üçüncü',
            ]);
            expect(cards[0].querySelector('.ctc__due')?.textContent?.trim()).toBe(`Bitiş: ${new Date(endAt).toLocaleDateString('tr')}`);
            expect(cards[2].querySelector('.ctc__due')).toBeNull();
            // Dashboard kartında ilerleme rozeti yok — mevcut görünümle aynı.
            expect(fixture.nativeElement.querySelector('.ctc__progress')).toBeNull();
        });

        it('render_NoAssignments_ShowsEmptyMessageWithoutCards', () => {
            const fixture = TestBed.createComponent(DashboardComponent);

            fixture.detectChanges();

            expect(compactCards(fixture).length).toBe(0);
            expect((fixture.nativeElement as HTMLElement).textContent).toContain('Aktif atanmış test bulunmuyor.');
        });

        it('cardActivated_NavigatesToWorksheetRoute', () => {
            testServiceSpy.getActiveAssignments.mockReturnValue(of([assignment({ assignmentId: 9, worksheetId: 456, name: 'Tıklanan' })]));
            const router = TestBed.inject(Router) as MockedObject<Router>;
            const fixture = TestBed.createComponent(DashboardComponent);
            fixture.detectChanges();

            compactCards(fixture)[0].click();

            expect(router.navigate).toHaveBeenCalledTimes(1);

            expect(router.navigate).toHaveBeenCalledWith(['/test', 456]);
        });
    });

    describe('loadUserActivity error handling', () => {
        it('loadUserActivity_ApiErrors_ActivityApiErrorBecomesTrueAndActivityDataStaysEmpty', () => {
            badgeServiceSpy.getUserActivity.mockReturnValue(throwError(() => new Error('boom')));
            component = createComponent();

            expect(() => component.ngOnInit()).not.toThrow();

            expect(component.activityApiError()).toBe(true);
            expect(component.recentActivityDays()).toEqual([]);
        });

        it('loadUserActivity_ApiSucceeds_ActivityApiErrorStaysFalse', () => {
            component = createComponent();

            component.ngOnInit();

            expect(component.activityApiError()).toBe(false);
        });
    });

    // #556: girişten hemen sonra profil yazılmamışken rapor uçları başka (demo) bir id ile çağrılmaz.
    describe('report user id', () => {
        it('reportUserId_ProfileMissing_DoesNotCallReportEndpoints', () => {
            authUser.set(null);
            createComponent().ngOnInit();
            TestBed.tick();

            expect(badgeServiceSpy.getUserActivity).not.toHaveBeenCalled();
            expect(badgeServiceSpy.getUserBadgeProgress).not.toHaveBeenCalled();
        });

        it('reportUserId_ProfileArrivesLater_LoadsReportsOnceForThatUser', () => {
            authUser.set(null);
            createComponent().ngOnInit();
            TestBed.tick();

            authUser.set({ id: 7 } as UserProfile);
            TestBed.tick();
            authUser.set({ id: 7, fullName: 'st4' } as UserProfile);
            TestBed.tick();

            expect(badgeServiceSpy.getUserActivity).toHaveBeenCalledTimes(1);
            expect(badgeServiceSpy.getUserActivity).toHaveBeenCalledWith(7);
            expect(badgeServiceSpy.getUserBadgeProgress).toHaveBeenCalledTimes(1);
            expect(badgeServiceSpy.getUserBadgeProgress).toHaveBeenCalledWith(7);
        });

        it('reportUserId_ProfileKnownAtInit_DoesNotReloadOnChangeDetection', () => {
            createComponent().ngOnInit();
            TestBed.tick();

            expect(badgeServiceSpy.getUserActivity).toHaveBeenCalledTimes(1);
            expect(badgeServiceSpy.getUserActivity).toHaveBeenCalledWith(16);
        });

        it('reportUserId_ProfileOnlyInLocalStorage_UsesStoredId', () => {
            authUser.set(null);
            localStorage.setItem('user', JSON.stringify({ id: 9 }));
            try {
                createComponent().ngOnInit();

                expect(badgeServiceSpy.getUserActivity).toHaveBeenCalledWith(9);
            } finally {
                localStorage.removeItem('user');
            }
        });
    });

    describe('activity summary: last 4 weeks (issue #197, #835)', () => {
        const key = (offsetDays: number) => {
            const d = new Date();
            d.setDate(d.getDate() - offsetDays);
            return `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
        };
        const activityResponse = () => ({
            userId: 16,
            startDateUtc: `${key(200)}T00:00:00Z`,
            endDateUtc: `${key(0)}T00:00:00Z`,
            days: [
                // 4 haftanın dışında: istatistiğe ve ızgaraya girmez.
                { dateUtc: `${key(40)}T00:00:00Z`, questionCount: 50, correctCount: 50, totalTimeSeconds: 3000, totalPoints: 0, activityScore: 9 },
                { dateUtc: `${key(1)}T00:00:00Z`, questionCount: 12, correctCount: 9, totalTimeSeconds: 600, totalPoints: 30, activityScore: 4 },
                { dateUtc: `${key(0)}T00:00:00Z`, questionCount: 8, correctCount: 5, totalTimeSeconds: 300, totalPoints: 20, activityScore: 3 },
            ],
        });

        /** Komponent host'unu verilen genişlikte bir kapsayıcıya koyar; grid sütun sayısı kapsayıcı genişliğine bağlıdır. */
        function renderAtWidth(widthPx: number): ComponentFixture<DashboardComponent> {
            const fixture = TestBed.createComponent(DashboardComponent);
            const host = fixture.nativeElement as HTMLElement;
            host.style.display = 'block';
            host.style.width = `${widthPx}px`;
            fixture.detectChanges();
            return fixture;
        }

        function statCards(fixture: ComponentFixture<DashboardComponent>): HTMLElement[] {
            return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.stat-card'));
        }

        /** auto-fit boş izleri 0px'e çöker; yalnızca gerçekten kart taşıyan sütunlar sayılır. */
        function visibleColumnCount(fixture: ComponentFixture<DashboardComponent>): number {
            const grid = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.activity-stats');
            const tracks = getComputedStyle(grid!).gridTemplateColumns.split(' ');
            return tracks.filter((track) => parseFloat(track) > 0).length;
        }

        beforeEach(() => {
            badgeServiceSpy.getUserActivity.mockReturnValue(of(activityResponse()));
        });

        it('render_ActivityLoaded_StatsCoverLastFourWeeksWithAccuracy_issue835', () => {
            const fixture = renderAtWidth(1000);

            const cards = statCards(fixture);
            expect(cards.map((card) => card.getAttribute('data-key'))).toEqual(['questions', 'accuracy', 'minutes']);
            // 40 gün önceki gün sayılmaz: 12 + 8 soru, 9 + 5 doğru (%70), 15 dk.
            const values = cards.map((card) => card.querySelector('.stat-card__value')?.textContent?.replace(/\s+/g, ' ').trim());
            expect(values[0]).toBe('20');
            expect(values[1]).toContain('70');
            expect(values[1]).toContain('20 sorudan 14 doğru');
            expect(values[2]).toBe('15');
            expect(cards[0].querySelector('.stat-card__label')?.textContent?.trim()).toBe('Çözülen soru');
            expect((fixture.nativeElement as HTMLElement).querySelector('ngx-charts-heat-map')).toBeNull();
        });

        it('recentWeeks_RendersFourWeeksWithTodayMarked_issue835', () => {
            const fixture = renderAtWidth(1000);
            const host = fixture.nativeElement as HTMLElement;

            expect(host.querySelectorAll('app-recent-weeks .rw__row').length).toBe(4);
            const today = host.querySelector<HTMLElement>(`[data-key="${key(0)}"]`)!;
            expect(today.classList).toContain('rw__cell--today');
            expect(today.getAttribute('data-level')).toBe('2');
            expect(host.querySelector(`[data-key="${key(40)}"]`)).toBeNull();
        });

        it('statGrid_WideContainer_ShowsAllCardsInOneRow', () => {
            const fixture = renderAtWidth(1000);

            expect(visibleColumnCount(fixture)).toBe(3);
        });

        it('statGrid_PhoneWidthContainer_WrapsToTwoColumns', () => {
            const fixture = renderAtWidth(320);

            expect(visibleColumnCount(fixture)).toBe(2);
        });

        it('statCard_LongLabelAndLargeValue_DoesNotOverflowCard', () => {
            const fixture = renderAtWidth(320);
            fixture.componentInstance.activityNumberCardData.set([
                {
                    key: 'questions',
                    icon: 'quiz',
                    name: 'Çokuzunbirçevirimetnikartıntaşmamasıgerekenetiketdeğeri',
                    value: 123456789012,
                },
            ]);
            fixture.detectChanges();

            const card = statCards(fixture)[0];
            expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
            const grid = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.activity-stats')!;
            expect(grid.scrollWidth).toBeLessThanOrEqual(grid.clientWidth);
        });
    });

    describe('daily questions card', () => {
        it('ngOnInit_DailySetLoaded_StoresSetAndClearsLoading', () => {
            component = createComponent();

            component.ngOnInit();

            expect(practiceServiceSpy.getDailySet).toHaveBeenCalledTimes(1);
            expect(component.dailySet()?.total).toBe(5);
            expect(component.dailyLoading()).toBe(false);
            expect(component.dailyError()).toBe(false);
        });

        it('ngOnInit_DailySetFails_OnlyCardErrors_OtherSectionsUnaffected', () => {
            vi.spyOn(console, 'error').mockReturnValue(undefined);
            practiceServiceSpy.getDailySet.mockReturnValue(throwError(() => new Error('down')));
            component = createComponent();

            component.ngOnInit();

            expect(component.dailyError()).toBe(true);
            expect(component.dailyLoading()).toBe(false);
            expect(component.error()).toBeNull();
            expect(component.loading()).toBe(false);
            expect(component.activityApiError()).toBe(false);
            expect(component.badgeProgressError()).toBe(false);
        });

        it('loadDailySet_RetryAfterError_ReloadsOnlyDailySet', () => {
            vi.spyOn(console, 'error').mockReturnValue(undefined);
            practiceServiceSpy.getDailySet.mockReturnValueOnce(throwError(() => new Error('down'))).mockReturnValueOnce(of(dailySetFixture({ status: 'InProgress', answered: 2 })));
            component = createComponent();
            component.ngOnInit();

            component.loadDailySet();

            expect(practiceServiceSpy.getDailySet).toHaveBeenCalledTimes(2);
            expect(testServiceSpy.getActiveAssignments).toHaveBeenCalledTimes(1);
            expect(component.dailyError()).toBe(false);
            expect(component.dailySet()?.status).toBe('InProgress');
        });

        function withCurrentStreak(response: BadgeProgressResponse, current: number): BadgeProgressResponse {
            return { ...response, summary: { ...response.summary, currentActivityStreak: current, bestActivityStreak: 9 } };
        }

        it('dailyStreak_StreakPathBadge_ReturnsSummaryCurrentActivityStreak', () => {
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(withCurrentStreak(badgeProgressResponse([
                // currentValue en iyi seriye dayanır ve tavanlıdır; seri sayısı buradan okunmaz.
                buildBadge({ badgeDefinitionId: 's1', pathKey: 'streak-path', currentValue: 5, targetValue: 5 }),
                buildBadge({ badgeDefinitionId: 'x', pathKey: 'other', currentValue: 40, targetValue: 50 }),
            ]), 3)));
            component = createComponent();

            component.ngOnInit();

            expect(component.dailyStreak()).toBe(3);
        });

        it('dailyStreak_BrokenStreak_BestHighButCurrentZero_IsNull', () => {
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(withCurrentStreak(badgeProgressResponse([
                buildBadge({ badgeDefinitionId: 's1', pathKey: 'streak-path', currentValue: 7, targetValue: 7, isCompleted: true }),
            ]), 0)));
            component = createComponent();

            component.ngOnInit();

            expect(component.dailyStreak()).toBeNull();
        });

        it('dailyStreak_NoStreakBadge_IsNull', () => {
            badgeServiceSpy.getUserBadgeProgress.mockReturnValue(of(badgeProgressResponse([buildBadge({ pathKey: 'other', currentValue: 4 })])));
            component = createComponent();

            component.ngOnInit();

            expect(component.dailyStreak()).toBeNull();
        });

        it('cardOutputs_NavigateToDailyPracticeFreePracticeAndProfile', () => {
            component = createComponent();
            const router = TestBed.inject(Router) as MockedObject<Router>;

            component.onDailyStart();
            component.onDailyFreePractice();
            component.onDailyGoToProfile();

            expect(vi.mocked(router.navigate).mock.calls).toEqual([
                [['/practice'], { queryParams: { daily: 1 } }],
                [['/practice']],
                [['/student-profile']],
            ]);
        });

        it('onDailyStart_WithScope_CarriesScopeAsQueryParams (#66)', () => {
            component = createComponent();
            const router = TestBed.inject(Router) as MockedObject<Router>;

            component.onDailyStart({ subjectId: 3, topicId: 30, subTopicId: 300 });
            component.onDailyStart({ subjectId: 3, topicId: null, subTopicId: 300 });

            expect(vi.mocked(router.navigate).mock.calls).toEqual([
                [['/practice'], { queryParams: { daily: 1, subjectId: 3, topicId: 30, subTopicId: 300 } }],
                [['/practice'], { queryParams: { daily: 1, subjectId: 3 } }],
            ]);
        });

        it('template_RendersCardBetweenWelcomeAndActivitySection', () => {
            const fixture = TestBed.createComponent(DashboardComponent);
            fixture.detectChanges();

            const host = fixture.nativeElement as HTMLElement;
            const card = host.querySelector('app-daily-questions-card');
            expect(card).toBeTruthy();
            expect(card?.previousElementSibling?.classList.contains('dashboard-welcome')).toBe(true);
            // Issue #700: koç hedefleri kartı arada; hedef yoksa içi boştur.
            expect(card?.nextElementSibling?.tagName).toBe('APP-COACH-GOALS-CARD');
            expect(card?.nextElementSibling?.nextElementSibling?.classList.contains('dashboard-section')).toBe(true);
            expect(card?.querySelector('[role="region"]')?.getAttribute('aria-label')).toBe('Günün soruları');
        });
    });
});
