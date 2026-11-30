import { signal } from '@angular/core';
import { SCRATCH_VIEW_WIDTH } from './test-solve-scratch-store';

/** Bundan yakın noktalar kaydedilmez (alan birimi); notları küçük tutar. */
const MIN_POINT_DISTANCE = 3;

/**
 * Issue #782, #1175: bir SVG yüzeyinde parmak, kalem ya da fareyle tek çizgi çizme. Koordinatlar yüzey genişliği
 * {@link SCRATCH_VIEW_WIDTH} sayılarak tutulur. Kalem görüldükten sonra dokunma çizmez (avuç içi).
 */
export class ScratchStrokeInput {
  /**
   * Koordinatların ölçüldüğü öğe; verilmezse çizilen yüzeyin kendisi. Soru görselinin dışına da taşan karalama katmanı
   * görseli verir: koordinatlar görsele göre kalır (öğretmen ekranında aynı yere düşer), kenar boşluğu eksi ya da görsel
   * genişliğinden büyük değer alır.
   */
  constructor(private readonly reference?: () => Element | null) {}

  /** Çizilmekte olan çizgi; bırakılınca {@link end} döner. */
  readonly current = signal<string | null>(null);

  private activePointerId: number | null = null;
  private lastPoint: { x: number; y: number } | null = null;
  private penSeen = false;

  /** Çizgi başladıysa true. */
  start(event: PointerEvent): boolean {
    if (this.activePointerId !== null || !event.isPrimary) return false;
    if (event.pointerType === 'pen') {
      this.penSeen = true;
    } else if (event.pointerType === 'touch' && this.penSeen) {
      return false;
    }
    event.preventDefault();
    const surface = event.currentTarget as Element;
    try {
      surface.setPointerCapture?.(event.pointerId);
    } catch {
      // Tarayıcı işaretçiyi kendi hareketine aldıysa yakalama atar; çizgi yine başlar (yalnız yüzey dışına taşınca kesilir).
    }
    this.activePointerId = event.pointerId;
    const point = toPoint(event, this.reference?.() ?? surface, !this.reference);
    this.lastPoint = point;
    // Tek dokunuş da nokta olarak görünsün diye ilk nokta iki kez yazılır.
    this.current.set(`M${point.x} ${point.y}L${point.x} ${point.y}`);
    return true;
  }

  extend(event: PointerEvent): void {
    if (event.pointerId !== this.activePointerId) return;
    event.preventDefault();
    const surface = event.currentTarget as Element;
    const events = event.getCoalescedEvents?.() ?? [];
    let stroke = this.current() ?? '';
    for (const moved of events.length ? events : [event]) {
      const point = toPoint(moved, this.reference?.() ?? surface, !this.reference);
      if (this.lastPoint && Math.hypot(point.x - this.lastPoint.x, point.y - this.lastPoint.y) < MIN_POINT_DISTANCE) {
        continue;
      }
      stroke += `L${point.x} ${point.y}`;
      this.lastPoint = point;
    }
    this.current.set(stroke);
  }

  /**
   * iPad'de kalem kaldırılınca `pointerup` / `pointercancel` bazen hiç gelmez (Safari dokunuşu metin seçimi gibi kendi
   * hareketine alır); eski işaretçi açık kalırsa sonraki çizgiler başlamaz. Yeni birincil işaretçi gelince açık kalan çizgi
   * biter ve döner (kaydedilsin diye); öyle bir çizgi yoksa null. Kalemden sonra gelen dokunuş (avuç içi) bitirmez.
   */
  takeStale(event: PointerEvent): string | null {
    if (this.activePointerId === null || this.activePointerId === event.pointerId || !event.isPrimary) return null;
    if (event.pointerType === 'touch' && this.penSeen) return null;
    const stroke = this.current();
    this.activePointerId = null;
    this.lastPoint = null;
    this.current.set(null);
    return stroke;
  }

  /** Biten çizgi; bu çizginin işaretçisi değilse null. */
  end(event: PointerEvent): string | null {
    if (event.pointerId !== this.activePointerId) return null;
    const stroke = this.current();
    this.activePointerId = null;
    this.lastPoint = null;
    this.current.set(null);
    return stroke;
  }
}

function toPoint(event: PointerEvent, reference: Element, clamp: boolean): { x: number; y: number } {
  const rect = reference.getBoundingClientRect();
  const unit = SCRATCH_VIEW_WIDTH / rect.width;
  const x = Math.round((event.clientX - rect.left) * unit);
  const y = Math.round((event.clientY - rect.top) * unit);
  return clamp ? { x: Math.max(0, x), y: Math.max(0, y) } : { x, y };
}
