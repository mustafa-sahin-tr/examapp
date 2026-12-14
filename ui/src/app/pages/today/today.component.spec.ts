import { TestBed } from '@angular/core/testing';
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

describe('TodayComponent (#1450)', () => {
  const programs = { getMyPrograms: vi.fn(() => of([])) };
  const plan = { current: vi.fn(() => of(null)) };
  const flashcards = { getDueSummary: vi.fn(() => of({ count: 4, nextDueDay: null, nextDueCount: 0 })) };
  let features: string[] = [];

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
      ],
    });
    const fixture = TestBed.createComponent(TodayComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    features = ['study-tools', 'weekly-plan'];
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
});
