import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';

import { WeekSummary } from '../../models/week-summary.model';
import { WeeklyStreakService } from '../../services/weekly-streak.service';
import { WeekCard, weekCards } from './week-cards';

/** Kaydırmanın kart değiştirmesi için gereken en az yatay mesafe (px). */
const SWIPE_PX = 50;

/**
 * Issue #1451 "Haftam": geçen haftanın hikâye kartları. Dokun (sağ / sol yarı), kaydır, ok tuşları ya da düğmelerle ilerler. Sayılar
 * yalnız öğrencinin kendi haftasından; kıyas yok.
 */
@Component({
  selector: 'app-my-week',
  standalone: true,
  imports: [RouterLink, MatButtonModule, MatIconModule, TranslocoDirective],
  providers: [provideTranslocoScope('my-week')],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './my-week.component.html',
  styleUrl: './my-week.component.scss',
})
export class MyWeekComponent implements OnInit {
  private readonly api = inject(WeeklyStreakService);
  private readonly destroyRef = inject(DestroyRef);
  private swipeStartX: number | null = null;

  readonly summary = signal<WeekSummary | null>(null);
  readonly error = signal(false);
  readonly index = signal(0);
  readonly cards = computed<WeekCard[]>(() => {
    const s = this.summary();
    return s ? weekCards(s) : [];
  });
  readonly card = computed(() => this.cards()[this.index()] ?? null);
  readonly weekEnd = computed(() => {
    const start = this.summary()?.weekStart;
    if (!start) return null;
    const d = new Date(`${start}T00:00:00`);
    d.setDate(d.getDate() + 6);
    return d;
  });

  ngOnInit(): void {
    this.api
      .getLastWeek()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (s) => this.summary.set(s), error: () => this.error.set(true) });
  }

  next(): void {
    this.index.update((i) => Math.min(i + 1, this.cards().length - 1));
  }

  previous(): void {
    this.index.update((i) => Math.max(i - 1, 0));
  }

  /** Kartın sol üçte birine dokunmak geri, gerisi ileri. */
  tap(event: MouseEvent): void {
    const target = event.currentTarget as HTMLElement;
    const rect = target.getBoundingClientRect();
    if (event.clientX - rect.left < rect.width / 3) this.previous();
    else this.next();
  }

  pointerDown(event: PointerEvent): void {
    this.swipeStartX = event.clientX;
  }

  pointerUp(event: PointerEvent): void {
    if (this.swipeStartX === null) return;
    const dx = event.clientX - this.swipeStartX;
    this.swipeStartX = null;
    if (Math.abs(dx) < SWIPE_PX) return;
    if (dx < 0) this.next();
    else this.previous();
  }

  @HostListener('document:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (event.key === 'ArrowRight') this.next();
    if (event.key === 'ArrowLeft') this.previous();
  }

  date(value: string | Date | null): string {
    if (!value) return '';
    const d = typeof value === 'string' ? new Date(`${value}T00:00:00`) : value;
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  }
}
