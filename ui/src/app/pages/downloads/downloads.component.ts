import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatSnackBar } from '@angular/material/snack-bar';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { OfflineDownloadsService } from '../../services/offline-downloads.service';
import { OFFLINE_MAX_DOWNLOADS, OfflineDownload, offlineSolveRoute } from '../../models/offline';
import { WorksheetKind } from '../../models/activity';

/**
 * Issue #1378 (slice 3): the tablet app's Downloads tab — sessions stored on the device for offline solving, with size,
 * state and delete. A row opens the offline solve screen (slice 4).
 */
@Component({
  selector: 'app-downloads',
  standalone: true,
  imports: [DatePipe, RouterLink, MatIconModule, MatButtonModule, TranslocoDirective],
  templateUrl: './downloads.component.html',
  styleUrls: ['./downloads.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DownloadsComponent implements OnInit {
  private readonly downloads = inject(OfflineDownloadsService);
  private readonly router = inject(Router);
  private readonly snackBar = inject(MatSnackBar);
  private readonly transloco = inject(TranslocoService);

  readonly max = OFFLINE_MAX_DOWNLOADS;
  readonly items = this.downloads.items;
  readonly loading = signal(true);
  readonly removing = signal<number | null>(null);
  readonly totalSize = computed(() => formatSize(this.downloads.totalBytes()));
  protected readonly WorksheetKind = WorksheetKind;

  readonly syncing = this.downloads.syncing;

  async ngOnInit(): Promise<void> {
    try {
      await this.downloads.load();
    } finally {
      this.loading.set(false);
    }
    // Slice 5: finished sessions go to the server as soon as there is a network.
    const { sent } = await this.downloads.syncFinished();
    if (sent > 0) this.notify('sent', { count: sent });
  }

  size(item: OfflineDownload): string {
    return formatSize(item.sizeBytes);
  }

  /**
   * Solve from the device (slice 4). A sent one opens its result. A finished one has nothing left to solve: it is sent
   * now (slice 5) and its result opens; without a network it waits with a message.
   */
  async open(item: OfflineDownload): Promise<void> {
    if (item.state === 'synced') {
      void this.router.navigate(['/test', item.worksheetId]);
      return;
    }
    if (!item.finished) {
      void this.router.navigate(offlineSolveRoute(item));
      return;
    }
    if (this.syncing().has(item.instanceId)) return;
    const result = await this.downloads.sync(item.instanceId);
    if (result.ok) {
      this.notify(result.rejected > 0 ? 'sentWithRejected' : 'sentOne', { count: result.rejected });
      void this.router.navigate(['/test', result.worksheetId]);
      return;
    }
    if (result.reason === 'busy') return;
    this.notify(result.reason === 'offline' ? 'waitingForNetwork' : 'sendFailed');
  }

  private notify(key: string, params?: Record<string, unknown>): void {
    this.snackBar.open(this.transloco.translate(`downloads.${key}`, params), this.transloco.translate('downloads.dismiss'), { duration: 4000 });
  }

  async remove(item: OfflineDownload): Promise<void> {
    if (this.removing() !== null) return;
    this.removing.set(item.instanceId);
    try {
      const result = await this.downloads.remove(item.instanceId);
      const key = result.ok ? 'removed' : result.reason === 'unsynced' ? 'removeUnsynced' : 'removeFailed';
      this.snackBar.open(this.transloco.translate(`downloads.${key}`), this.transloco.translate('downloads.dismiss'), { duration: 3000 });
    } finally {
      this.removing.set(null);
    }
  }
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
