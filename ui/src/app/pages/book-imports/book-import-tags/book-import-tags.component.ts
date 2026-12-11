import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective } from '@jsverse/transloco';

import { BookImportService } from '../../../services/book-import.service';

export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 40;

/**
 * #1440: sahibin aktarıma koyduğu etiketler ("anahtar yok", "sonra bak" …); aktarım listesinde görünür ve süzülür. Öneriler
 * görünür işlerde kullanılan etiketlerden gelir. Her değişiklik hemen kaydedilir.
 */
@Component({
  selector: 'app-book-import-tags',
  standalone: true,
  imports: [MatIconModule, TranslocoDirective],
  templateUrl: './book-import-tags.component.html',
  styleUrl: './book-import-tags.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BookImportTagsComponent {
  private readonly api = inject(BookImportService);
  private readonly destroyRef = inject(DestroyRef);

  readonly jobId = input.required<string>();
  readonly tags = input<string[]>([]);
  readonly tagsChange = output<string[]>();

  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly known = signal<string[]>([]);
  readonly maxLength = MAX_TAG_LENGTH;
  readonly full = computed(() => this.tags().length >= MAX_TAGS);
  /** Bu aktarımda olmayan, daha önce kullanılmış etiketler. */
  readonly suggestions = computed(() => {
    const own = new Set(this.tags().map((t) => t.toLocaleLowerCase('tr')));
    return this.known().filter((t) => !own.has(t.toLocaleLowerCase('tr')));
  });
  readonly listId = `bit-tags-${Math.random().toString(36).slice(2, 8)}`;

  constructor() {
    // Öneriler okunamazsa yalnız serbest yazım kalır.
    this.api
      .counts()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (counts) => this.known.set(Object.keys(counts?.tags ?? {})), error: () => undefined });
  }

  add(input: HTMLInputElement): void {
    const tag = input.value.replace(/\s+/g, ' ').trim();
    if (!tag || this.saving()) return;
    if (this.tags().some((t) => t.toLocaleLowerCase('tr') === tag.toLocaleLowerCase('tr'))) {
      input.value = '';
      return;
    }
    this.save([...this.tags(), tag], () => (input.value = ''));
  }

  remove(tag: string): void {
    if (this.saving()) return;
    this.save(this.tags().filter((t) => t !== tag));
  }

  private save(tags: string[], done?: () => void): void {
    this.saving.set(true);
    this.error.set(null);
    this.api
      .setTags(this.jobId(), tags)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (saved) => {
          this.saving.set(false);
          done?.();
          if (saved.some((t) => !this.known().includes(t))) this.known.update((k) => [...k, ...saved.filter((t) => !k.includes(t))]);
          this.tagsChange.emit(saved);
        },
        error: (err: HttpErrorResponse) => {
          this.saving.set(false);
          // '' → genel "kaydedilemedi" metni.
          this.error.set(err.status === 400 && err.error?.message ? err.error.message : '');
        },
      });
  }
}
