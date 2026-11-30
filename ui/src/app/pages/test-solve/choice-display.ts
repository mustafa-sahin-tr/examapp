import { computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { TestService } from '../../services/test.service';

const CHOICES_IN_IMAGE_KEY = 'testSolve.choicesInImage';

/** Öğrencinin cihazdaki seçimi; seçmediyse null (sunucu ayarı geçerli). */
function readChoicesInImage(): boolean | null {
  try {
    const stored = localStorage.getItem(CHOICES_IN_IMAGE_KEY);
    return stored === null ? null : stored === '1';
  } catch {
    return null;
  }
}

/**
 * Şık gösterimi: `InImage` iken soru şıklarıyla tek görsel, şıklar altta harf düğmesi; kalemle şıkkın üstü çizilir (şık eleme).
 * Varsayılan sunucu ayarından (`TestSolve:ChoiceDisplay`); `AllowStudentSwitch` açıksa öğrencinin cihazdaki seçimi önce gelir.
 * Ayar gelene kadar eski düzen (ayrı şık düğmeleri). Test çözme ve pratik / günün soruları aynı seçimi paylaşır.
 * Injection context'te çağrılır (alan başlatıcısı).
 */
export function createChoiceDisplay() {
  const settings = toSignal(inject(TestService).getTestSolveSettings().pipe(catchError(() => of(null))), {
    initialValue: null,
  });
  const preference = signal(readChoicesInImage());
  const canSwitch = computed(() => settings()?.allowStudentSwitch ?? false);
  const choicesInImage = computed(() => {
    const current = settings();
    const chosen = preference();
    if (current?.allowStudentSwitch && chosen !== null) return chosen;
    return current?.choiceDisplay === 'InImage';
  });
  const toggle = () => {
    const next = !choicesInImage();
    preference.set(next);
    try {
      localStorage.setItem(CHOICES_IN_IMAGE_KEY, next ? '1' : '0');
    } catch {
      // Gizli pencere / kapalı depolama: yalnız bu oturumda geçerli.
    }
  };
  return { choicesInImage, canSwitch, toggle };
}
