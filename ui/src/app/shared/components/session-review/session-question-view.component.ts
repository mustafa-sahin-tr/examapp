import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { SessionReviewQuestion } from '../../../models/session-review';
import { strokeCss, strokePath } from '../../utils/pen-color';

/** Kayıtlı çizgilerin genişliği (`test-solve-scratch-store.ts` SCRATCH_VIEW_WIDTH ile aynı). */
const VIEW_WIDTH = 1000;
const MIN_PAD_HEIGHT = 500;

/** Çizgilerdeki en büyük y değeri (karalama alanının yüksekliği kayıtlı değil; çizilen kadar gösterilir). */
export function maxStrokeY(strokes: readonly string[]): number {
  let max = 0;
  for (const stroke of strokes) {
    const numbers = strokePath(stroke).match(/\d+/g) ?? [];
    for (let i = 1; i < numbers.length; i += 2) max = Math.max(max, Number(numbers[i]));
  }
  return max;
}

/**
 * Soru görselinin üstündeki çizgilerin kapladığı alan (görsel birimiyle). Şıklar görseldeyken öğrenci kenar boşluğuna da
 * çizebilir: koordinatlar görsele göre, boşluktakiler eksi ya da görselden büyük. Alan en az görselin kendisi.
 */
export function inkExtent(strokes: readonly string[], imageHeight: number): { x: number; y: number; width: number; height: number } {
  let minX = 0;
  let minY = 0;
  let maxX = VIEW_WIDTH;
  let maxY = imageHeight;
  for (const stroke of strokes) {
    const numbers = (strokePath(stroke).match(/-?\d+/g) ?? []).map(Number);
    for (let i = 0; i + 1 < numbers.length; i += 2) {
      minX = Math.min(minX, numbers[i]);
      maxX = Math.max(maxX, numbers[i]);
      minY = Math.min(minY, numbers[i + 1]);
      maxY = Math.max(maxY, numbers[i + 1]);
    }
  }
  // Çizginin kalınlığı kenarda kesilmesin.
  const pad = (value: number, edge: number) => (value === edge ? 0 : 6);
  minX -= pad(minX, 0);
  minY -= pad(minY, 0);
  maxX += pad(maxX, VIEW_WIDTH);
  maxY += pad(maxY, imageHeight);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Issue #1310: öğrencinin bir sorudaki çizimleri, salt okunur — soru görseli ve üstüne çizdikleri, yanında karalama alanı
 * (çizgiler + not). Öğretmenin çözüm penceresi ve velinin sonuç penceresi kullanır.
 */
@Component({
  selector: 'app-session-question-view',
  standalone: true,
  imports: [TranslocoDirective],
  providers: [provideTranslocoScope('session-review')],
  templateUrl: './session-question-view.component.html',
  styleUrl: './session-question-view.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SessionQuestionViewComponent {
  readonly question = input.required<SessionReviewQuestion>();

  protected readonly viewWidth = VIEW_WIDTH;
  /** Görselin oranına göre çizim katmanının yüksekliği (görsel yüklenince). */
  protected readonly inkHeight = signal(VIEW_WIDTH);
  /** Çizim alanı; görsel bunun içinde kendi yerinde (yüzde konumla) durur. */
  protected readonly extent = computed(() => inkExtent(this.question().ink, this.inkHeight()));
  protected readonly imageBox = computed(() => {
    const e = this.extent();
    return {
      left: (-e.x / e.width) * 100,
      top: (-e.y / e.height) * 100,
      width: (VIEW_WIDTH / e.width) * 100,
    };
  });
  protected readonly padHeight = computed(() => Math.max(MIN_PAD_HEIGHT, maxStrokeY(this.question().strokes) + 40));
  protected readonly hasPad = computed(() => this.question().strokes.length > 0 || !!this.question().text?.trim());
  protected readonly strokePath = strokePath;
  protected readonly strokeCss = strokeCss;

  protected imageLoaded(image: HTMLImageElement): void {
    if (image.naturalWidth > 0) this.inkHeight.set(Math.round((image.naturalHeight / image.naturalWidth) * VIEW_WIDTH));
  }
}
