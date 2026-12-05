import type { MockedObject } from 'vitest';
import { HttpClient, HttpErrorResponse, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { LoginSessionNoticeService } from '../../services/login-session-notice.service';
import { isLoginSessionError, loginSessionInterceptor } from './login-session.interceptor';

/** Issue #1372: one login per student — the exam API's 401 / 409 answers open the notice once; other errors pass. */
describe('loginSessionInterceptor (issue #1372)', () => {
    let http: HttpClient;
    let httpMock: HttpTestingController;
    let notice: MockedObject<LoginSessionNoticeService>;

    beforeEach(() => {
        notice = { show: vi.fn() } as unknown as MockedObject<LoginSessionNoticeService>;
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withXhr(), withInterceptors([loginSessionInterceptor])),
                provideHttpClientTesting(),
                { provide: LoginSessionNoticeService, useValue: notice },
            ],
        });
        http = TestBed.inject(HttpClient);
        httpMock = TestBed.inject(HttpTestingController);
    });

    afterEach(() => httpMock.verify());

    function fail(body: object, status: number): HttpErrorResponse | undefined {
        let error: HttpErrorResponse | undefined;
        http.get('/api/exam/tests').subscribe({ error: (e: HttpErrorResponse) => (error = e) });
        httpMock.expectOne('/api/exam/tests').flush(body, { status, statusText: 'x' });
        return error;
    }

    it('401SessionReplaced_ShowsNotice_AndStillPropagates', () => {
        const error = fail({ code: 'sessionReplaced' }, 401);
        expect(notice.show).toHaveBeenCalledWith({ code: 'sessionReplaced' });
        expect(error?.status).toBe(401);
        expect(isLoginSessionError(error)).toBe(true);
    });

    it('409LoginBlocked_ShowsNoticeWithTheTest', () => {
        fail({ code: 'loginBlockedByActiveTest', testName: 'Kesirler', deviceLabel: 'iPad · Safari' }, 409);
        expect(notice.show).toHaveBeenCalledWith(expect.objectContaining({ code: 'loginBlockedByActiveTest', testName: 'Kesirler' }));
    });

    it('OtherErrors_AreLeftAlone', () => {
        const plain401 = fail({}, 401);
        fail({ code: 'loginBlockedByActiveTest' }, 401);
        fail({ code: 'other' }, 409);
        expect(notice.show).not.toHaveBeenCalled();
        expect(isLoginSessionError(plain401)).toBe(false);
    });
});
