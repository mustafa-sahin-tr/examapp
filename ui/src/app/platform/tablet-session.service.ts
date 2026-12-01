import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';

/** Native storage key of the tablet app's refresh (offline) token (issue #1380). */
const REFRESH_TOKEN_KEY = 'hedefokul.refresh_token';

/** `/api/auth/app/refresh-token` response. */
export interface AppRefreshResponse {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpiresIn: number;
}

/**
 * Tablet app session (issue #1380). The web keeps its refresh token in a SameSite=Strict cookie, which the app's
 * cross-origin WebView never sends; the app instead keeps it in native storage (Capacitor Preferences: iOS
 * UserDefaults / Android SharedPreferences in the app sandbox, Android backup disabled) and sends it in the body
 * of the `/api/auth/app/*` endpoints. The native storage outlives WebView `localStorage` purges, so the session
 * survives app restarts. Plugins are loaded lazily so the web / SSR bundle never touches Capacitor.
 */
@Injectable({ providedIn: 'root' })
export class TabletSessionService {
  private readonly http = inject(HttpClient);

  async getRefreshToken(): Promise<string | null> {
    const { Preferences } = await import('@capacitor/preferences');
    const { value } = await Preferences.get({ key: REFRESH_TOKEN_KEY });
    return value || null;
  }

  async setRefreshToken(refreshToken: string): Promise<void> {
    const { Preferences } = await import('@capacitor/preferences');
    await Preferences.set({ key: REFRESH_TOKEN_KEY, value: refreshToken });
  }

  async clearRefreshToken(): Promise<void> {
    const { Preferences } = await import('@capacitor/preferences');
    await Preferences.remove({ key: REFRESH_TOKEN_KEY });
  }

  /**
   * New access token for the stored refresh token; the rotated refresh token is stored. Throws when there is no
   * stored token or the server rejects it (the stored token is then removed: it is expired or revoked).
   */
  async refresh(): Promise<string> {
    const refreshToken = await this.getRefreshToken();
    if (!refreshToken) {
      throw new Error('No stored refresh token');
    }
    let res: AppRefreshResponse;
    try {
      res = await firstValueFrom(
        this.http.post<AppRefreshResponse>('/api/auth/app/refresh-token', { refreshToken }).pipe(timeout(10_000)),
      );
    } catch (error) {
      // 400/401 = rejected token; network errors keep it so a later attempt (back online) can still succeed.
      const status = (error as { status?: number })?.status;
      if (status === 400 || status === 401) {
        await this.clearRefreshToken();
      }
      throw error;
    }
    if (!res?.accessToken) {
      throw new Error('Refresh response has no accessToken');
    }
    if (res.refreshToken && res.refreshToken !== refreshToken) {
      await this.setRefreshToken(res.refreshToken);
    }
    return res.accessToken;
  }

  /** Revokes the stored token at Keycloak (best effort) and removes it locally. */
  async logout(): Promise<void> {
    const refreshToken = await this.getRefreshToken();
    await this.clearRefreshToken();
    if (!refreshToken) {
      return;
    }
    try {
      await firstValueFrom(this.http.post('/api/auth/app/logout', { refreshToken }).pipe(timeout(5_000)));
    } catch {
      // Local session is already gone; the offline token expires on its own idle timeout.
    }
  }
}
