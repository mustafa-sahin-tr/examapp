import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { translocoTestingModule } from '../../shared/testing/transloco-testing';
import { DownloadsComponent, formatSize } from './downloads.component';
import { OfflineDownloadsService } from '../../services/offline-downloads.service';
import { OfflineDownload } from '../../models/offline';
import { WorksheetKind } from '../../models/activity';

const item = (over: Partial<OfflineDownload> = {}): OfflineDownload => ({
  instanceId: 41, worksheetId: 7, name: 'Kesirler 1', kind: WorksheetKind.Test, subjectName: 'Matematik', questionCount: 12,
  timeLimitSeconds: 600, sizeBytes: 2_500_000, downloadedAt: '2026-12-02T10:00:00Z', state: 'downloaded', images: {}, ...over,
});

describe('DownloadsComponent (#1378)', () => {
  const items = signal<OfflineDownload[]>([]);
  const service = {
    items,
    totalBytes: signal(0),
    load: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue({ ok: true }),
    syncing: signal<ReadonlySet<number>>(new Set()),
    syncFinished: vi.fn().mockResolvedValue({ sent: 0, waiting: 0 }),
    sync: vi.fn(),
  };
  const snackBar = { open: vi.fn() };

  async function render(list: OfflineDownload[]) {
    items.set(list);
    service.totalBytes.set(list.reduce((s, i) => s + i.sizeBytes, 0));
    await TestBed.configureTestingModule({
      imports: [DownloadsComponent, translocoTestingModule()],
      providers: [
        provideRouter([]),
        { provide: OfflineDownloadsService, useValue: service },
        { provide: MatSnackBar, useValue: snackBar },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(DownloadsComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(() => {
    service.remove.mockClear();
    snackBar.open.mockClear();
  });

  it('empty_ShowsTheEmptyState', async () => {
    const fixture = await render([]);
    expect(fixture.nativeElement.querySelector('[data-testid="downloads-empty"]')).not.toBeNull();
  });

  it('list_ShowsRowsAndBlocksDeletingUnsentWork', async () => {
    const fixture = await render([item(), item({ instanceId: 42, worksheetId: 8, state: 'inProgress' })]);
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('[data-testid="download-41"]')?.textContent).toContain('Kesirler 1');
    expect((el.querySelector('[data-testid="download-remove-41"]') as HTMLButtonElement).disabled).toBe(false);
    expect((el.querySelector('[data-testid="download-remove-42"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('remove_CallsTheServiceAndConfirms', async () => {
    const fixture = await render([item()]);
    (fixture.nativeElement.querySelector('[data-testid="download-remove-41"]') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(service.remove).toHaveBeenCalledWith(41);
    expect(snackBar.open).toHaveBeenCalledTimes(1);
  });

  it('open_SolvesFromTheDevice', async () => {
    const fixture = await render([item()]);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    (fixture.nativeElement.querySelector('[data-testid="download-41"] .dl__open') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith(['/offline', 41]);
  });

  it('openActivity_OpensTheActivityPlayerOnTheDevice', async () => {
    const fixture = await render([item({ kind: WorksheetKind.Activity })]);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    (fixture.nativeElement.querySelector('[data-testid="download-41"] .dl__open') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith(['/offline-activity', 41]);
  });

  it('openFinished_SendsAndOpensTheResult', async () => {
    service.sync.mockResolvedValue({ ok: true, worksheetId: 7, rejected: 0 });
    const fixture = await render([item({ state: 'inProgress', finished: true })]);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await fixture.componentInstance.open(fixture.componentInstance.items()[0]);

    expect(service.sync).toHaveBeenCalledWith(41);
    expect(navigate).toHaveBeenCalledWith(['/test', 7]);
  });

  it('openFinished_Offline_SaysItWaits', async () => {
    service.sync.mockResolvedValue({ ok: false, reason: 'offline' });
    const fixture = await render([item({ state: 'inProgress', finished: true })]);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    snackBar.open.mockClear();
    await fixture.componentInstance.open(fixture.componentInstance.items()[0]);

    expect(navigate).not.toHaveBeenCalled();
    expect(snackBar.open).toHaveBeenCalledTimes(1);
  });

  it('formatSize_UsesKbAndMb', () => {
    expect(formatSize(300)).toBe('1 KB');
    expect(formatSize(20_480)).toBe('20 KB');
    expect(formatSize(2_500_000)).toBe('2.4 MB');
  });
});
