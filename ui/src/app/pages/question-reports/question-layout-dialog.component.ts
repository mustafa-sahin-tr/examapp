import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { TranslocoDirective } from '@jsverse/transloco';
import { PageBox, QuestionLayout } from '../../models/question-report';
import { QuestionReportService } from '../../services/question-report.service';

export interface QuestionLayoutDialogData {
  questionId: number;
}

type Drag = { target: number; mode: 'move' | 'resize'; startX: number; startY: number; box: PageBox };

/** Soru kutusu -1, şıklar 0..n-1. */
const QUESTION = -1;
const LETTERS = 'ABCDEFGH';

/** Sayfa pikseli; görünür alanın kutu çevresindeki payı. */
const MARGIN = 80;
const MIN = 12;

/**
 * #1425: kitap sorusunun şık kutularını kitap sayfası üzerinde düzenler. Kutu sürüklenir, sağ alt tutamakla boyutlanır;
 * "Öneriyi uygula" mürekkebe göre önerilen kutuları (#1423) yükler. Kaydedince sunucu soru ve şık görsellerini sayfadan
 * yeniden keser; diyalog `true` ile kapanır. Soru kutusu şıkları kapsayacak kadar büyütülür (sunucu dışarıdaki şıkkı reddeder).
 */
@Component({
  selector: 'app-question-layout-dialog',
  standalone: true,
  imports: [MatButtonModule, MatDialogModule, TranslocoDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t; prefix: 'question-reports.layout'">
      <h2 mat-dialog-title>{{ t('title') }}@if (layout()?.number; as n) { · {{ t('number', { n }) }} }</h2>
      <mat-dialog-content class="layout">
        @if (failed()) {
          <p class="layout__error" role="alert">{{ t('loadError') }}</p>
        } @else if (layout(); as l) {
          <p class="layout__hint">
            {{ t('hint') }}
            @if (l.cut && !l.suggested) {
              <span class="layout__warn">{{ t('cutNoSuggestion') }}</span>
            } @else if (l.suggested && l.suggestionCut) {
              <span class="layout__warn">{{ t('suggestionPartial') }}</span>
            }
          </p>
          <svg #svg class="layout__page" [attr.viewBox]="viewBox()" preserveAspectRatio="xMidYMin meet"
            (pointermove)="move($event)" (pointerup)="end()" (pointercancel)="end()" (pointerleave)="end()"
            data-testid="layout-canvas">
            @if (imageUrl(); as src) {
              <image [attr.href]="src" x="0" y="0" [attr.width]="l.pageWidth" [attr.height]="l.pageHeight" />
            }
            <rect class="layout__question" [attr.x]="question().x" [attr.y]="question().y"
              [attr.width]="question().width" [attr.height]="question().height" (pointerdown)="start($event, -1, 'move')" />
            <rect class="layout__handle" [attr.x]="question().x + question().width - handle()" [attr.y]="question().y + question().height - handle()"
              [attr.width]="handle()" [attr.height]="handle()" (pointerdown)="start($event, -1, 'resize')" />
            @for (c of choices(); track $index; let i = $index) {
              <rect class="layout__choice" [attr.x]="c.x" [attr.y]="c.y" [attr.width]="c.width" [attr.height]="c.height"
                (pointerdown)="start($event, i, 'move')" [attr.data-testid]="'layout-choice-' + i" />
              <text class="layout__letter" [attr.x]="c.x + 4" [attr.y]="c.y + handle() * 1.6" [attr.font-size]="handle() * 1.6">{{ letter(i) }}</text>
              <rect class="layout__handle" [attr.x]="c.x + c.width - handle()" [attr.y]="c.y + c.height - handle()"
                [attr.width]="handle()" [attr.height]="handle()" (pointerdown)="start($event, i, 'resize')" />
            }
          </svg>
          @if (saveFailed()) {
            <p class="layout__error" role="alert">{{ t('saveError') }}</p>
          }
        } @else {
          <p>{{ t('loading') }}</p>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        @if (layout()?.suggested) {
          <button mat-stroked-button type="button" (click)="applySuggestion()" data-testid="layout-suggest">{{ t('suggest') }}</button>
        }
        <button mat-button type="button" [disabled]="!layout()" (click)="reset()">{{ t('reset') }}</button>
        <button mat-button type="button" mat-dialog-close>{{ t('cancel') }}</button>
        <button mat-flat-button type="button" [disabled]="!layout() || saving()" (click)="save()" data-testid="layout-save">{{ t('save') }}</button>
      </mat-dialog-actions>
    </ng-container>
  `,
  styleUrl: './question-layout-dialog.component.scss',
})
export class QuestionLayoutDialogComponent implements OnInit {
  private readonly data = inject<QuestionLayoutDialogData>(MAT_DIALOG_DATA);
  private readonly dialogRef = inject(MatDialogRef<QuestionLayoutDialogComponent, boolean>);
  private readonly reports = inject(QuestionReportService);
  private readonly svg = viewChild<ElementRef<SVGSVGElement>>('svg');

  protected readonly layout = signal<QuestionLayout | null>(null);
  protected readonly imageUrl = signal<string | null>(null);
  protected readonly question = signal<PageBox>({ x: 0, y: 0, width: 0, height: 0 });
  protected readonly choices = signal<PageBox[]>([]);
  protected readonly failed = signal(false);
  protected readonly saveFailed = signal(false);
  protected readonly saving = signal(false);
  private drag: Drag | null = null;

  /** Görünür alan: kutuların çevresi + pay (sayfaya kırpılı). */
  protected readonly viewBox = computed(() => {
    const l = this.layout();
    if (!l) {
      return '0 0 1 1';
    }
    const all = [this.question(), ...this.choices()];
    const left = Math.max(0, Math.min(...all.map((b) => b.x)) - MARGIN);
    const top = Math.max(0, Math.min(...all.map((b) => b.y)) - MARGIN);
    const right = Math.min(l.pageWidth, Math.max(...all.map((b) => b.x + b.width)) + MARGIN);
    const bottom = Math.min(l.pageHeight, Math.max(...all.map((b) => b.y + b.height)) + MARGIN);
    return `${left} ${top} ${right - left} ${bottom - top}`;
  });

  /** Tutamak boyu sayfa genişliğine göre (ekranda ~12 px). */
  protected readonly handle = computed(() => Math.max(10, Math.round((this.layout()?.pageWidth ?? 1000) / 120)));

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      const url = this.imageUrl();
      if (url) {
        URL.revokeObjectURL(url);
      }
    });
  }

  ngOnInit(): void {
    this.reports.layout(this.data.questionId).subscribe({
      next: (layout) => {
        this.layout.set(layout);
        this.reset();
        this.reports.pageImage(layout.bookId, layout.filePage).subscribe({
          next: (blob) => this.imageUrl.set(URL.createObjectURL(blob)),
          error: () => this.failed.set(true),
        });
      },
      error: () => this.failed.set(true),
    });
  }

  protected letter(i: number): string {
    return LETTERS[i] ?? String(i + 1);
  }

  protected reset(): void {
    const l = this.layout();
    if (l) {
      this.question.set({ ...l.question });
      this.choices.set(l.choices.map((c) => ({ ...c })));
    }
  }

  protected applySuggestion(): void {
    const suggested = this.layout()?.suggested;
    if (suggested) {
      this.choices.set(suggested.map((c) => ({ ...c })));
      this.question.set(this.cover(this.question(), suggested));
    }
  }

  protected start(event: PointerEvent, target: number, mode: Drag['mode']): void {
    event.preventDefault();
    event.stopPropagation();
    const point = this.point(event);
    if (!point) {
      return;
    }
    const box = target === QUESTION ? this.question() : this.choices()[target];
    this.drag = { target, mode, startX: point.x, startY: point.y, box: { ...box } };
    (event.target as Element).setPointerCapture?.(event.pointerId);
  }

  protected move(event: PointerEvent): void {
    const drag = this.drag;
    const l = this.layout();
    const point = drag && l ? this.point(event) : null;
    if (!drag || !l || !point) {
      return;
    }
    const dx = Math.round(point.x - drag.startX);
    const dy = Math.round(point.y - drag.startY);
    const b = drag.box;
    const next =
      drag.mode === 'move'
        ? { ...b, x: clamp(b.x + dx, 0, l.pageWidth - b.width), y: clamp(b.y + dy, 0, l.pageHeight - b.height) }
        : { ...b, width: clamp(b.width + dx, MIN, l.pageWidth - b.x), height: clamp(b.height + dy, MIN, l.pageHeight - b.y) };
    if (drag.target === QUESTION) {
      this.question.set(next);
    } else {
      this.choices.update((list) => list.map((c, i) => (i === drag.target ? next : c)));
    }
  }

  protected end(): void {
    this.drag = null;
  }

  protected save(): void {
    const l = this.layout();
    if (!l || this.saving()) {
      return;
    }
    const choices = this.choices();
    const question = this.cover(this.question(), choices);
    this.question.set(question);
    this.saving.set(true);
    this.saveFailed.set(false);
    this.reports.saveLayout(l.questionId, { question, choices }).subscribe({
      next: () => this.dialogRef.close(true),
      error: () => {
        this.saving.set(false);
        this.saveFailed.set(true);
      },
    });
  }

  /** Soru kutusunu şıkları kapsayacak kadar büyütür. */
  private cover(question: PageBox, choices: PageBox[]): PageBox {
    const left = Math.min(question.x, ...choices.map((c) => c.x));
    const top = Math.min(question.y, ...choices.map((c) => c.y));
    const right = Math.max(question.x + question.width, ...choices.map((c) => c.x + c.width));
    const bottom = Math.max(question.y + question.height, ...choices.map((c) => c.y + c.height));
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  private point(event: PointerEvent): DOMPoint | null {
    const svg = this.svg()?.nativeElement;
    const matrix = svg?.getScreenCTM();
    if (!svg || !matrix) {
      return null;
    }
    return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}
