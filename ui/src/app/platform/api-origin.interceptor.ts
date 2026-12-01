import { HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { map } from 'rxjs';
import { APP_TARGET } from './app-target';
import { AppTarget } from './app-target.model';
import { gatewayUrl } from './platform-urls';

/** Storage image URLs in API JSON (`[StorageUrl]` fields, signed `/img/...`, issue #365). */
const STORAGE_IMAGE_PREFIX = '/img/';

/**
 * Deep-copies a JSON body, turning root-relative `/img/...` strings into absolute URLs on `apiOrigin`.
 * Returns the same reference when nothing changed so unrelated responses are not copied.
 */
export function absolutizeStorageUrls<T>(body: T, apiOrigin: string): T {
  if (typeof body === 'string') {
    return (body.startsWith(STORAGE_IMAGE_PREFIX) ? apiOrigin + body : body) as T;
  }
  if (Array.isArray(body)) {
    let changed = false;
    const next = body.map((item) => {
      const value = absolutizeStorageUrls(item, apiOrigin);
      changed ||= value !== item;
      return value;
    });
    return (changed ? next : body) as T;
  }
  if (body !== null && typeof body === 'object' && Object.getPrototypeOf(body) === Object.prototype) {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(body as Record<string, unknown>)) {
      const value = absolutizeStorageUrls(item, apiOrigin);
      changed ||= value !== item;
      next[key] = value;
    }
    return (changed ? next : body) as T;
  }
  return body;
}

/**
 * Tablet app (issue #1379): the WebView origin is not the gateway, so root-relative gateway requests go to
 * the API origin and storage image URLs in JSON responses become absolute (templates bind them to `<img>`).
 *
 * Must be the LAST interceptor: the others decide on relative paths (Bearer only for same-origin `/api`,
 * no Bearer on `/img`), and an absolute URL would look cross-origin to them. No-op in the web build.
 */
export function createApiOriginInterceptor(target: AppTarget): HttpInterceptorFn {
  const apiOrigin = target.apiOrigin;
  return (req, next) => {
    if (!apiOrigin) {
      return next(req);
    }
    const url = gatewayUrl(req.url, target);
    const outgoing = url === req.url ? req : req.clone({ url });
    return next(outgoing).pipe(
      map((event) =>
        event instanceof HttpResponse && event.body !== null && typeof event.body === 'object'
          ? event.clone({ body: absolutizeStorageUrls(event.body, apiOrigin) })
          : event
      )
    );
  };
}

export const apiOriginInterceptor: HttpInterceptorFn = createApiOriginInterceptor(APP_TARGET);
