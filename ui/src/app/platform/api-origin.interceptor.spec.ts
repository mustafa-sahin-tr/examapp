import { HttpClient, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { AppTarget } from './app-target.model';
import { absolutizeStorageUrls, createApiOriginInterceptor } from './api-origin.interceptor';

const ORIGIN = 'https://api.example';

function setup(target: AppTarget): { http: HttpClient; httpMock: HttpTestingController } {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withXhr(), withInterceptors([createApiOriginInterceptor(target)])),
      provideHttpClientTesting(),
    ],
  });
  return { http: TestBed.inject(HttpClient), httpMock: TestBed.inject(HttpTestingController) };
}

describe('apiOriginInterceptor (#1379)', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('intercept_WebTarget_LeavesRequestAndBodyUnchanged', () => {
    const { http, httpMock } = setup({ kind: 'web', apiOrigin: '' });
    let body: unknown;
    http.get('/api/exam/x').subscribe((b) => (body = b));

    httpMock.expectOne('/api/exam/x').flush({ imageUrl: '/img/q/a.png' });

    expect(body).toEqual({ imageUrl: '/img/q/a.png' });
  });

  it('intercept_TabletTarget_SendsGatewayPathToApiOrigin', () => {
    const { http, httpMock } = setup({ kind: 'tablet', apiOrigin: ORIGIN });
    http.get('/api/exam/x').subscribe();
    http.get('/i18n/tr.json').subscribe();

    httpMock.expectOne(`${ORIGIN}/api/exam/x`).flush({});
    httpMock.expectOne('/i18n/tr.json').flush({});
  });

  it('intercept_TabletTarget_MakesStorageImageUrlsInBodyAbsolute', () => {
    const { http, httpMock } = setup({ kind: 'tablet', apiOrigin: ORIGIN });
    let body: unknown;
    http.get('/api/exam/x').subscribe((b) => (body = b));

    httpMock.expectOne(`${ORIGIN}/api/exam/x`).flush({
      title: 'Test',
      cover: '/img/covers/c.png?sig=1',
      questions: [{ imageUrl: '/img/q/a.png', text: '/api/not-an-image' }],
    });

    expect(body).toEqual({
      title: 'Test',
      cover: `${ORIGIN}/img/covers/c.png?sig=1`,
      questions: [{ imageUrl: `${ORIGIN}/img/q/a.png`, text: '/api/not-an-image' }],
    });
  });
});

describe('absolutizeStorageUrls', () => {
  it('absolutize_NothingToChange_ReturnsSameReference', () => {
    const body = { a: 1, b: ['x', { c: null }] };
    expect(absolutizeStorageUrls(body, ORIGIN)).toBe(body);
  });

  it('absolutize_DoesNotMutateInput', () => {
    const body = { list: ['/img/a.png'] };
    const result = absolutizeStorageUrls(body, ORIGIN);
    expect(body.list[0]).toBe('/img/a.png');
    expect(result.list[0]).toBe(`${ORIGIN}/img/a.png`);
  });
});
