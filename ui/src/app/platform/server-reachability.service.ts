import { Injectable, InjectionToken, NgZone, computed, inject, signal } from '@angular/core';
import { gatewayUrl, isTabletApp } from './platform-urls';

/**
 * Issue #1404 — what the tablet app can reach:
 * - `online`: the server answers.
 * - `noInternet`: the device has no network (`navigator.onLine === false`).
 * - `serverDown`: the device has a network, but our server does not answer (down, tunnel / DNS problem, 5xx from the
 *   edge). Treated like offline: downloaded tests keep working.
 */
export type Reachability = 'online' | 'noInternet' | 'serverDown';

/** `GET /api/exam/ping` (exam API, anonymous 204). */
export const PING_PATH = '/api/exam/ping';
const PROBE_TIMEOUT_MS = 4000;
/** While the server is unreachable it is asked again this often (and on the browser `online` event). */
export const REPROBE_MS = 20_000;

/** Statuses that mean "the server did not answer" rather than "the server said no": no response, gateway / edge errors. */
export function isUnreachableStatus(status: number): boolean {
  return status === 0 || status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 530);
}

/** On only in the tablet app (tests switch it on). */
export const SERVER_REACHABILITY_ENABLED = new InjectionToken<boolean>('SERVER_REACHABILITY_ENABLED', {
  providedIn: 'root',
  factory: () => isTabletApp() && typeof window !== 'undefined',
});

function deviceOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Issue #1404: the tablet app's connection state. Passive: failed API calls report it (`reportFailure`,
 * `serverReachabilityInterceptor`); active: a ping on start, on `online` / `offline`, on "Try again", and every 20 s
 * while unreachable. On the web it always says `online` and never probes (the page itself comes from the server).
 */
@Injectable({ providedIn: 'root' })
export class ServerReachabilityService {
  private readonly zone = inject(NgZone);
  private readonly enabled = inject(SERVER_REACHABILITY_ENABLED);
  private readonly stateSignal = signal<Reachability>(this.enabled && deviceOffline() ? 'noInternet' : 'online');
  private probeInFlight: Promise<Reachability> | null = null;
  private reprobeTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly backOnlineListeners = new Set<() => void>();

  readonly state = this.stateSignal.asReadonly();
  readonly offline = computed(() => this.stateSignal() !== 'online');

  constructor() {
    if (!this.enabled) return;
    window.addEventListener('offline', () => this.zone.run(() => this.set('noInternet')));
    window.addEventListener('online', () => void this.probe());
  }

  /** Runs `listener` each time the state turns `online` again (e.g. send finished offline tests). */
  onBackOnline(listener: () => void): () => void {
    this.backOnlineListeners.add(listener);
    return () => this.backOnlineListeners.delete(listener);
  }

  /** An API call failed without a server answer. */
  reportFailure(status: number): void {
    if (!this.enabled || !isUnreachableStatus(status)) return;
    this.set(deviceOffline() ? 'noInternet' : 'serverDown');
  }

  /** An API call got a real answer from the server. */
  reportSuccess(): void {
    if (this.enabled && this.stateSignal() !== 'online') this.set('online');
  }

  /** Asks the server now; concurrent callers share one request. */
  probe(): Promise<Reachability> {
    if (!this.enabled) return Promise.resolve('online');
    if (deviceOffline()) {
      this.set('noInternet');
      return Promise.resolve('noInternet');
    }
    this.probeInFlight ??= this.ping()
      .then((ok) => {
        const next: Reachability = ok ? 'online' : deviceOffline() ? 'noInternet' : 'serverDown';
        this.zone.run(() => this.set(next));
        return next;
      })
      .finally(() => (this.probeInFlight = null));
    return this.probeInFlight;
  }

  private async ping(): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      const response = await fetch(gatewayUrl(PING_PATH), { cache: 'no-store', signal: controller.signal });
      return !isUnreachableStatus(response.status);
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private set(next: Reachability): void {
    const previous = this.stateSignal();
    this.stateSignal.set(next);
    this.scheduleReprobe(next);
    if (next === 'online' && previous !== 'online') {
      this.backOnlineListeners.forEach((listener) => listener());
    }
  }

  private scheduleReprobe(state: Reachability): void {
    if (this.reprobeTimer !== null) {
      clearTimeout(this.reprobeTimer);
      this.reprobeTimer = null;
    }
    if (state === 'online') return;
    this.zone.runOutsideAngular(() => {
      this.reprobeTimer = setTimeout(() => void this.probe(), REPROBE_MS);
    });
  }
}
