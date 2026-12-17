import {
  ApplicationConfig,
  LOCALE_ID,
  importProvidersFrom,
  inject,
  isDevMode,
  provideAppInitializer,
  provideZoneChangeDetection,
} from '@angular/core';
import { provideRouter, withRouterConfig } from '@angular/router';

import { routes } from './app.routes';
import { apiOriginInterceptor } from './platform/api-origin.interceptor';
import { isTabletApp } from './platform/platform-urls';
import { tabletRoutes } from './platform/tablet-routes';
import { TabletLoginFlowService } from './platform/tablet-login-flow.service';
import { TabletStatusBarService } from './platform/tablet-status-bar.service';
import { StudyReminderService } from './platform/study-reminder.service';
import { WidgetRefreshService } from './platform/widget-refresh.service';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';

import { provideStore } from '@ngrx/store';
import { reducers } from './state/app.state';
import { ReactiveFormsModule } from '@angular/forms';
import { provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { loginSessionInterceptor } from './shared/interceptors/login-session.interceptor';
import { LoginSessionHeartbeatService } from './services/login-session-heartbeat.service';
import { serverReachabilityInterceptor } from './platform/server-reachability.interceptor';
import { authInterceptor } from './shared/interceptors/auth.interceptor';
import { authErrorInterceptor } from './shared/interceptors/auth-error.interceptor';
import { teacherNotApprovedInterceptor } from './shared/interceptors/teacher-not-approved.interceptor';
import { parentRequirementInterceptor } from './shared/interceptors/parent-requirement.interceptor';
import { cacheInterceptor } from './shared/interceptors/cache.interceptor';
import { localeInterceptor } from './shared/interceptors/locale.interceptor';
import { entitlementLimitInterceptor } from './shared/interceptors/entitlement-limit.interceptor';
import { CoreModule } from './core/core.module';
import { provideClientHydration, withNoIncrementalHydration } from '@angular/platform-browser';
import { MAT_DATE_LOCALE, MatDateFormats } from '@angular/material/core';
import { provideDateFnsAdapter } from '@angular/material-date-fns-adapter';
import { registerLocaleData } from '@angular/common';
import { TranslocoService, provideTransloco } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { SUPPORTED_LOCALES, SUPPORTED_LOCALE_CODES } from './models/locale';
import { LocaleService, readStoredLocale } from './services/locale.service';
import { TranslocoHttpLoader } from './services/transloco-http.loader';
import { provideQuillConfig } from 'ngx-quill/config';

// Desteklenen tüm diller için Angular locale verisi kaydı — `date`/`number` pipe'ları LOCALE_ID
// hangi dile ayarlanırsa ayarlansın veriyi hazır bulur (NG0701'in kalıcı çözümü).
SUPPORTED_LOCALES.forEach((locale) => registerLocaleData(locale.angularLocaleData, locale.angularLocale));

// Tüm datepicker'lar için GG/AA/YYYY parse + display formatı.
export const TR_DATE_FORMATS: MatDateFormats = {
  parse: {
    dateInput: 'dd/MM/yyyy',
  },
  display: {
    dateInput: 'dd/MM/yyyy',
    monthYearLabel: 'MMMM yyyy',
    dateA11yLabel: 'dd MMMM yyyy',
    monthYearA11yLabel: 'MMMM yyyy',
  },
};

export const appConfig: ApplicationConfig = {
  providers: [
    // Security review L1 (#552): <quill-view-html> varsayılanda bypassSecurityTrustHtml kullanıyor; quill 2.0.3 HTML
    // export'unda yaması olmayan XSS var (GHSA-v3m3-f69x-jf25). Editör ve görünüm Angular sanitizer'ından geçsin.
    provideQuillConfig({ sanitize: true }),
    provideHttpClient(
      // Angular 22'nin varsayılan backend'i fetch; http-xhr-backend migration'ı mevcut XHR davranışını korur (#545).
      withXhr(),
      withInterceptors([
        cacheInterceptor,
        localeInterceptor,
        authInterceptor,
        authErrorInterceptor,
        // Issue #1372: one login per student — 401 sessionReplaced / 409 loginBlockedByActiveTest → notice + sign out here.
        loginSessionInterceptor,
        // Issue #287: 403 TeacherNotApproved → başvuru durumu sayfası + profil yenileme.
        teacherNotApprovedInterceptor,
        // Issue #440/#441: 403 ParentRequired → "veli bilgisi ekle" ekranı; ParentActivationRequired → kısıtlı mod bilgisi.
        parentRequirementInterceptor,
        // Issue #1029: 429 entitlement.limitReached → ortak yükseltme penceresi.
        entitlementLimitInterceptor,
        // Issue #1404: tablet app — failed / answered gateway calls update the connection state (before apiOrigin: relative paths).
        serverReachabilityInterceptor,
        // Issue #1379: tablet uygulamasında gateway yollarını API origin'ine çevirir; SON sırada kalmalı (diğerleri göreli yola bakar).
        apiOriginInterceptor,
      ])
    ),
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(isTabletApp() ? tabletRoutes(routes) : routes, withRouterConfig({ onSameUrlNavigation: 'reload' })),
    provideAnimationsAsync(),
    provideStore(reducers),
    importProvidersFrom(ReactiveFormsModule, CoreModule),
    provideClientHydration(withNoIncrementalHydration()),
    provideTransloco({
      config: {
        availableLangs: [...SUPPORTED_LOCALE_CODES],
        // Başlangıç dili: kullanıcının localStorage tercihi (yoksa DEFAULT_LOCALE).
        // LocaleService enjekte edilmez — TRANSLOCO_CONFIG ↔ LocaleService döngüsü oluşmasın.
        defaultLang: readStoredLocale(),
        fallbackLang: SUPPORTED_LOCALE_CODES[0],
        reRenderOnLangChange: true,
        prodMode: !isDevMode(),
        // Scope öneki klasör adıyla birebir aynı kalsın (issue #183). Varsayılan davranışta Transloco
        // scope adını camelCase'e çevirir (`test-solve` → `testSolve`); önek uyuşmazlığı hata
        // fırlatmadığı için ekranda ham anahtar görünür — sessiz hata.
        scopes: { keepCasing: true },
      },
      loader: TranslocoHttpLoader,
    }),
    // Aktif dilin sözlüğü bootstrap tamamlanmadan yüklenir: komponentler `translate()` çağırdığında
    // sözlük hazır olur, ilk render'da anahtar metni görünmez. Yükleme başarısız olursa uygulama
    // yine de açılır (eksik anahtarlar Transloco'nun missing handler'ına düşer).
    provideAppInitializer(() => {
      const transloco = inject(TranslocoService);
      return firstValueFrom(transloco.load(transloco.getActiveLang())).catch((error: unknown) => {
        console.warn('i18n sözlüğü yüklenemedi', error);
        return undefined;
      });
    }),
    // Tablet app (#1380): deep-link login callback listener + session restore from the stored refresh token,
    // before the first route guard runs. No-op on the web.
    provideAppInitializer(() => (isTabletApp() ? inject(TabletLoginFlowService).init() : undefined)),
    // Tablet app (#1381): status bar below the WebView on iOS, colored after the app's color scheme.
    provideAppInitializer(() => (isTabletApp() ? inject(TabletStatusBarService).init() : undefined)),
    // Issue #1462: widgets refresh when the app opens / returns to the foreground; a tapped study reminder opens Today.
    provideAppInitializer(() => (isTabletApp() ? inject(WidgetRefreshService).init() : undefined)),
    provideAppInitializer(() => (isTabletApp() ? inject(StudyReminderService).init() : undefined)),
    // Issue #1372: solve pages report the open test so another device cannot sign in meanwhile.
    provideAppInitializer(() => inject(LoginSessionHeartbeatService).init()),
    provideDateFnsAdapter(TR_DATE_FORMATS),
    // LOCALE_ID ve MAT_DATE_LOCALE tek kaynaktan (LocaleService → SUPPORTED_LOCALES) türer.
    { provide: LOCALE_ID, useFactory: () => inject(LocaleService).localeDefinition().angularLocale },
    { provide: MAT_DATE_LOCALE, useFactory: () => inject(LocaleService).localeDefinition().dateFnsLocale },
  ],
};
