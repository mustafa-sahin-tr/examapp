import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { SearchComponent, RECENT_SEARCHES_KEY } from './search.component';
import { TestService } from '../../services/test.service';
import { SubjectService } from '../../services/subject.service';
import { WorksheetKind } from '../../models/activity';
import { Paged, Test } from '../../models/test-instance';
import { translocoTestingModule } from '../../shared/testing/transloco-testing';

function page(names: string[], total = names.length): Paged<Test> {
    return {
        pageNumber: 1,
        pageSize: 30,
        totalCount: total,
        items: names.map((name, i) => ({ id: i + 1, name, subjectId: 3, questionCount: 8 }) as Test),
    };
}

describe('SearchComponent (issue #1381)', () => {
    afterEach(() => localStorage.removeItem(RECENT_SEARCHES_KEY));

    function render(q: string, tests: Paged<Test>, activities: Paged<Test>) {
        const listWorksheets = vi.fn((filter: { kind: WorksheetKind }) =>
            of(filter.kind === WorksheetKind.Activity ? activities : tests)
        );
        TestBed.configureTestingModule({
            imports: [SearchComponent, translocoTestingModule()],
            providers: [
                provideRouter([]),
                { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({ q }) } } },
                { provide: TestService, useValue: { listWorksheets } },
                { provide: SubjectService, useValue: { loadCategories: () => of([{ id: 3, name: 'Fen' }]) } },
            ],
        });
        vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
        const fixture = TestBed.createComponent(SearchComponent);
        fixture.detectChanges();
        return { fixture, el: fixture.nativeElement as HTMLElement, listWorksheets };
    }

    it('query_SearchesTestsAndActivities_AllTabShowsBothWithCounts', () => {
        const names = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'];
        const { el, fixture, listWorksheets } = render('kesir', page(names, 12), page(['Etkinlik']));
        expect(listWorksheets).toHaveBeenCalledTimes(2);
        expect(listWorksheets.mock.calls.map((c) => c[0].kind)).toEqual([WorksheetKind.Test, WorksheetKind.Activity]);
        expect(el.querySelector('[data-testid="search-tab-all"]')?.textContent).toContain('13');
        // "All" shows at most 5 rows per kind.
        expect(el.querySelectorAll('.srch__row').length).toBe(5 + 1);
        expect(el.querySelector('[data-testid="search-result-1"]')?.getAttribute('href')).toBe('/test/1');
        expect(el.querySelector('[data-testid="search-result-1"]')?.textContent).toContain('Fen');

        (el.querySelector('[data-testid="search-tab-tests"]') as HTMLButtonElement).click();
        fixture.detectChanges();
        expect(el.querySelectorAll('.srch__row').length).toBe(6);
        expect(JSON.parse(localStorage.getItem(RECENT_SEARCHES_KEY) ?? '[]')).toEqual(['kesir']);
    });

    it('noResults_ShowsEmptyStateWithBrowseLink', () => {
        const { el } = render('zzz', page([]), page([]));
        expect(el.querySelector('[data-testid="search-empty"] a')?.getAttribute('href')).toBe('/tests');
        expect(localStorage.getItem(RECENT_SEARCHES_KEY)).toBeNull();
    });

    it('emptyBox_ShowsRecentSearches_TapRunsIt', async () => {
        localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(['açılar']));
        const { el, fixture, listWorksheets } = render('', page(['X']), page([]));
        expect(listWorksheets).not.toHaveBeenCalled();
        (el.querySelector('[data-testid="search-recent-0"]') as HTMLButtonElement).click();
        await new Promise((r) => setTimeout(r, 350));
        fixture.detectChanges();
        expect(listWorksheets).toHaveBeenCalled();
        expect(fixture.componentInstance.query()).toBe('açılar');
    });
});
