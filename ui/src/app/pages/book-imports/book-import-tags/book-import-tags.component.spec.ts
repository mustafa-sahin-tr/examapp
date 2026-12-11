import type { MockedObject } from 'vitest';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { BookImportTagsComponent } from './book-import-tags.component';
import { BookImportService } from '../../../services/book-import.service';
import { translocoTestingModule } from '../../../shared/testing/transloco-testing';
import tr from '../../../../../public/i18n/book-imports/tr.json';

@Component({
  standalone: true,
  imports: [BookImportTagsComponent],
  template: `<app-book-import-tags jobId="j1" [tags]="tags()" (tagsChange)="tags.set($event)" />`,
})
class HostComponent {
  readonly tags = signal<string[]>(['anahtar yok']);
}

describe('BookImportTagsComponent (#1440)', () => {
  let fixture: ComponentFixture<HostComponent>;
  let api: MockedObject<BookImportService>;

  const el = () => fixture.nativeElement as HTMLElement;
  const input = () => el().querySelector<HTMLInputElement>('[data-testid="tag-input"]')!;
  const tagTexts = () => Array.from(el().querySelectorAll('.bit__tag span')).map((s) => s.textContent?.trim());
  const type = (value: string) => {
    input().value = value;
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();
  };

  beforeEach(() => {
    api = {
      counts: vi.fn().mockReturnValue(of({ total: 3, awaitingConfirmation: 0, failed: 0, tags: { 'anahtar yok': 2, 'sonra bak': 1 } })),
      setTags: vi.fn().mockImplementation((_id: string, tags: string[]) => of(tags)),
    } as unknown as MockedObject<BookImportService>;
    TestBed.configureTestingModule({
      imports: [HostComponent, translocoTestingModule({ langs: { 'book-imports/tr': tr } })],
      providers: [{ provide: BookImportService, useValue: api }],
    });
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
  });

  it('add_SavesAllTags_ClearsTheInput_AndSuggestsUnusedKnownTags', () => {
    expect(tagTexts()).toEqual(['anahtar yok']);
    expect(Array.from(el().querySelectorAll('datalist option')).map((o) => o.getAttribute('value'))).toEqual(['sonra bak']);

    type('  sayfa   40  ');

    expect(api.setTags).toHaveBeenCalledWith('j1', ['anahtar yok', 'sayfa 40']);
    expect(tagTexts()).toEqual(['anahtar yok', 'sayfa 40']);
    expect(input().value).toBe('');
  });

  it('add_SameTagInOtherCase_IsIgnored_EmptyIsIgnored', () => {
    type('ANAHTAR YOK');
    type('   ');
    expect(api.setTags).not.toHaveBeenCalled();
  });

  it('remove_SavesTheRest', () => {
    el().querySelector<HTMLButtonElement>('.bit__remove')!.click();
    fixture.detectChanges();
    expect(api.setTags).toHaveBeenCalledWith('j1', []);
    expect(tagTexts()).toEqual([]);
    expect(input().placeholder).toBe(tr.tags.add);
  });

  it('error_ShowsServerMessage_OrGenericText', () => {
    api.setTags.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 400, error: { message: 'Çok uzun.' } })));
    type('x');
    expect(el().querySelector('[role="alert"]')!.textContent!.trim()).toBe('Çok uzun.');
    expect(tagTexts()).toEqual(['anahtar yok']);

    api.setTags.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 500 })));
    type('y');
    expect(el().querySelector('[role="alert"]')!.textContent!.trim()).toBe(tr.tags.saveFailed);
  });

  it('full_HidesTheInput', () => {
    fixture.componentInstance.tags.set(Array.from({ length: 10 }, (_, i) => `t${i}`));
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="tag-input"]')).toBeNull();
  });
});
