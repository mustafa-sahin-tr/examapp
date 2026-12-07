import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoDirective } from '@jsverse/transloco';
import { ServerReachabilityService } from '../../../platform/server-reachability.service';

/**
 * Issue #1404 (tablet app): says which connection problem it is — no internet on the device, or our server cannot be
 * reached — and that downloaded tests keep working. Hidden while online.
 */
@Component({
  selector: 'app-connection-bar',
  imports: [RouterLink, MatButtonModule, MatIconModule, TranslocoDirective],
  templateUrl: './connection-bar.component.html',
  styleUrl: './connection-bar.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConnectionBarComponent {
  private readonly reachability = inject(ServerReachabilityService);
  /** Hide the "Downloads" link when already there. */
  readonly onDownloads = input(false);
  readonly state = this.reachability.state;
  readonly serverDown = computed(() => this.state() === 'serverDown');
  readonly checking = signal(false);

  async retry(): Promise<void> {
    this.checking.set(true);
    try {
      await this.reachability.probe();
    } finally {
      this.checking.set(false);
    }
  }
}
