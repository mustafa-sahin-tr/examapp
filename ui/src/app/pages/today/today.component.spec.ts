import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';

import todayTr from '../../../../public/i18n/today/tr.json';
import { AuthService } from '../../services/auth.service';
import { EntitlementStateService } from '../../services/entitlement-state.service';
import { FlashcardService } from '../../services/flashcard.service';
import { HomeworkService } from '../../services/homework.service';
import { PracticeService } from '../../services/practice.service';
import { ProgramService } from '../../services/program.service';
import { StudyPlanService } from '../../services/study-plan.service';
import { translocoTestingModule } from '../../shared/testing/transloco-testing';
import { TodayComponent } from './today.component';
import { WeeklyStreakService } from '../../services/weekly-streak.service';

describe('TodayComponent (#1450)', () => {
  const programs = { getMyPrograms: vi.fn(() => of([])) };
  const plan = { current: vi.fn(() => of(null)) };
  const flashcards = { getDueSummary: vi.fn(() => of({ count: 4, nextDueDay: null, nextDueCount: 0 })) };
  let features: string[] = [];
  let intention: unknown = null;
  let lastFixture: ComponentFixture<TodayComponent>;
  const saveIntention = vi.fn((v: unknown) => of(v));

  function render(): HTMLElement {
    TestBed.configureTestingModule({
      imports: [TodayComponent, translocoTestingModule({ langs: { 'today/tr': todayTr } })],
      providers: [
        provideRouter([]),
        { provide: HomeworkService, useValue: { myAssignments: () => of([]), mine: () => of([]) } },
        { provide: ProgramService, useValue: programs },
        { provide: StudyPlanService, useValue: plan },
        { provide: PracticeService, useValue: { getDailySet: () => of({ date: '', status: 'NotStarted', total: 10, targetCount: 10, answered: 0, correct: 0, wrong: 0, skipped: 0, sessionId: null, scope: null }) } },
        { provide: FlashcardService, useValue: flashcards },
        { provide: EntitlementStateService, useValue: { load: () => of(null), loaded: () => true, has: (f: string) => features.includes(f), plan: () => null } },
        { provide: AuthService, useValue: { user: () => ({ fullName: 'Deniz Kaya' }) } },
        { provide: WeeklyStreakService, useValue: { getIntention: () => of(intention), saveIntention: saveIntention, getMine: () => of({
          goalDays: 4, streakWeeks: 7, bestWeeks: 9, freezesAvailable: 1, lastWeekFrozen: false,
          thisWeek: { weekStart: '2026-12-14', studiedDays: 2, met: false, days: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${14 + i}`, studied: i < 2, isToday: i === 1, isFuture: i > 1 })) },
        }) } },
      ],
    });
    const fixture = TestBed.createComponent(TodayComponent);
    lastFixture = fixture;
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    features = ['study-tools', 'weekly-plan'];
    intention = null;
  });

  it('listsTodaysWorkWithGreetingAndMinutes', () => {
    const el = render();

    expect(el.querySelector('h1')?.textContent).toContain('Deniz');
    const items = Array.from(el.querySelectorAll('[data-testid="today-list"] .td__item'));
    expect(items.map((i) => i.getAttribute('data-kind'))).toEqual(['daily', 'flashcards']);
    expect(items[0].querySelector('.td__go')?.getAttribute('href')).toBe('/practice?daily=1');
    expect(el.querySelector('[data-testid="today-summary"]')?.textContent).toContain('2 iş');
  });

  it('withoutStudyToolsAndWeeklyPlan_DoesNotCallThoseEndpoints', () => {
    features = [];
    const el = render();

    expect(programs.getMyPrograms).not.toHaveBeenCalled();
    expect(plan.current).not.toHaveBeenCalled();
    expect(flashcards.getDueSummary).not.toHaveBeenCalled();
    expect(Array.from(el.querySelectorAll('.td__item')).map((i) => i.getAttribute('data-kind'))).toEqual(['daily']);
  });

  it('streak_ShowsWeeksDaysAndFreezes', () => {
    const el = render();

    const box = el.querySelector('[data-testid="today-streak"]')!;
    expect(box.textContent).toContain('7 haftalık seri');
    expect(box.textContent).toContain('Bu hafta 2 / 4 gün');
    expect(box.textContent).toContain('1 dondurma hakkın var');
    expect(box.querySelectorAll('.td__day--done')).toHaveLength(2);
    expect(box.querySelector('.td__day--today')?.textContent?.trim()).toBe('Sa');
  });

  it('plan_EmptyPrompts_EditSaves', async () => {
    const el = render();
    expect(el.querySelector('[data-testid="today-plan"]')?.textContent).toContain('Ne zaman ve nerede');

    (el.querySelector('[data-testid="today-plan-start"]') as HTMLButtonElement).click();
    lastFixture.detectChanges();
    const component = lastFixture.componentInstance;
    component.setDraft('when', '17:30');
    component.setDraft('obstacle', 'telefon');
    component.setDraft('then', 'önce 5 soru');
    component.saveIntention();
    lastFixture.detectChanges();

    expect(saveIntention).toHaveBeenCalledWith({ when: '17:30', where: '', obstacle: 'telefon', then: 'önce 5 soru' });
    expect(el.querySelector('[data-testid="today-ifthen"]')?.textContent).toContain('Eğer telefon olursa');
  });

  it('plan_SavedShowsIfThenLine', () => {
    intention = { when: '17:30', where: 'Odam', obstacle: 'telefon', then: 'önce 5 soruyu bitiririm' };
    const el = render();

    expect(el.querySelector('[data-testid="today-ifthen"]')?.textContent).toContain('Eğer telefon olursa, o zaman önce 5 soruyu bitiririm.');
    expect(el.querySelector('[data-testid="today-focus"]')).not.toBeNull();
  });
});
