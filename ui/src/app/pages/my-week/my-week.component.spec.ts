import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import weekTr from '../../../../public/i18n/my-week/tr.json';
import { WeekSummary } from '../../models/week-summary.model';
import { WeeklyStreakService } from '../../services/weekly-streak.service';
import { translocoTestingModule } from '../../shared/testing/transloco-testing';
import { MyWeekComponent } from './my-week.component';
import { weekCards } from './week-cards';

const SUMMARY: WeekSummary = {
  weekStart: '2026-12-07', answered: 86, correct: 70, studiedDays: 4, streakWeeks: 7,
  mostImproved: { topicId: 1, topicName: 'Kesirler', subjectName: 'Matematik', fromPct: 40, toPct: 70 },
  levelUps: [{ topicId: 2, topicName: 'Çokgenler', subjectName: 'Matematik', from: 'Proficient', to: 'Mastered' }],
};

function render(summary: WeekSummary = SUMMARY) {
  TestBed.configureTestingModule({
    imports: [MyWeekComponent, translocoTestingModule({ langs: { 'my-week/tr': weekTr } })],
    providers: [provideRouter([]), { provide: WeeklyStreakService, useValue: { getLastWeek: () => of(summary) } }],
  });
  const fixture = TestBed.createComponent(MyWeekComponent);
  fixture.detectChanges();
  return fixture;
}

describe('MyWeekComponent (#1451)', () => {
  it('weekCards_OrderAndQuietWeek', () => {
    expect(weekCards(SUMMARY).map((c) => c.kind)).toEqual(['intro', 'improved', 'levelUps', 'streak', 'next']);
    expect(weekCards({ ...SUMMARY, mostImproved: null, levelUps: [], streakWeeks: 0 }).map((c) => c.kind)).toEqual(['intro', 'next']);
    expect(weekCards({ ...SUMMARY, answered: 0 }).map((c) => c.kind)).toEqual(['quiet', 'next']);
  });

  it('stepsThroughTheCardsWithButtonsAndKeys', () => {
    const fixture = render();
    const el = fixture.nativeElement as HTMLElement;
    const card = () => el.querySelector('[data-testid="week-card"]')!;

    expect(card().textContent).toContain('86');
    expect(el.querySelectorAll('.mw__bar--on')).toHaveLength(1);
    fixture.componentInstance.next();
    fixture.detectChanges();
    expect(card().textContent).toContain('Kesirler');
    expect(card().textContent).toContain('%70');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    fixture.detectChanges();
    expect(card().textContent).toContain('Usta');
    fixture.componentInstance.previous();
    fixture.detectChanges();
    expect(card().getAttribute('data-kind')).toBe('improved');
  });
});
