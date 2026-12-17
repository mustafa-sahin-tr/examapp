import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';

import { AuthService } from '../../services/auth.service';
import { WeeklyStreakService } from '../../services/weekly-streak.service';
import { WeeklyStreak } from '../../models/weekly-streak.model';
import { INTENTION_MAX, StudyIntention } from '../../models/study-intention.model';
import { FocusTimerComponent } from './focus-timer.component';
import { TodayItem, remainingMinutes } from './today-items';
import { TodayDataService } from './today-data.service';
import { WidgetRefreshService } from '../../platform/widget-refresh.service';
import { TranslocoService } from '@jsverse/transloco';

/**
 * Issue #1450: bugünün işleri tek listede — ödevler, program dersleri ve çalışma sayfaları, haftalık görevler, günün soruları, bilgi
 * kartları. Ana sayfa da kalır. Planda olmayan kaynak (haftalık plan Pro, program ve kartlar çalışma araçları) hiç istenmez; böylece
 * yükseltme penceresi açılmaz.
 */
@Component({
  selector: 'app-today',
  standalone: true,
  imports: [FormsModule, RouterLink, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslocoDirective, FocusTimerComponent],
  providers: [provideTranslocoScope('today')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './today.component.html',
  styleUrl: './today.component.scss',
})
export class TodayComponent implements OnInit {
  private readonly streakApi = inject(WeeklyStreakService);
  private readonly data = inject(TodayDataService);
  private readonly refresher = inject(WidgetRefreshService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly transloco = inject(TranslocoService);

  readonly items = signal<TodayItem[] | null>(null);
  /** Issue #1450 dilim 2: haftalık seri; yüklenemezse kutu çizilmez. */
  readonly streak = signal<WeeklyStreak | null>(null);

  /** Issue #1450 dilim 3: çalışma niyeti (ne zaman, nerede, engel, o zaman). */
  readonly intention = signal<StudyIntention | null>(null);
  readonly editingIntention = signal(false);
  readonly savingIntention = signal(false);
  readonly intentionError = signal(false);
  readonly draft = signal<StudyIntention>({ when: '', where: '', obstacle: '', then: '' });
  readonly max = INTENTION_MAX;
  /** Issue #1450 dilim 3: odak modu açık mı. */
  readonly focusOpen = signal(false);
  readonly now = signal(new Date());

  readonly open = computed(() => (this.items() ?? []).filter((i) => !i.done));
  readonly done = computed(() => (this.items() ?? []).filter((i) => i.done));
  readonly minutes = computed(() => remainingMinutes(this.items() ?? []));
  readonly greetingKey = computed(() => {
    const hour = this.now().getHours();
    return hour < 12 ? 'greeting.morning' : hour < 18 ? 'greeting.afternoon' : 'greeting.evening';
  });
  /** Issue #1451: Pazartesi–Çarşamba geçen haftanın özeti öne çıkar. */
  readonly weekStoryFresh = computed(() => [1, 2, 3].includes(this.now().getDay()));
  readonly firstName = computed(() => (this.auth.user()?.fullName ?? '').trim().split(/\s+/)[0] ?? '');

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.items.set(null);
    this.data
      .load()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ now, items, streak, intention }) => {
        this.now.set(now);
        this.streak.set(streak);
        this.intention.set(intention);
        this.items.set(items);
        // Issue #1452 / #1462: iOS widget'ları ve çalışma hatırlatması bu listeden beslenir (yalnız tablet uygulamasında).
        this.refresher.publishToday(items, streak, (key, params) => this.transloco.translate(`today.${key}`, params));
      });
  }

  editIntention(): void {
    const current = this.intention();
    this.draft.set({ when: current?.when ?? '', where: current?.where ?? '', obstacle: current?.obstacle ?? '', then: current?.then ?? '' });
    this.intentionError.set(false);
    this.editingIntention.set(true);
  }

  setDraft(field: keyof StudyIntention, value: string): void {
    this.draft.update((d) => ({ ...d, [field]: value }));
  }

  saveIntention(): void {
    this.savingIntention.set(true);
    this.intentionError.set(false);
    this.streakApi
      .saveIntention(this.draft())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (saved) => {
          this.intention.set(saved);
          this.editingIntention.set(false);
          this.savingIntention.set(false);
        },
        error: () => {
          this.intentionError.set(true);
          this.savingIntention.set(false);
        },
      });
  }
}
