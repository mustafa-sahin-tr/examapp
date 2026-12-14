import { ChangeDetectionStrategy, Component, OnDestroy, computed, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective } from '@jsverse/transloco';

/** Issue #1450: odak modu süreleri (dakika). */
export const FOCUS_MINUTES = 25;
export const BREAK_MINUTES = 5;

type WakeLock = { release(): Promise<void> };

/**
 * Issue #1450 (dilim 3): odak modu — 25 dakika çalışma, 5 dakika mola, tekrar. Tam ekran katman; ekran açık kalır (destekleyen tarayıcıda
 * Screen Wake Lock). Bildirimleri işletim sistemi yönetir; ekran yalnız dikkat dağıtmaz. Süre sayfa yenilenince sıfırlanır.
 */
@Component({
  selector: 'app-focus-timer',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, TranslocoDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ft" role="dialog" aria-modal="true" [attr.aria-label]="t('focus.title')" *transloco="let t; prefix: 'today'">
      <span class="ft__phase">{{ onBreak() ? t('focus.break') : t('focus.work') }}</span>
      <div class="ft__ring" role="timer" [attr.aria-label]="t('focus.remaining', { time: label() })">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle class="ft__track" cx="60" cy="60" r="54" />
          <circle class="ft__fill" [class.ft__fill--break]="onBreak()" cx="60" cy="60" r="54" [attr.stroke-dasharray]="circumference"
            [attr.stroke-dashoffset]="circumference * (1 - progress())" />
        </svg>
        <span class="ft__time">{{ label() }}</span>
      </div>
      <p class="ft__note">{{ t('focus.rounds', { count: rounds() }) }}</p>
      <div class="ft__actions">
        <button mat-stroked-button type="button" (click)="toggle()">
          <mat-icon aria-hidden="true">{{ running() ? 'pause' : 'play_arrow' }}</mat-icon>{{ running() ? t('focus.pause') : t('focus.resume') }}
        </button>
        <button mat-flat-button type="button" (click)="stop()">{{ t('focus.stop') }}</button>
      </div>
    </div>
  `,
  styles: `
    .ft {
      position: fixed;
      inset: 0;
      z-index: 1000;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 20px;
      padding: 24px;
      background: var(--ms-surface-inverse);
      color: var(--ms-text-inverse);
      font-family: var(--paragraphFontFamily);
    }
    .ft__phase { font-size: 0.875rem; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; opacity: 0.85; }
    .ft__ring { position: relative; width: min(70vw, 320px); aspect-ratio: 1; }
    .ft__ring svg { width: 100%; height: 100%; transform: rotate(-90deg); }
    .ft__track { fill: none; stroke: color-mix(in srgb, var(--ms-text-inverse) 15%, transparent); stroke-width: 8; }
    .ft__fill { fill: none; stroke: var(--ms-action-border); stroke-width: 8; stroke-linecap: round; transition: stroke-dashoffset 1s linear; }
    .ft__fill--break { stroke: var(--ms-success-border); }
    .ft__time { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      font-family: var(--mainFontFamily); font-size: clamp(3rem, 14vw, 5rem); font-weight: 800; font-variant-numeric: tabular-nums; }
    .ft__note { margin: 0; opacity: 0.8; }
    .ft__actions { display: flex; gap: 12px; }
    .ft__actions button { min-height: 48px; }
  `,
})
export class FocusTimerComponent implements OnDestroy {
  readonly closed = output<void>();

  readonly circumference = 2 * Math.PI * 54;
  readonly onBreak = signal(false);
  readonly running = signal(true);
  readonly remaining = signal(FOCUS_MINUTES * 60);
  readonly rounds = signal(0);
  readonly label = computed(() => {
    const s = this.remaining();
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  });
  readonly progress = computed(() => 1 - this.remaining() / ((this.onBreak() ? BREAK_MINUTES : FOCUS_MINUTES) * 60));

  private readonly timer = setInterval(() => this.tick(), 1000);
  private wakeLock: WakeLock | null = null;

  constructor() {
    void this.keepAwake();
  }

  /** Bir saniye geçer; süre bitince çalışma ↔ mola. */
  tick(): void {
    if (!this.running()) return;
    const next = this.remaining() - 1;
    if (next > 0) {
      this.remaining.set(next);
      return;
    }
    if (!this.onBreak()) this.rounds.update((r) => r + 1);
    this.onBreak.update((b) => !b);
    this.remaining.set((this.onBreak() ? BREAK_MINUTES : FOCUS_MINUTES) * 60);
  }

  toggle(): void {
    this.running.update((r) => !r);
  }

  stop(): void {
    this.closed.emit();
  }

  ngOnDestroy(): void {
    clearInterval(this.timer);
    void this.wakeLock?.release().catch(() => undefined);
  }

  private async keepAwake(): Promise<void> {
    const nav = (typeof navigator !== 'undefined' ? navigator : null) as (Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLock> } }) | null;
    try {
      this.wakeLock = (await nav?.wakeLock?.request('screen')) ?? null;
    } catch {
      this.wakeLock = null;
    }
  }
}
