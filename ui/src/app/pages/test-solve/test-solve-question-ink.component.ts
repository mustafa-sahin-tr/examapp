import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { colorStroke, penColor, penColorCss, strokeCss, strokePath } from '../../shared/utils/pen-color';
import { ScratchStrokeInput } from './scratch-stroke-input';
import { SCRATCH_VIEW_WIDTH, ScratchScope, readInkStrokes, writeInkStrokes } from './test-solve-scratch-store';

/**
 * Issue #1175: soru görselinin üstünde kalemle karalama katmanı. Çizim yalnız {@link active} iken; kapalıyken çizgiler
 * görünür ama dokunuş görsele geçer. Karalama alanı (#782) gibi cihazda tutulur, #1310 ile sunucuya da gider (öğretmen
 * ve veli görür); test bitince cihazdan silinir.
 */
@Component({
  selector: 'app-test-solve-question-ink',
  standalone: true,
  imports: [TranslocoDirective],
  templateUrl: './test-solve-question-ink.component.html',
  styleUrl: './test-solve-question-ink.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.is-active]': 'active()' },
})
export class TestSolveQuestionInkComponent {
  readonly instanceId = input.required<ScratchScope>();
  /** `TestInstanceQuestion.id`. */
  readonly questionId = input.required<number>();
  readonly active = input(false);

  /**
   * Katman soru görselinin çerçevesinden geniş olabilir (şıklar görseldeyken tüm kart karalanır). Koordinatlar yine
   * çerçeveye (görsele) göre tutulur: görünüm kutusu katmanın çerçeveye göre konumundan hesaplanır, kenar boşluğundaki
   * çizgi eksi ya da genişlikten büyük değer alır. Öğretmen / veli görünümünde çizgiler görselde aynı yere düşer.
   */
  protected readonly viewBox = signal(`0 0 ${SCRATCH_VIEW_WIDTH} ${SCRATCH_VIEW_WIDTH}`);
  readonly strokes = linkedSignal(() => readInkStrokes(this.instanceId(), this.questionId()));
  /** Temizlenen çizgiler; temizleme de geri alınabilir. Soru değişince unutulur. */
  private readonly cleared = linkedSignal<number, string[] | null>({ source: this.questionId, computation: () => null });
  readonly canUndo = computed(() => this.strokes().length > 0 || !!this.cleared()?.length);
  readonly saveFailed = signal(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /**
   * Koordinatların ölçüldüğü çerçeve: soru görünümünün `.qcv4-image-frame`'i (katmanın DOM'daki ebeveyni). Başka bir
   * yere konursa katmanın kendisi ölçülür.
   */
  private readonly frame = (): Element | null => {
    const parent = this.host.nativeElement.parentElement;
    return parent?.classList.contains('qcv4-image-frame') ? parent : null;
  };
  private readonly strokeInput = new ScratchStrokeInput(this.frame);
  protected readonly currentStroke = this.strokeInput.current;
  protected readonly currentCss = computed(() => penColorCss(penColor()));
  protected readonly strokePath = strokePath;
  protected readonly strokeCss = strokeCss;

  constructor() {
    effect((onCleanup) => {
      const element = this.host.nativeElement;
      this.measure(element);
      const observer = new ResizeObserver(() => this.measure(element));
      observer.observe(element);
      const frame = this.frame();
      if (frame) observer.observe(frame);
      // iPad Safari kalem dokunuşunu pointer olayının preventDefault'una rağmen metin seçimine / büyütece alabiliyor;
      // açıkken touch olayları da durdurulur (pasif olmayan dinleyici gerekir).
      const stopTouch = (touch: TouchEvent) => {
        if (this.active() && touch.cancelable) touch.preventDefault();
      };
      element.addEventListener('touchstart', stopTouch, { passive: false });
      element.addEventListener('touchmove', stopTouch, { passive: false });
      onCleanup(() => {
        observer.disconnect();
        element.removeEventListener('touchstart', stopTouch);
        element.removeEventListener('touchmove', stopTouch);
      });
    });
  }

  protected startStroke(event: PointerEvent): void {
    if (!this.active()) return;
    const stale = this.strokeInput.takeStale(event);
    if (stale !== null) this.commit(stale);
    this.strokeInput.start(event);
  }

  protected extendStroke(event: PointerEvent): void {
    this.strokeInput.extend(event);
  }

  protected endStroke(event: PointerEvent): void {
    const stroke = this.strokeInput.end(event);
    if (stroke !== null) this.commit(stroke);
  }

  private commit(stroke: string): void {
    this.cleared.set(null);
    this.save([...this.strokes(), colorStroke(stroke, penColor())]);
  }

  undo(): void {
    const cleared = this.cleared();
    this.cleared.set(null);
    this.save(cleared?.length ? cleared : this.strokes().slice(0, -1));
  }

  clear(): void {
    const strokes = this.strokes();
    if (!strokes.length) return;
    this.cleared.set(strokes);
    this.save([]);
  }

  private save(strokes: string[]): void {
    this.strokes.set(strokes);
    this.saveFailed.set(!writeInkStrokes(this.instanceId(), this.questionId(), strokes));
  }

  private measure(element: HTMLElement): void {
    const box = element.getBoundingClientRect();
    const frame = this.frame()?.getBoundingClientRect() ?? box;
    if (box.width > 0 && box.height > 0 && frame.width > 0) {
      const unit = SCRATCH_VIEW_WIDTH / frame.width;
      const round = (value: number) => Math.round(value * unit);
      this.viewBox.set(
        `${round(box.left - frame.left)} ${round(box.top - frame.top)} ${round(box.width)} ${round(box.height)}`,
      );
    }
  }
}
