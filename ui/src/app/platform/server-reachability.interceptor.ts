import { HttpErrorResponse, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { tap } from 'rxjs';
import { ServerReachabilityService } from './server-reachability.service';
import { isGatewayPath } from './platform-urls';

/**
 * Issue #1404 (tablet app): every gateway call tells `ServerReachabilityService` whether the server answered, so the
 * app notices a server outage without waiting for the next ping. No effect on the web (the service is disabled there).
 */
export const serverReachabilityInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isGatewayPath(req.url)) return next(req);
  const reachability = inject(ServerReachabilityService);
  return next(req).pipe(
    tap({
      next: (event) => {
        if (event instanceof HttpResponse) reachability.reportSuccess();
      },
      error: (error: unknown) => {
        if (error instanceof HttpErrorResponse) {
          if (error.status === 0 || error.status >= 500) reachability.reportFailure(error.status);
          else reachability.reportSuccess();
        }
      },
    })
  );
};
