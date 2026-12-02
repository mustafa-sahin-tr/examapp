import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoDirective } from '@jsverse/transloco';
import { catchError, debounceTime, distinctUntilChanged, forkJoin, map, of } from 'rxjs';
import { TestService } from '../../services/test.service';
import { SubjectService } from '../../services/subject.service';
import { Subject } from '../../models/subject';
import { Paged, Test } from '../../models/test-instance';
import { WorksheetKind } from '../../models/activity';

export type SearchTab = 'all' | 'tests' | 'activities';

/** Recent searches are a per-device convenience (storage may be blocked). */
export const RECENT_SEARCHES_KEY = 'hedefokul.recentSearches';
const RECENT_MAX = 8;
const MIN_QUERY = 2;
const PAGE_SIZE = 30;
/** Rows per kind on the "All" tab. */
export const ALL_TAB_ROWS = 5;

interface KindResult {
  items: Test[];
  total: number;
}

const EMPTY: KindResult = { items: [], total: 0 };

/**
 * One search screen for students (issue #1381): tests and activities, "All / Tests / Activities" tabs with counts,
 * one-column result rows, recent searches when the box is empty. The query lives in `?q=` so back / forward work.
 */
@Component({
  selector: 'app-search',
  standalone: true,
  imports: [NgTemplateOutlet, ReactiveFormsModule, RouterLink, MatIconModule, MatButtonModule, MatProgressBarModule, TranslocoDirective],
  templateUrl: './search.component.html',
  styleUrls: ['./search.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SearchComponent implements OnInit {
  private readonly testService = inject(TestService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly subjects = toSignal(inject(SubjectService).loadCategories(), { initialValue: [] as Subject[] });

  readonly queryControl = new FormControl('', { nonNullable: true });
  readonly query = signal('');
  readonly tab = signal<SearchTab>('all');
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly tests = signal<KindResult>(EMPTY);
  readonly activities = signal<KindResult>(EMPTY);
  readonly recent = signal<string[]>(readRecent());
  readonly allTabRows = ALL_TAB_ROWS;

  readonly searching = computed(() => this.query().length >= MIN_QUERY);
  readonly totalCount = computed(() => this.tests().total + this.activities().total);
  readonly noResults = computed(() => this.searching() && !this.loading() && !this.error() && this.totalCount() === 0);
  private readonly subjectNames = computed(() => new Map(this.subjects().map((s) => [s.id, s.name])));

  ngOnInit(): void {
    const initial = (this.route.snapshot.queryParamMap?.get('q') ?? '').trim();
    this.queryControl.setValue(initial, { emitEvent: false });

    this.queryControl.valueChanges
      .pipe(
        map((value) => value.trim()),
        debounceTime(300),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((q) => {
        this.router.navigate([], { relativeTo: this.route, queryParams: { q: q || null }, replaceUrl: true });
        this.run(q);
      });

    this.run(initial);
  }

  private run(q: string): void {
    this.query.set(q);
    this.error.set(false);
    if (q.length < MIN_QUERY) {
      this.tests.set(EMPTY);
      this.activities.set(EMPTY);
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    const page = (kind: WorksheetKind) =>
      this.testService.listWorksheets({ search: q, kind, pageNumber: 1, pageSize: PAGE_SIZE }).pipe(
        map((p: Paged<Test>) => ({ items: p?.items ?? [], total: p?.totalCount ?? 0 }) as KindResult),
        catchError(() => {
          this.error.set(true);
          return of(EMPTY);
        })
      );
    forkJoin({ tests: page(WorksheetKind.Test), activities: page(WorksheetKind.Activity) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(({ tests, activities }) => {
        // A slower, older request must not overwrite a newer query's results.
        if (this.query() !== q) {
          return;
        }
        // Only searches that found something are worth offering again.
        if (tests.total + activities.total > 0) {
          this.rememberSearch(q);
        }
        this.tests.set(tests);
        this.activities.set(activities);
        this.loading.set(false);
      });
  }

  setTab(tab: SearchTab): void {
    this.tab.set(tab);
  }

  useRecent(q: string): void {
    this.queryControl.setValue(q);
  }

  clear(): void {
    this.queryControl.setValue('');
  }

  clearRecent(): void {
    this.recent.set([]);
    writeRecent([]);
  }

  subjectName(test: Test): string {
    return (test.subjectId != null ? this.subjectNames().get(test.subjectId) : undefined) ?? '';
  }

  private rememberSearch(q: string): void {
    const next = [q, ...this.recent().filter((r) => r.toLocaleLowerCase('tr') !== q.toLocaleLowerCase('tr'))].slice(
      0,
      RECENT_MAX
    );
    this.recent.set(next);
    writeRecent(next);
  }
}

function readRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

function writeRecent(list: string[]): void {
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list));
  } catch {
    // Storage blocked: recent searches are only a convenience.
  }
}
