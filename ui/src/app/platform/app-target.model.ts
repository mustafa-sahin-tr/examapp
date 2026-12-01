/** Build target shape (issue #1379); the value lives in `app-target.ts` / `app-target.tablet.ts`. */
export interface AppTarget {
  readonly kind: 'web' | 'tablet';
  /** Absolute origin of the gateway (no trailing slash); empty for the web build. */
  readonly apiOrigin: string;
}
