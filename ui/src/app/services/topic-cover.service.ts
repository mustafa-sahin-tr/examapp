import { HttpClient } from '@angular/common/http';
import { Injectable, Injector, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  CoverTarget,
  TOPIC_COVER_DIR,
  TopicCoverEntry,
  TopicCoverMap,
  autoCoverKey,
  suggestCovers,
  topicCoverUrl,
} from '../shared/utils/topic-cover';

/**
 * Issue #1406: the ready-made cover manifest (static asset) and this environment's topic → cover map (API), loaded once.
 * HttpClient is resolved only in `ensureLoaded()`, so cards that read the signals need no HTTP providers in tests.
 */
@Injectable({ providedIn: 'root' })
export class TopicCoverService {
  private readonly injector = inject(Injector);
  private loading: Promise<void> | null = null;

  readonly entries = signal<readonly TopicCoverEntry[]>([]);
  readonly map = signal<TopicCoverMap | null>(null);

  ensureLoaded(): Promise<void> {
    if (this.loading) return this.loading;
    const http = this.injector.get(HttpClient, null);
    if (!http) return Promise.resolve();
    this.loading = Promise.all([
      firstValueFrom(http.get<{ covers: TopicCoverEntry[] }>(`${TOPIC_COVER_DIR}/manifest.json`))
        .then((m) => this.entries.set(m?.covers ?? []))
        .catch(() => undefined),
      firstValueFrom(http.get<TopicCoverMap>('/api/exam/topic-covers/map'))
        .then((m) => this.map.set(m ?? null))
        .catch(() => undefined),
    ]).then(() => undefined);
    return this.loading;
  }

  /** Automatic cover URL for a test, or null when it should use the subject's 3D cover. */
  autoCoverUrl(target: CoverTarget, subjectName: string | null | undefined): string | null {
    const key = autoCoverKey(target, subjectName, this.map(), this.entries());
    return key ? topicCoverUrl(key) : null;
  }

  suggestions(target: CoverTarget, subjectName: string | null | undefined): TopicCoverEntry[] {
    return suggestCovers(target, subjectName, this.map(), this.entries());
  }
}
