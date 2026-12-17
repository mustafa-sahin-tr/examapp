import { computed, inject, Injectable, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { BehaviorSubject, catchError, finalize, from, map, Observable, of, shareReplay, tap, throwError, timeout } from 'rxjs';
import { CheckStudentResponse } from '../models/check-student-response';
import { Router } from '@angular/router';
import { CheckkTeacherResponse } from '../models/check-teacher-response';
import { jwtDecode } from 'jwt-decode';
import { Student } from '../models/student';
import { Teacher } from '../models/teacher';
import { LocaleService } from './locale.service';
import { TEACHER_APPROVAL_PENDING_URL, teacherAccountApprovalOf } from '../models/teacher-approval.model';
import { isTabletApp, loginUrl } from '../platform/platform-urls';
import { TabletSessionService } from '../platform/tablet-session.service';
import { WidgetSnapshotService } from '../platform/widget-snapshot.service';
import { StudyReminderService } from '../platform/study-reminder.service';
import { ParentStatusStore } from './parent-status.store';

export interface UserProfile {
  email: string;
  avatar: string;
  fullName: string;
  id: number;
  keycloakId: string;
  profileId: number;
  role: string;
  /** Kullanıcının kayıtlı dil tercihi (issue #181): "tr" | "en". Eski token yanıtlarında olmayabilir. */
  preferredLocale?: string;
  /**
   * Sunucu tarafında doğrulanmış okul kimliği (issue #189, `UserProfileDto.SchoolId`).
   * null/undefined = okulsuz/bağımsız kullanıcı veya admin.
   * DİKKAT: login/exchange yanıtı (auth-api) bu alanı taşımaz; yalnızca exam-api
   * `POST /api/exam/auth/refresh` doldurur (`enhanced-layout` asenkron tetikler). Bu gelene kadar
   * `teacher?.schoolId` yedeği kullanılır — bkz. `AuthService.getSchoolId()`.
   */
  schoolId?: number | null;
  student?: Student; // Opsiyonel olarak öğrenci bilgisi
  teacher?: Teacher; // Opsiyonel olarak öğretmen bilgisi
}

export interface TokenResponse {
  token: string;
  profile: UserProfile;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  // LocaleService AuthService'e bağımlı değildir → döngü yok.
  private readonly localeService = inject(LocaleService);
  /** Issue #440/#441: refresh yanıtındaki `student.parentStatus` buraya yazılır (bağımlılıksız store; döngü yok). */
  private readonly parentStatusStore = inject(ParentStatusStore);
  /** Tablet app (#1380): refresh token in native storage instead of the cookie. Unused on the web. */
  private readonly tabletSession = inject(TabletSessionService);
  private readonly widgetSnapshot = inject(WidgetSnapshotService);
  private readonly studyReminder = inject(StudyReminderService);
  private tokenKey = 'auth_token';
  private roleKey = 'user_role';
  private avatarKey = 'user_avatar';
  private baseUrl = '/api/exam/auth'; // Backend API URL

  isAuthenticatedSubject = new BehaviorSubject<boolean>(this.hasToken());
  isAuthenticated$ = this.isAuthenticatedSubject.asObservable(); // 🟢 Diğer bileşenler bunu subscribe edebilir

  /**
   * Önbellekteki kullanıcı profili — reaktif kaynak (issue #191). `localStorage['user']`'a yazan her yer
   * `setUser()` üzerinden geçer; böylece profil sonradan (örn. refresh ile `schoolId`) güncellenince
   * bileşenler `computed` ile yeniden hesaplanır. Doğrudan `localStorage.setItem('user', …)` yazma.
   */
  readonly user = signal<UserProfile | null>(this.getUser());

  /**
   * Issue #287: sunucu 403 `TeacherNotApproved` döndü — profil yenilenene kadar öğretmen onaysız sayılır
   * (önbellekteki profil eski/eksik olsa da menü hemen kapanır). `refreshProfile()` sonucu sıfırlar.
   */
  private readonly teacherNotApprovedByServer = signal(false);

  /**
   * Issue #287: Teacher realm rolü var ve öğretmen hesabı onaysız (profil `teacherAccountApproved=false` diyor ya da
   * sunucu 403 `TeacherNotApproved` döndü). Bilinmeyen durum (alan yok) onaysız SAYILMAZ — asıl kapı backend'de.
   * Öğrenci ve Admin/SuperAdmin (backend'de muaf) için her zaman false. Rol token'dan okunur; token değişimi her zaman `setUser` ile birlikte olur.
   */
  readonly isUnapprovedTeacher = computed(() => {
    const profile = this.user();
    const flaggedByServer = this.teacherNotApprovedByServer();
    if (!this.hasRealmRole('Teacher') || this.isTeacherApprovalExempt()) {
      return false;
    }
    return flaggedByServer || teacherAccountApprovalOf(profile) === false;
  });

  /** Issue #287: Admin/SuperAdmin öğretmen onay kapısından muaftır (backend `ApprovedTeacherRequirement.AdminRoles`). */
  isTeacherApprovalExempt(): boolean {
    return this.hasRealmRole('Admin') || this.hasRealmRole('SuperAdmin');
  }

  /** Issue #1277: profil okul yöneticisi diyor (onaylı öğretmen). İpucu — asıl kapı backend. */
  readonly isSchoolAdmin = computed(
    () => this.hasRealmRole('Teacher') && !this.isUnapprovedTeacher() && this.user()?.teacher?.isSchoolAdmin === true,
  );

  /** Issue #287: öğretmen özellikleri açık mı (Teacher değilse true). Bkz. `isUnapprovedTeacher`. */
  readonly teacherAccountApproved = computed(() => !this.isUnapprovedTeacher());

  /** Profili hem localStorage'a hem `user` signal'ına yazar; null → önbellek temizlenir. */
  setUser(profile: UserProfile | null): void {
    try {
      if (profile) {
        localStorage.setItem('user', JSON.stringify(profile));
      } else {
        localStorage.removeItem('user');
      }
    } catch (error) {
      console.warn('Kullanıcı profili localStorage a yazılamadı', error);
    }
    this.user.set(profile);
  }

  register(userData: any): Observable<any> {
    return this.http.post(`${this.baseUrl}/register`, userData);
  }

  checkStudentProfile(): Observable<CheckStudentResponse> {
    return this.http.get<CheckStudentResponse>('/api/exam/student/check-student');
  }

  checkTeacherProfile(): Observable<CheckkTeacherResponse> {
    return this.http.get<CheckkTeacherResponse>('/api/exam/teacher/check-teacher');
  }

  login(credentials: any): Observable<TokenResponse> {
    return this.http.post<TokenResponse>('/api/auth/login', credentials).pipe(
      tap((res) => {
        localStorage.setItem(this.tokenKey, res.token);
        localStorage.setItem(this.roleKey, res.profile.role);
        localStorage.setItem(this.avatarKey, res.profile.avatar);
        this.setUser(res.profile);
        this.isAuthenticatedSubject.next(true);
        // Profildeki dil tercihi aktif dilden farklıysa uygulanır (issue #181).
        // Aynıysa no-op olduğu için reload döngüsü oluşmaz.
        this.localeService.syncFromProfile(res.profile.preferredLocale);
      })
    );
  }

  goLogin(): void {
    // Web'de auth-ui girişi, tablet uygulamasında uygulama içi giriş sayfası (#1379).
    window.location.href = loginUrl();
  }

  registerStudent(studentData: any): Observable<any> {
    return this.http.post('/api/exam/students/register-student', studentData);
  }

  getUserIdFromLocalStorage(): number | null {
    if (typeof window === 'undefined') {
      return null;
    }

    try {
      const stored = window.localStorage.getItem('user');
      if (!stored) {
        return null;
      }

      const parsed = JSON.parse(stored);
      const userId = Number(parsed?.id);
      const finalId = Number.isFinite(userId) && userId > 0 ? userId : null;
      return finalId;
    } catch (error) {
      console.warn('LocalStorage user bilgisi okunamadı', error);
      return null;
    }
  }

  /** Oturum anahtarlarını siler ve authenticated akışını kapatır; yönlendirme yapmaz. */
  private clearSession(): void {
    localStorage.removeItem(this.tokenKey);
    localStorage.removeItem(this.roleKey);
    localStorage.removeItem(this.avatarKey);
    localStorage.removeItem('student');
    this.setUser(null);
    this.parentStatusStore.reset();
    this.isAuthenticatedSubject.next(false);
  }

  clearLocalStorage(): void {
    this.clearSession();
    this.goLogin();
  }

  /**
   * Tablet app (#1380): writes the session of an app login (or a restored one). Only students use the app, so the
   * stored app role is always Student; the caller has checked the roles.
   */
  applyAppSession(token: string): void {
    this.clearCachedUser();
    localStorage.setItem(this.tokenKey, token);
    localStorage.setItem(this.roleKey, 'Student');
    this.isAuthenticatedSubject.next(true);
  }

  logout(): void {
    if (isTabletApp()) {
      // Tablet app (#1380): revoke only this device's offline token. The web logout ends ALL Keycloak sessions of
      // the user (admin logout), which would also sign the student out of the website.
      this.clearSession();
      this.widgetSnapshot.clear(); // #1452: widgets show "open the app" after sign-out
      void this.studyReminder.cancelAll(); // #1462: no study reminders on a signed-out device
      void this.tabletSession.logout().finally(() => this.goLogin());
      return;
    }
    // Token temizlikten ÖNCE alınır: istek interceptor'dan muaf olduğu için Authorization
    // başlığını elle taşımak zorundayız, aksi halde backend 401 döner ve Keycloak oturumu kapanmaz.
    const token = this.getToken();
    // Yerel oturum ÖNCE senkron temizlenir; sunucu logout'u best-effort denenir.
    // İstek başarısız olsa da yeniden girişte eski kullanıcı bilgisi kalmaz.
    this.clearSession();
    this.http
      .post(
        '/api/exam/auth/logout',
        {},
        {
          withCredentials: true,
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        }
      )
      .pipe(
        timeout(2000),
        catchError(() => of(null))
      )
      .subscribe(() => this.goLogin());
  }

  /**
   * Issue #1372: signs out THIS device only (its Keycloak session), then goes to the login page. Used when the student's
   * login was replaced by a newer one or refused while a test goes on elsewhere: `logout()` on the web ends every
   * Keycloak session of the user, which would also end the other device's login.
   */
  logoutThisDevice(): void {
    if (isTabletApp()) {
      this.clearSession();
      void this.tabletSession.logout().finally(() => this.goLogin());
      return;
    }
    const token = this.getToken();
    this.clearSession();
    this.http
      .post(
        '/api/auth/logout-session',
        {},
        { withCredentials: true, headers: token ? { Authorization: `Bearer ${token}` } : {} }
      )
      .pipe(
        timeout(2000),
        catchError(() => of(null))
      )
      .subscribe(() => this.goLogin());
  }

  isAuthenticated(): Observable<boolean> {
    return this.isAuthenticatedSubject.asObservable();
  }

  getToken(): string | null {
    return readStoredValue(this.tokenKey);
  }

  getUserRole(): string | null {
    return readStoredValue(this.roleKey);
  }

  hasRole(role: string): boolean {
    return this.getUserRole() === role;
  }

  /** Realm roles carried in the Keycloak access token (realm_access.roles). */
  getRealmRoles(): string[] {
    const token = this.getToken();
    if (!token) {
      return [];
    }
    try {
      const decoded: any = jwtDecode(token);
      const roles = decoded?.realm_access?.roles;
      return Array.isArray(roles) ? roles : [];
    } catch {
      return [];
    }
  }

  hasRealmRole(role: string): boolean {
    return this.getRealmRoles().includes(role);
  }

  getUserAvatar(): string | null {
    return readStoredValue(this.avatarKey);
  }

  getUser(): any {
    const user = readStoredValue('user');
    return user ? JSON.parse(user) : null;
  }

  /**
   * Önbellekteki profilden kullanıcının okul kimliğini döner (issue #191).
   * Önce `schoolId` (yalnızca exam-api refresh ile gelir), yoksa `teacher.schoolId` (login yanıtında da var).
   * Kayıt yoksa, alan yoksa veya geçersizse null (= okulsuz kullanıcı). Reaktif kullanım için `user` signal'ı.
   */
  getSchoolId(): number | null {
    return AuthService.schoolIdOf(this.getUser());
  }

  /** Profilden okul kimliğini çözer; `user` signal'ı ile `computed` içinde kullanılabilir. */
  static schoolIdOf(profile: UserProfile | null | undefined): number | null {
    const schoolId = Number(profile?.schoolId ?? profile?.teacher?.schoolId);
    return Number.isFinite(schoolId) && schoolId > 0 ? schoolId : null;
  }

  /**
   * Issue #384: profildeki `teacher.isIndependentTutor` (backend'in tutor profili kuralıyla aynı bayrak).
   * Öğretmen kaydı yoksa veya alan henüz gelmediyse (login yanıtı) null = bilinmiyor.
   */
  static isIndependentTutorOf(profile: UserProfile | null | undefined): boolean | null {
    const flag = profile?.teacher?.isIndependentTutor;
    return typeof flag === 'boolean' ? flag : null;
  }

  /**
   * Önbellekteki `user` kaydının, elimizdeki access token ile aynı kullanıcıya ait olup
   * olmadığını söyler. Token'ın `sub` claim'i ile kayıttaki `keycloakId` karşılaştırılır.
   * Token yoksa, kayıt yoksa, JSON bozuksa veya kimlikler farklıysa `false` döner.
   */
  isCachedUserCurrent(): boolean {
    const token = this.getToken();
    if (!token) {
      return false;
    }

    const stored = localStorage.getItem('user');
    if (!stored) {
      return false;
    }

    try {
      const decoded: { sub?: string } = jwtDecode(token);
      const sub = decoded?.sub;
      const cachedKeycloakId = JSON.parse(stored)?.keycloakId;
      return !!sub && !!cachedKeycloakId && sub === cachedKeycloakId;
    } catch {
      return false;
    }
  }

  /** Sadece kullanıcıya ait önbellek anahtarlarını siler; token'a dokunmaz, yönlendirme yapmaz. */
  clearCachedUser(): void {
    localStorage.removeItem(this.avatarKey);
    localStorage.removeItem('student');
    this.setUser(null);
  }

  hasToken(): boolean {
    return !!this.getToken();
  }

  isExpiringSoon(token: string): boolean {
    try {
      const decoded: any = jwtDecode(token);
      const now = Math.floor(Date.now() / 1000);
      // token süresi bitmeden 60 saniye içinde yenileme işlemi yap
      return decoded.exp - now < 100; // 60 saniye içinde bitiyorsa yenile
    } catch {
      return true;
    }
  }

  refresh(): Observable<UserProfile | null> {
    return this.http.post<UserProfile | null>('/api/exam/auth/refresh', {}, { withCredentials: true });
  }

  /** Devam eden profil yenilemesi (issue #287): guard, layout ve durum sayfası aynı isteği paylaşır. */
  private profileRefreshInFlight$: Observable<UserProfile | null> | null = null;

  /**
   * `refresh()` + sonucu `user` signal'ına yazar (null → profil yok, önbellek değişmez). Öğretmen onay durumu
   * (issue #287) yalnız bu yanıtla gelir. Eşzamanlı çağıranlar tek isteği paylaşır.
   */
  refreshProfile(): Observable<UserProfile | null> {
    if (!this.profileRefreshInFlight$) {
      this.profileRefreshInFlight$ = this.refresh().pipe(
        tap((profile) => {
          if (profile) {
            // Issue #440/#441: veli durumu yalnız bu yanıtla (ve `student-parent/status`) gelir; tek kaynak store'dur.
            // localStorage'a yazılmaz (anlık durum; Development'ta aktivasyon bağlantısı da taşır).
            this.parentStatusStore.set(profile.student?.parentStatus);
            this.setUser(withoutParentStatus(profile));
          }
          // Güncel profil artık tek kaynak: 403 kaynaklı geçici işaret kaldırılır.
          this.teacherNotApprovedByServer.set(false);
        }),
        finalize(() => (this.profileRefreshInFlight$ = null)),
        shareReplay({ bufferSize: 1, refCount: false })
      );
    }
    return this.profileRefreshInFlight$;
  }

  /** Yönlendirme + profil yenilemesi sürüyor mu (aynı anda gelen 403'ler tek kez işlenir). */
  private handlingTeacherNotApproved = false;

  /**
   * Issue #287: bir uç 403 `TeacherNotApproved` döndü. Menü hemen kapanır, kullanıcı (zaten orada değilse) bir kez
   * başvuru durumu sayfasına yönlendirilir ve profil yenilenir. Yenileme bitene kadar gelen diğer 403'ler yok sayılır;
   * durum sayfası öğretmen uçlarını çağırmadığı için döngü oluşmaz. Teacher rolü olmayanlar etkilenmez.
   */
  handleTeacherNotApproved(): void {
    if (!this.hasRealmRole('Teacher') || this.isTeacherApprovalExempt()) {
      return;
    }
    this.teacherNotApprovedByServer.set(true);
    if (this.handlingTeacherNotApproved) {
      return;
    }
    this.handlingTeacherNotApproved = true;

    const currentPath = this.router.url.split(/[?#]/)[0];
    if (currentPath !== TEACHER_APPROVAL_PENDING_URL) {
      void this.router.navigateByUrl(TEACHER_APPROVAL_PENDING_URL);
    }
    this.refreshProfile()
      .pipe(finalize(() => (this.handlingTeacherNotApproved = false)))
      .subscribe({ error: () => undefined });
  }

  /** Devam eden token yenilemesi; eşzamanlı çağıranlar aynı isteği paylaşır (issue #241). */
  private refreshInFlight$: Observable<string> | null = null;

  /**
   * Access token'ı yeniler. Aynı anda birden fazla 401/expiring-soon tetiklemesi olursa tek bir
   * `/api/auth/refresh-token` isteği atılır (refresh token rotasyonunda paralel istekler birbirini
   * geçersiz kılabilir). Hata durumunda oturum temizlenip login'e yönlendirilir.
   */
  refreshToken(): Observable<string> {
    if (!this.refreshInFlight$) {
      const request$: Observable<{ accessToken: string }> = isTabletApp()
        ? from(this.tabletSession.refresh()).pipe(map((accessToken) => ({ accessToken })))
        : this.http.post<{ accessToken: string }>('/api/auth/refresh-token', {}, { withCredentials: true });
      this.refreshInFlight$ = request$
        .pipe(
          map((res) => {
            // Boş token da başarısızlıktır: temizlik aşağıdaki catchError'da, paylaşılan akışta bir kez yapılır.
            if (!res?.accessToken) {
              throw new Error('Refresh response has no accessToken');
            }
            return res.accessToken;
          }),
          // Asılı kalan refresh tüm bekleyen istekleri dondurmasın; zaman aşımı da temizlik yoluna düşer.
          timeout(10_000),
          catchError((error) => {
            console.error('Token yenileme hatası:', error);
            // Issue #1378: only a refusal ends the session. No network / timeout / server error keeps it, so the tablet
            // app stays signed in offline (downloads, offline solving) and the next request online refreshes again.
            if (isRefreshRejected(error)) {
              // clearSession isAuthenticatedSubject'i de kapatır; dil tercihi gibi oturum dışı anahtarlar korunur.
              this.clearLocalStorage();
            }
            return throwError(() => new Error('Refresh failed'));
          }),
          finalize(() => (this.refreshInFlight$ = null)),
          shareReplay({ bufferSize: 1, refCount: false })
        );
    }
    return this.refreshInFlight$;
  }
}

/**
 * Issue #1378: whether a failed refresh means the session is over (the server refused it, or there is nothing to
 * refresh with). Network errors (status 0), timeouts and 5xx are temporary: the session stays.
 */
export function isRefreshRejected(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === 'number') return status === 400 || status === 401 || status === 403;
  return !(error instanceof Error && error.name === 'TimeoutError');
}

/** Issue #440/#441: önbelleğe yazılacak profilden anlık veli durumunu çıkarır. */
function withoutParentStatus(profile: UserProfile): UserProfile {
  if (!profile.student || !('parentStatus' in profile.student)) {
    return profile;
  }
  const { parentStatus: _parentStatus, ...student } = profile.student;
  return { ...profile, student };
}

/**
 * SSR/prerender sirasinda `localStorage` yoktur; okuma tarafi bu yuzden guvenli sarmalayiciyi
 * kullanir (issue #182: landing navbar'daki dil secici sunucuda da olusturuluyor).
 */
function readStoredValue(key: string): string | null {
  if (typeof localStorage === 'undefined') {
    return null;
  }

  try {
    return localStorage.getItem(key);
  } catch {
    // Gizli mod / kota: depolama okunamiyorsa oturum yokmus gibi davranilir
    return null;
  }
}
