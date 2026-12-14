import { TestBed } from '@angular/core/testing';
import todayTr from '../../../../public/i18n/today/tr.json';
import { translocoTestingModule } from '../../shared/testing/transloco-testing';
import { BREAK_MINUTES, FOCUS_MINUTES, FocusTimerComponent } from './focus-timer.component';

describe('FocusTimerComponent (#1450)', () => {
  it('countsDown_SwitchesToBreak_PauseStops', () => {
    TestBed.configureTestingModule({ imports: [FocusTimerComponent, translocoTestingModule({ langs: { 'today/tr': todayTr } })] });
    const fixture = TestBed.createComponent(FocusTimerComponent);
    fixture.detectChanges();
    const c = fixture.componentInstance;

    expect(c.label()).toBe('25:00');
    c.tick();
    expect(c.label()).toBe('24:59');
    c.toggle();
    c.tick();
    expect(c.label()).toBe('24:59');
    c.toggle();
    c.remaining.set(1);
    c.tick();
    expect(c.onBreak()).toBe(true);
    expect(c.rounds()).toBe(1);
    expect(c.remaining()).toBe(BREAK_MINUTES * 60);
    c.remaining.set(1);
    c.tick();
    expect(c.onBreak()).toBe(false);
    expect(c.remaining()).toBe(FOCUS_MINUTES * 60);
    fixture.destroy();
  });
});
