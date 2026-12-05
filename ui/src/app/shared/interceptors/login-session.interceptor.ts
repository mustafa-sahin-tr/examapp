import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { LoginSessionNoticeService } from '../../services/login-session-notice.service';
import { isCrossOriginUrl } from '../utils/request-url.util';

/** Issue #1372: body of the exam API's one-login answers (`StudentLoginSessionMiddleware`). */
export interface LoginSessionErrorBody {
  code: 'sessionReplaced' | 'loginBlockedByActiveTest';
  testName?: string | null;
  deviceLabel?: string | null;
  lastActivityAt?: string | null;
}

export function loginSessionErrorBody(error: unknown): LoginSessionErrorBody | null {
  if (!(error instanceof HttpErrorResponse)) return null;
  const body = error.error as Partial<LoginSessionErrorBody> | null;
  if (error.status === 401 && body?.code === 'sessionReplaced') return body as LoginSessionErrorBody;
  if (error.status === 409 && body?.code === 'loginBlockedByActiveTest') return body as LoginSessionErrorBody;
  return null;
}

export function isLoginSessionError(error: unknown): boolean {
  return loginSessionErrorBody(error) !== null;
}

/**
 * Issue #1372 — one login per student. 401 `sessionReplaced`: the account was opened on another device. 409
 * `loginBlockedByActiveTest`: a test is going on on another device, so this login is refused. Both show one notice and
 * sign this device out (only this device). The error still reaches the caller.
 */
export const loginSessionInterceptor: HttpInterceptorFn = (req, next) => {
  const notice = inject(LoginSessionNoticeService);
  return next(req).pipe(
    catchError((error: unknown) => {
      const body = loginSessionErrorBody(error);
      if (body && !isCrossOriginUrl(req.url)) {
        notice.show(body);
      }
      return throwError(() => error);
    })
  );
};
