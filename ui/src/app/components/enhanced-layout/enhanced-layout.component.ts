import { Component, signal, OnInit, OnDestroy, computed, inject, DOCUMENT, ChangeDetectionStrategy, DestroyRef, Injector, effect } from '@angular/core';
import { isLoginSessionError } from '../../shared/interceptors/login-session.interceptor';
import { ServerReachabilityService } from '../../platform/server-reachability.service';
import { ConnectionBarComponent } from '../../shared/components/connection-bar/connection-bar.component';
import { CommonModule } from '@angular/common';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatMenuModule } from '@angular/material/menu';
import { NotificationBellPanelComponent } from '../../shared/components/notification-bell-panel/notification-bell-panel.component';
import { MatBadgeModule } from '@angular/material/badge';
import { MatDividerModule } from '@angular/material/divider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink, RouterLinkActive, RouterOutlet, Router, NavigationEnd } from '@angular/router';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { BreakpointObserver } from '@angular/cdk/layout';
import { AuthService } from '../../services/auth.service';
import { usesTabletLayout } from '../../platform/tablet-ui';
import { isTabletApp } from '../../platform/platform-urls';
import { isTabletRoute } from '../../platform/tablet-routes';
import { MatSnackBar } from '@angular/material/snack-bar';
import { OfflineDownloadsService } from '../../services/offline-downloads.service';
import { AccountHubService } from '../../services/account-hub.service';
import { AdminPendingService } from '../../services/admin-pending.service';
import { SchoolAdminService } from '../../services/school-admin.service';
import { UserThemeService } from '../../services/user-theme.service';
import { ThemeConfigService } from '../../services/theme-config.service';
import { EMPTY, Subject, forkJoin, fromEvent, interval, merge, of } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, filter, map, startWith, switchMap, takeUntil, throttleTime } from 'rxjs/operators';
import { SidenavService } from '../../services/sidenav.service';
import { AppVersionService } from '../../platform/app-version.service';
import { TEACHER_APPROVAL_PENDING_URL, teacherAccountApprovalOf } from '../../models/teacher-approval.model';
import { SignalRService } from '../../services/signalr.service';
import { BookingService } from '../../services/booking.service';
import { OpenTextReviewService } from '../../services/open-text-review.service';
import { WorksheetAccessRequestService } from '../../services/worksheet-access-request.service';
import { StudentSchoolRequestService } from '../../services/student-school-request.service';
import { NotificationService } from '../../services/notification.service';
import { ParentStatusStore } from '../../services/parent-status.store';
import { GradesService } from '../../services/grades.service';
import { UserMenuPreferencesComponent } from '../../shared/components/user-menu-preferences/user-menu-preferences.component';
import { DirectMessageService } from '../../services/direct-message.service';
import { TranslocoDirective, TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { ColorSchemeToggleComponent } from '../../shared/components/color-scheme-toggle/color-scheme-toggle.component';
import { LanguageSwitcherComponent } from '../../shared/components/language-switcher/language-switcher.component';
import { ParentFinalWarningComponent } from '../../shared/components/parent-final-warning/parent-final-warning.component';
import { resolveActiveMenuItemId } from './active-menu-item';
import { SETTINGS_URL, settingsUrlFor } from '../../shared/guards/settings.guard';
import { TargetGoalService } from '../../services/target-goal.service';
import { PracticeService } from '../../services/practice.service';
import { FlashcardService } from '../../services/flashcard.service';

const TARGET_PROGRAMS_MENU_ID = 'target-programs';
const MY_TARGET_MENU_ID = 'my-target';

/** Bottom-bar items that are not top tabs (they show on the Account page instead). */
const TOP_TAB_EXCLUDED = new Set(['my-calendar']);

/** Tablet app (students): screens that only the app has, listed first on the Account page. */
const TABLET_ACCOUNT_ROWS: MenuItem[] = [
  { id: 'downloads', labelKey: 'menu.downloads', icon: 'download_for_offline', route: '/downloads', type: 'menu', roles: ['Student'] },
  { id: 'ask-teacher', labelKey: 'menu.askTeacher', icon: 'add_a_photo', route: '/ask-teacher', type: 'menu', roles: ['Student'] },
];

interface MenuItem {
  id: string;
  /** Kök sözlükteki `layout.menu.*` anahtarı (issue #183). Ayırıcılarda boş. */
  labelKey: string;
  icon: string;
  route: string;
  /** `header`: grup başlığı (issue #726); daraltılmış kenar çubuğunda ayırıcı çizilir. */
  type: 'menu' | 'divider' | 'header';
  /** Realm roles allowed to see this item. Omitted = visible to every role. */
  roles?: string[];
  /** Issue #287: yalnız hesabı onaylanmamış öğretmene görünür (başvuru durumu girişi). */
  onlyUnapprovedTeacher?: boolean;
  /**
   * Issue #287: Teacher'a özel olduğu hâlde onay bekleyen öğretmene de açık (backend izin verir) — ör. özel ders
   * profili, bağımsız öğretmen başvurusunun formudur. Başvuru türü profilde olmadığından tüm onaysızlara gösterilir.
   */
  allowUnapprovedTeacher?: boolean;
  /**
   * Issue #384: yalnız bağımsız öğretmene görünür — profilde `teacher.isIndependentTutor === false` (backend kuralı)
   * BİLİNEN öğretmende gizlenir. Bayrak henüz yoksa gösterilir; asıl kapı backend ve `independentTeacherGuard`.
   */
  onlyIndependentTeacher?: boolean;
  /** Issue #1277: yalnız okul yöneticisine (profil `teacher.isSchoolAdmin`) görünür; asıl kapı backend. */
  onlySchoolAdmin?: boolean;
  /**
   * Issue #1279: yalnız okula bağlı olduğu BİLİNEN öğretmene (profilde `isIndependentTutor === false`), okul yöneticisi
   * hariç (o Okulum sekmesinden yönetir). Asıl kapı backend.
   */
  onlySchoolTeacherNotAdmin?: boolean;
  /** Issue #1281: yalnız okula bağlı olduğu BİLİNEN öğretmene (okul yöneticisi dahil). Asıl kapı backend. */
  onlySchoolTeacher?: boolean;
  /** Issue #1450: telefonun alt çubuğunda gösterilmez (yer yok); menüde ve tablet / web sekmelerinde durur. */
  wideOnly?: boolean;
}

import { AssistantLauncherComponent } from '../../shared/components/assistant-panel/assistant-launcher.component';
import { AssistantPanelService } from '../../services/assistant-panel.service';

@Component({
  selector: 'app-enhanced-layout',
  standalone: true,
  imports: [
    CommonModule,
    ConnectionBarComponent,
    MatSidenavModule,
    MatToolbarModule,
    MatIconModule,
    MatButtonModule,
    MatInputModule,
    MatFormFieldModule,
    MatMenuModule,
    NotificationBellPanelComponent,
    MatBadgeModule,
    MatDividerModule,
    MatTooltipModule,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    ReactiveFormsModule,
    ColorSchemeToggleComponent,
    LanguageSwitcherComponent,
    UserMenuPreferencesComponent,
    ParentFinalWarningComponent,
    TranslocoDirective,
    TranslocoPipe,
    AssistantLauncherComponent,
  ],
  templateUrl: './enhanced-layout.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./enhanced-layout.component.scss'],
})
export class EnhancedLayoutComponent implements OnInit, OnDestroy {
  // Cleanup subject for subscriptions
  private destroy$ = new Subject<void>();
  private static readonly MOBILE_LAYOUT_QUERY =
    '(max-width: 768px), ((max-height: 500px) and (orientation: landscape))';
  /** Desktop layout but too narrow for the expanded sidenav (tablet portrait); see the observer in the constructor. */
  private static readonly NARROW_DESKTOP_QUERY = '(min-width: 769px) and (max-width: 1023.98px)';
  /** `.enhanced-sidenav { width }` ile aynı tutulmalı (enhanced-layout.component.scss). */
  private static readonly SIDENAV_WIDTH_EXPANDED = 280;
  /** `.enhanced-sidenav.collapsed { width }` ile aynı tutulmalı (enhanced-layout.component.scss). */
  private static readonly SIDENAV_WIDTH_COLLAPSED = 72;

  // Signals for state management
  private readonly router = inject(Router);
  private readonly sidenavService = inject(SidenavService);
  private readonly breakpointObserver = inject(BreakpointObserver);
  readonly appVersion = inject(AppVersionService).label;
  /** Aktif URL (redirect sonrası). NavigationEnd ile güncellenir; ilk değer mevcut URL. */
  private readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects)
    ),
    { initialValue: this.router.url }
  );
  /**
   * Sınav çözme ekranı (/testsolve/...) aktif mi. Bu ekranın kendi alt dock'u var;
   * genel mobil alt nav aynı alanı paylaşıp dock'u kapatıyordu (issue #72), bu yüzden gizlenir.
   * Issue #573: etkinlik oynatıcısı (/activity/...) da kendi sabit kontrol çubuğunu taşır; aynı kural.
   */
  readonly isExamRoute = computed(() => {
    const url = this.currentUrl();
    return url.startsWith('/testsolve') || url.startsWith('/activity/');
  });
  /**
   * Soru tuvali (/questioncanvas, /questioncanvas/:id) aktif mi. Tuvalin kendi üst çubuğu var;
   * masaüstünde genel toolbar (Yeni/Popüler/Ara...) bu ekranda gereksiz yer kaplar, gizlenir.
   * Önizleme (/questioncanvas/preview...) normal sayfa gibi kalır.
   */
  readonly isQuestionCanvasRoute = computed(() => {
    const path = this.currentUrl().split(/[?#]/)[0];
    return path === '/questioncanvas' ||
      (path.startsWith('/questioncanvas/') && !path.startsWith('/questioncanvas/preview'));
  });
  isMobile = signal(false);
  isMobileSidenavOpen = signal(false);
  /**
   * Issue #1381: the tablet app (tablet widths, ≥ 769px) uses a centered tab bar in the top bar instead of the
   * sidenav — like native iPad apps — so the page gets the full width in both orientations. Phones keep the bottom
   * bar. `localStorage['hedefokul.topTabs'] = '1'` previews it in a web browser.
   * Students and parents get the same tab bar on the web too, so the app and the site look alike; teachers and admins
   * keep the sidenav (their menu is long).
   */
  private readonly topTabsEnabled = usesTabletLayout() || usesTopTabsOnWeb(inject(AuthService));
  readonly topTabs = computed(() => this.topTabsEnabled && !this.isMobile());
  /**
   * Tabs = the bottom bar's primary items; the rest of the menu goes under "More" (the Account page). The tab bar keeps at most the
   * main screens: the calendar, Downloads and Ask a teacher live on the Account page (owner feedback, 2026-12-14: too many tabs).
   */
  readonly topTabItems = computed(() => this.visibleBottomNavItems().filter((item) => !TOP_TAB_EXCLUDED.has(item.id)));
  readonly moreMenuItems = computed(() => {
    const tabRoutes = new Set(this.topTabItems().map((item) => item.route));
    // In the tablet app only screens its router has (#1379): tutoring, messages etc. would fall to the dashboard.
    const tablet = isTabletApp();
    const rest = this.visibleMenuItems().filter(
      (item) => item.type === 'menu' && !!item.route && !tabRoutes.has(item.route) && (!tablet || isTabletRoute(item.route)),
    );
    // Tablet app students: Downloads (#1378) and Ask a teacher (#1111) were tabs; now the first rows of the Account page.
    return this.showDownloadsTab ? [...TABLET_ACCOUNT_ROWS, ...rest.filter((item) => item.route !== '/ask-teacher')] : rest;
  });
  readonly moreMenuActive = computed(() => this.moreMenuItems().some((item) => item.id === this.activeMenuItem()));
  /** Issue #1378: Downloads tab — students in the tablet app only (offline solving needs the app's file storage). */
  readonly showDownloadsTab = isTabletApp() && inject(AuthService).hasRealmRole('Student');
  readonly downloadsTabActive = computed(() => this.currentUrl().split(/[?#]/)[0] === '/downloads');
  /**
   * Issue #1111: "Ask a teacher" tab for students in the tablet app. On the web it is a tab of the Messages section, which
   * the app leaves out (#1379), so without this the app had no way to reach it; a tablet camera is where it is most useful.
   */
  readonly showAskTeacherTab = this.showDownloadsTab;
  readonly askTeacherTabActive = computed(() => this.currentUrl().split(/[?#]/)[0] === '/ask-teacher');
  private readonly snackBar = inject(MatSnackBar);
  private readonly offlineDownloads = this.showDownloadsTab ? inject(OfflineDownloadsService) : null;
  /** Issue #1378 (slice 5): finished offline sessions are sent on start and whenever the network comes back. */
  private readonly offlineAutoSync = this.offlineDownloads ? this.startOfflineAutoSync(this.offlineDownloads) : undefined;

  private startOfflineAutoSync(downloads: OfflineDownloadsService): void {
    const run = async () => {
      const { sent } = await downloads.syncFinished().catch(() => ({ sent: 0 }));
      if (sent > 0) {
        this.snackBar.open(this.transloco.translate('downloads.sent', { count: sent }), this.transloco.translate('downloads.dismiss'), { duration: 4000 });
      }
    };
    // #1404: "back online" = the server answers again (also after the device's own `online` event and a ping).
    const stop = inject(ServerReachabilityService).onBackOnline(() => void run());
    inject(DestroyRef).onDestroy(stop);
    setTimeout(() => void run(), 1500);
  }
  /** The Account tab (last tab) holds the rest of the menu: active on /account and on any page listed there. */
  readonly accountTabActive = computed(
    () => this.currentUrl().split(/[?#]/)[0] === '/account' || this.moreMenuActive()
  );
  readonly moreMenuBadgeCount = computed(() =>
    this.moreMenuItems().reduce((sum, item) => sum + this.menuBadgeCount(item.id), 0)
  );
  private readonly accountHub = inject(AccountHubService);
  /** Account page rows = the menu items that are not tabs, with their badges; plus the header (#1381). */
  private readonly publishAccountHub = effect(() => {
    this.accountHub.rows.set(
      this.moreMenuItems().map((item) => ({
        id: item.id,
        labelKey: item.labelKey,
        icon: item.icon,
        route: item.route,
        badge: this.menuBadgeCount(item.id),
      }))
    );
    this.accountHub.profile.set({
      name: this.userName(),
      initials: this.userInitials(),
      avatarUrl: this.userAvatarUrl(),
      roleKey: this.userRoleKey,
      gradeName: this.userGradeName(),
    });
  });
  isSidenavCollapsed = computed(() => !this.isMobile() && this.sidenavService.isSidenavCollapsed());
  isFullScreen = computed(() => this.sidenavService.isFullScreen());
  /** Issue #507: uygulama içi asistan; test çözme / etkinlik / tam ekranda gizli. */
  readonly assistantPanel = inject(AssistantPanelService);
  private readonly syncAssistantSuppressed = effect(() =>
    this.assistantPanel.suppressed.set(this.isExamRoute() || this.isFullScreen())
  );
  /** Issue #849: çözüm oturumu bölüm sekmelerini gizler. */
  readonly sectionTabsHidden = computed(() => this.sidenavService.sectionTabsHidden());
  /**
   * Sidenav'ın kapladığı gerçek piksel genişliği — içerik margin'i buradan TEK KAYNAKTAN türetilir
   * ve şablonda `[style.margin-left.px]` ile uygulanır. Material, CSS class'ıyla daralan sidenav
   * genişliğini kendi takip edemediği için margin'i biz hesaplıyoruz.
   * Yeni bir sidenav durumu (yeni bir route/mod) eklendiğinde SADECE bu computed güncellenir;
   * SCSS'te ayrı bir !important override eklemeye gerek kalmaz.
   * Değerler `.enhanced-sidenav` (280px) ve `.enhanced-sidenav.collapsed` (72px) ile birebir aynıdır.
   */
  readonly sidenavContentOffsetPx = computed(() => {
    if (this.isMobile() || this.isExamRoute() || this.topTabs()) {
      return 0;
    }
    return this.isSidenavCollapsed()
      ? EnhancedLayoutComponent.SIDENAV_WIDTH_COLLAPSED
      : EnhancedLayoutComponent.SIDENAV_WIDTH_EXPANDED;
  });
  authService = inject(AuthService);
  private readonly schoolAdminService = inject(SchoolAdminService);
  private readonly isTeacher = this.authService.hasRealmRole('Teacher');
  private readonly signalR = inject(SignalRService);
  private readonly accessRequestService = inject(WorksheetAccessRequestService);
  readonly accessRequestCount = this.accessRequestService.pendingCount;
  // Issue #361: bekleyen öğrenci okul başvuruları rozeti (onaylı öğretmen + admin); sayfa kararları sonrası liste tazelemesi
  // de aynı signal'ı günceller.
  private readonly studentSchoolRequestService = inject(StudentSchoolRequestService);
  readonly studentSchoolRequestCount = this.studentSchoolRequestService.pendingCount;
  private studentSchoolRequestCountLoaded = false;
  // #723: "Talepler" menüsünün dört türü de sayılır; ders talebi yalnız bağımsız öğretmende çekilir.
  private readonly bookingService = inject(BookingService);
  readonly bookingRequestCount = this.bookingService.pendingCount;
  private readonly openTextReviewService = inject(OpenTextReviewService);
  readonly openTextReviewCount = this.openTextReviewService.pendingCount;
  /** Issue #861: admin "Bekleyenler" sayıları (menü rozeti + kuyruk sekmeleri). */
  private readonly adminPending = inject(AdminPendingService);
  private readonly notificationService = inject(NotificationService);
  /** Issue #146: zil rozetindeki okunmamış kalıcı bildirim sayısı. */
  readonly unreadNotificationCount = this.notificationService.unreadCount;
  private readonly directMessageService = inject(DirectMessageService);
  private readonly targetGoalService = inject(TargetGoalService);
  private readonly targetGoalsEnabled = signal(false);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly gradesService = inject(GradesService);
  /** Issue #106: DM menü rozeti — okunmamış mesajı olan konuşma sayısı. */
  readonly directMessageUnreadCount = this.directMessageService.unreadCount;
  /** Öğrenci mi — öğrencinin Ayarlar'ı /student-profile (issue #373, #375). */
  readonly isStudent = this.authService.hasRealmRole('Student');
  /**
   * Issue #417: Ayarlar her role görünür; rota guard ile aynı kuraldan (`settingsUrlFor`): Teacher/Admin → /settings,
   * yalnız öğrenci → /student-profile. Roller token'dan okunur ve oturum boyunca değişmez, bu yüzden sabit.
   */
  readonly settingsRoute = settingsUrlFor(this.authService) ?? SETTINGS_URL;
  /** Pencere odağında DM sayacı en sık bu aralıkla tazelenir (polling değil; yalnız odak olayı). */
  static readonly DM_FOCUS_REFRESH_THROTTLE_MS = 30_000;
  /** Issue #861: "Bekleyenler" kuyruk sayfası açıkken sayıların tazelenme aralığı. */
  static readonly ADMIN_PENDING_REFRESH_MS = 60_000;
  /** Issue #106 b: DM push'ları arka arkaya gelirse tek rozet isteği (ms). */
  static readonly DM_PUSH_REFRESH_DEBOUNCE_MS = 400;
  /** Art arda gelen hub push'larını tek sayaç isteğinde birleştirme penceresi. */
  static readonly NOTIFICATION_REFRESH_DEBOUNCE_MS = 1000;
  userThemeService = inject(UserThemeService);
  themeConfigService = inject(ThemeConfigService);
  // Search functionality
  globalSearchControl = new FormControl('');
  // User info
  userName = signal('');
  userEmail = signal('');
  userAvatarUrl = signal('');
  /** #846: öğrencinin sınıfı (kullanıcı menüsü başlığında "Öğrenci · 5. Sınıf"). */
  userGradeName = signal('');
  /** #846: avatar fotoğrafı yoksa menüde baş harfler. */
  readonly userInitials = computed(() =>
    this.userName()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toLocaleUpperCase('tr'))
      .join('')
  );
  /** #846: kullanıcı menüsündeki rol satırı; birden çok rolde en belirleyici olan. */
  readonly userRoleKey = (() => {
    for (const role of ['Admin', 'Teacher', 'Parent', 'Student']) {
      if (this.authService.hasRealmRole(role)) return role.toLowerCase();
    }
    return null;
  })();
  readonly isStudentUser = this.authService.hasRealmRole('Student');
  userThemePreset = signal<string>('standard');
  userThemeCustomConfig = signal<string | null>(null);
  private readonly transloco = inject(TranslocoService);
  isAuthenticated = this.authService.isAuthenticated();

  // Realm roles the current user holds (used to filter the menu).
  // Issue #419: Parent rolü — veli menü öğeleri.
  // QuestionTrainer: uygulama rolü değil, ek yetki (soru tespit modeline eğitim verisi) — yalnız İşaretleme öğesini açar.
  private readonly userRoles = ['Student', 'Teacher', 'Admin', 'Parent', 'QuestionTrainer'].filter((r) =>
    this.authService.hasRealmRole(r)
  );

  /**
   * #421 review: yalnızca veli rolü olan kullanıcı — worksheet keşfine ait üst çubuk öğeleri (Yeni / Popüler, worksheet araması)
   * veliye anlamsız, gizlenir. Başka bir rolü de olan (ör. öğretmen + veli) kullanıcı bunları görmeye devam eder.
   */
  readonly isParentOnly = (() => {
    const appRoles = this.userRoles.filter((r) => r !== 'QuestionTrainer');
    return appRoles.length === 1 && appRoles[0] === 'Parent';
  })();

  /**
   * #918: üst çubuk araması `/tests` listesinde arar — yalnız test listesi olan öğretmen ve öğrenciye gösterilir
   * (yalnız admin / yalnız veli hesabında anlamsız). Yer tutucu role göre: öğretmen kendi testlerinde arar.
   */
  readonly showGlobalSearch = !this.isParentOnly && (this.isTeacher || this.isStudent);
  readonly searchPlaceholderKey = this.isTeacher ? 'toolbar.searchPlaceholderTeacher' : 'toolbar.searchPlaceholder';

  // Menu items — single source of truth. `roles` omitted = visible to every role.
  // `labelKey` kök sözlükteki `layout.*` anahtarıdır; metin şablonda çevrilir (issue #183).
  menuItems: MenuItem[] = [
    // Issue #726: admin paneli ve Yönetim menünün başında.
    { id: 'admin-dashboard', labelKey: 'menu.dashboard', icon: 'insights', route: '/admin/dashboard', type: 'menu', roles: ['Admin'] },
    { id: 'admin', labelKey: 'menu.admin', icon: 'account_tree', route: '/admin', type: 'menu', roles: ['Admin'] },
    // Issue #861: beş onay / moderasyon kuyruğu tek girişte; kuyruklar `sectionTabs` sekmelerinde, rozet toplam bekleyen.
    { id: 'admin-pending', labelKey: 'menu.adminPending', icon: 'inbox', route: '/admin/teacher-approvals', type: 'menu', roles: ['Admin'] },
    // Issue #287: onaysız öğretmenin tek öğretmen girişi — öğretmene özel diğer tüm öğeler gizlenir.
    { id: 'teacher-approval-status', labelKey: 'menu.teacherApprovalStatus', icon: 'hourglass_top', route: TEACHER_APPROVAL_PENDING_URL, type: 'menu', onlyUnapprovedTeacher: true },
    { id: 'dashboard', labelKey: 'menu.dashboard', icon: 'dashboard', route: '/dashboard', type: 'menu', roles: ['Student', 'Teacher'] },
    // Issue #1450: bugünün işleri tek listede (ana sayfa da kalır).
    { id: 'today', labelKey: 'menu.today', icon: 'today', route: '/today', type: 'menu', roles: ['Student'] },
    { id: 'exams', labelKey: 'menu.exams', icon: 'quiz', route: '/tests', type: 'menu', roles: ['Student', 'Teacher'] },
    { id: 'practice', labelKey: 'menu.practice', icon: 'bolt', route: '/practice', type: 'menu', roles: ['Student'] },
    { id: 'progress', labelKey: 'menu.progress', icon: 'insights', route: '/progress', type: 'menu', roles: ['Student'] },
    // Hedef, deneme gelişimi ve puana göre okullar; `TargetGoals:Enabled` kapalıyken görünmez.
    { id: MY_TARGET_MENU_ID, labelKey: 'menu.myTarget', icon: 'flag', route: '/my-target', type: 'menu', roles: ['Student'] },
    // Issue #471: hazır soruları ders/konu/alt konuya göre arama.
    { id: 'question-bank', labelKey: 'menu.questionBank', icon: 'inventory_2', route: '/question-bank', type: 'menu', roles: ['Teacher', 'Admin'] },
    // Issue #1053: fotoğraftan hızlı soru ekleme (mobil öncelikli).
    { id: 'quick-add', labelKey: 'menu.quickAdd', icon: 'add_a_photo', route: '/quick-add', type: 'menu', roles: ['Teacher'] },
    // Issue #719: alt sayfalar `sectionTabs` sekmelerinde; öğede yalnız bölümün girişi kalır.
    { id: 'study-pages', labelKey: 'menu.studyContent', icon: 'library_add', route: '/study-pages', type: 'menu', roles: ['Teacher'] },
    { id: 'my-calendar', labelKey: 'menu.myCalendar', icon: 'event_note', route: '/my-calendar', type: 'menu', roles: ['Student', 'Teacher'] },
    { id: 'tutors', labelKey: 'menu.tutors', icon: 'person_search', route: '/tutors', type: 'menu', roles: ['Student'] },
    { id: 'teacher-requests', labelKey: 'menu.requests', icon: 'inbox', route: '/assignment-permission-requests', type: 'menu', roles: ['Teacher'] },
    // Issue #1278: okul yöneticisi — okul paneli; öğretmen başvuruları `sectionTabs` sekmesinde (#1277), rozet bekleyenler.
    { id: 'school-admin', labelKey: 'menu.mySchool', icon: 'domain', route: '/school-admin/overview', type: 'menu', roles: ['Teacher'], onlySchoolAdmin: true },
    // Issue #106: öğrenci → öğretmen mesajlaşma (booking ile aynı "öğrenci → öğretmen" ailesi).
    { id: 'teacher-messages', labelKey: 'menu.teacherMessages', icon: 'forum', route: '/teacher-messages', type: 'menu', roles: ['Student'] },
    // Issue #106: öğretmenin öğrenci mesajları gelen kutusu.
    { id: 'student-messages', labelKey: 'menu.studentMessages', icon: 'forum', route: '/student-messages', type: 'menu', roles: ['Teacher'] },
    // Issue #890: koçluk Mesajlar'ın sekmesi değil, kendi öğesi ("Öğrencilerim").
    { id: 'teacher-coach', labelKey: 'menu.myStudents', icon: 'insights', route: '/teacher/coach', type: 'menu', roles: ['Teacher'] },
    // Issue #1279: okul öğretmeni — okulun şubeleri (salt okunur).
    { id: 'school-sections', labelKey: 'menu.schoolSections', icon: 'groups', route: '/school-sections', type: 'menu', roles: ['Teacher'], onlySchoolTeacherNotAdmin: true },
    { id: 'announcements', labelKey: 'menu.announcements', icon: 'campaign', route: '/announcements', type: 'menu', roles: ['Teacher'], onlySchoolTeacher: true },
    // Issue #1282: düz ödev — okul öğretmeni verir / kontrol eder (öğrencinin "Ödevlerim"i Testler sekmelerinde).
    { id: 'homework', labelKey: 'menu.homework', icon: 'assignment', route: '/homework', type: 'menu', roles: ['Teacher'], onlySchoolTeacher: true },
    // Issue #420: veli paneli (çocuk özeti) — velinin ana sayfası.
    { id: 'parent-home', labelKey: 'menu.parentHome', icon: 'home', route: '/parent', type: 'menu', roles: ['Parent'] },
    // Issue #419: velinin çocukları (davet koduyla ekleme + liste).
    { id: 'my-children', labelKey: 'menu.myChildren', icon: 'family_restroom', route: '/my-children', type: 'menu', roles: ['Parent'] },
    { id: 'tutor-profile', labelKey: 'menu.tutors', icon: 'cast_for_education', route: '/tutor-profile', type: 'menu', roles: ['Teacher'], allowUnapprovedTeacher: true, onlyIndependentTeacher: true },
    { id: 'divider1', labelKey: '', icon: '', route: '', type: 'divider' },
    // Issue #713: sayfa rozet sayfasıdır, rapor değil; yalnız öğrencide anlamlı.
    { id: 'badges', labelKey: 'menu.badges', icon: 'military_tech', route: '/badges', type: 'menu', roles: ['Student'] },
    // Issue #726: admin öğeleri başlıklı gruplarda (panel ve Yönetim en üstte). Başlık, altında görünen öğe yoksa düşer.
    { id: 'group-users', labelKey: 'menu.groupUsers', icon: '', route: '', type: 'header', roles: ['Admin'] },
    { id: 'admin-teachers', labelKey: 'menu.adminTeachers', icon: 'groups', route: '/admin/teachers', type: 'menu', roles: ['Admin'] },
    { id: 'admin-students', labelKey: 'menu.adminStudents', icon: 'school', route: '/admin/students', type: 'menu', roles: ['Admin'] },
    // Issue #1030: plan ataması (kullanıcı ve okul).
    { id: 'admin-subscriptions', labelKey: 'menu.adminSubscriptions', icon: 'workspace_premium', route: '/admin/subscriptions', type: 'menu', roles: ['Admin'] },
    { id: 'group-schools', labelKey: 'menu.groupSchools', icon: '', route: '', type: 'header', roles: ['Admin'] },
    { id: 'admin-schools', labelKey: 'menu.adminSchools', icon: 'apartment', route: '/admin/schools', type: 'menu', roles: ['Admin'] },
    { id: 'group-content', labelKey: 'menu.groupContent', icon: '', route: '', type: 'header', roles: ['Admin'] },
    { id: 'mock-exams', labelKey: 'menu.mockExams', icon: 'assignment_turned_in', route: '/mock-exams', type: 'menu', roles: ['Admin'] },
    { id: 'exam-templates', labelKey: 'menu.examTemplates', icon: 'rule', route: '/exam-templates', type: 'menu', roles: ['Admin'] },
    // Issue #1114: sınıf başına ücretsiz seviye tespit testi.
    { id: 'admin-placement-tests', labelKey: 'menu.adminPlacementTests', icon: 'quiz', route: '/admin/placement-tests', type: 'menu', roles: ['Admin'] },
    // Issue #695: `TargetGoals:Enabled` kapalıyken görünmez.
    { id: TARGET_PROGRAMS_MENU_ID, labelKey: 'menu.targetPrograms', icon: 'flag_circle', route: '/target-programs', type: 'menu', roles: ['Admin'] },
    { id: 'questiongeneration', labelKey: 'menu.questionGeneration', icon: 'auto_awesome', route: '/question-generation', type: 'menu', roles: ['Admin', 'QuestionTrainer', 'Teacher'] },
    // Issue #365: soru aktarımı (export/import) yalnız Admin.
    { id: 'questiontransfer', labelKey: 'menu.questionTransfer', icon: 'swap_horiz', route: '/question-transfer', type: 'menu', roles: ['Admin'] },
    // Soru tespit modeli için işaretleme modu (test/soru kaydı yok, yalnız eğitim verisi); send-to-fix ile aynı roller.
    { id: 'labeling', labelKey: 'menu.labeling', icon: 'model_training', route: '/labeling', type: 'menu', roles: ['Admin', 'QuestionTrainer'] },
    // Issue #577: işaretleme kitap kaydı (sayfa ofseti, cevap anahtarı, içindekiler).
    { id: 'labeling-books', labelKey: 'menu.labelingBooks', icon: 'menu_book', route: '/books', type: 'menu', roles: ['Admin', 'QuestionTrainer'] },
    { id: 'book-imports', labelKey: 'menu.bookImports', icon: 'auto_stories', route: '/book-imports', type: 'menu', roles: ['Admin', 'QuestionTrainer', 'Teacher'] },
    // Issue #1056: aktarım AI maliyet raporu.
    { id: 'admin-import-costs', labelKey: 'menu.adminImportCosts', icon: 'payments', route: '/admin/book-import-costs', type: 'menu', roles: ['Admin'] },
    // Issue #148: rozet tanımları yönetimi.
    { id: 'admin-badge-definitions', labelKey: 'menu.adminBadgeDefinitions', icon: 'military_tech', route: '/admin/badge-definitions', type: 'menu', roles: ['Admin'] },
    { id: 'divider-settings', labelKey: '', icon: '', route: '', type: 'divider', roles: ['Admin'] },
    // Issue #417: tüm roller (onay bekleyen öğretmen dahil — dil/hesap ayarı); rota role göre (#373: öğrenci /student-profile).
    { id: 'settings', labelKey: 'menu.settings', icon: 'settings', route: this.settingsRoute, type: 'menu' },
  ];
  /**
   * Issue #719: menüde tek girişi olan bölümlerin alt sayfaları. Görünürlük menü öğeleriyle aynı kuraldan geçer;
   * tek sekme kalırsa çubuk çizilmez.
   */
  readonly sectionTabs: MenuItem[][] = [
    // Issue #861: admin "Bekleyenler" kuyrukları (ilk grup: /question-reports admin'de burada açılır).
    [
      { id: 'tab-admin-teacher-approvals', labelKey: 'menu.teacherApprovals', icon: '', route: '/admin/teacher-approvals', type: 'menu', roles: ['Admin'] },
      { id: 'tab-admin-school-requests', labelKey: 'menu.studentSchoolRequests', icon: '', route: '/admin/student-school-requests', type: 'menu', roles: ['Admin'] },
      { id: 'tab-admin-comment-reports', labelKey: 'menu.adminCommentReports', icon: '', route: '/admin/comment-reports', type: 'menu', roles: ['Admin'] },
      { id: 'tab-admin-question-reports', labelKey: 'menu.questionReports', icon: '', route: '/question-reports', type: 'menu', roles: ['Admin'] },
      { id: 'tab-admin-open-text-reviews', labelKey: 'menu.openTextReviews', icon: '', route: '/open-text-reviews', type: 'menu', roles: ['Admin'] },
    ],
    [
      { id: 'tab-my-target', labelKey: 'menu.myTarget', icon: '', route: '/my-target', type: 'menu', roles: ['Student'] },
      { id: 'tab-score-calculator', labelKey: 'menu.scoreCalculator', icon: '', route: '/my-score-calculator', type: 'menu', roles: ['Student'] },
    ],
    // Issue #693: deneme testlerin yanında; ana menü #719 sınırında kalır.
    [
      { id: 'tab-tests', labelKey: 'menu.exams', icon: '', route: '/tests', type: 'menu', roles: ['Student', 'Teacher'] },
      { id: 'tab-my-mock-exams', labelKey: 'menu.mockExams', icon: '', route: '/my-mock-exams', type: 'menu', roles: ['Student'] },
      // Issue #1282: düz ödevler testlerin yanında; ana menü #719 sınırında kalır.
      { id: 'tab-my-homework', labelKey: 'menu.myHomework', icon: '', route: '/my-homework', type: 'menu', roles: ['Student'] },
      { id: 'tab-mock-exams', labelKey: 'menu.mockExams', icon: '', route: '/mock-exams', type: 'menu', roles: ['Teacher'] },
    ],
    [
      { id: 'tab-practice', labelKey: 'menu.practice', icon: '', route: '/practice', type: 'menu', roles: ['Student'] },
      { id: 'tab-mistakes', labelKey: 'menu.mistakes', icon: '', route: '/mistakes', type: 'menu', roles: ['Student'] },
      { id: 'tab-saved-questions', labelKey: 'menu.savedQuestions', icon: '', route: '/saved-questions', type: 'menu', roles: ['Student'] },
      // Issue #699: bilgi kartları.
      { id: 'tab-flashcards', labelKey: 'menu.flashcards', icon: '', route: '/flashcards', type: 'menu', roles: ['Student'] },
    ],
    [
      { id: 'tab-calendar', labelKey: 'menu.calendar', icon: '', route: '/my-calendar', type: 'menu', roles: ['Student'] },
      { id: 'tab-programs', labelKey: 'menu.programs', icon: '', route: '/programs', type: 'menu', roles: ['Student'] },
      // Issue #1113: haftalık görevler (Pro) takvimin yanında.
      { id: 'tab-study-plan', labelKey: 'menu.weeklyTasks', icon: '', route: '/study-plan', type: 'menu', roles: ['Student'] },
    ],
    // Issue #1111: öğretmene sor Mesajlar'ın yanında; ana menü #719 sınırında kalır.
    [
      { id: 'tab-teacher-messages', labelKey: 'menu.teacherMessages', icon: '', route: '/teacher-messages', type: 'menu', roles: ['Student'] },
      { id: 'tab-ask-teacher', labelKey: 'menu.askTeacher', icon: '', route: '/ask-teacher', type: 'menu', roles: ['Student'] },
    ],
    [
      { id: 'tab-student-messages', labelKey: 'menu.studentMessages', icon: '', route: '/student-messages', type: 'menu', roles: ['Teacher'] },
      { id: 'tab-ask-queue', labelKey: 'menu.askQueue', icon: '', route: '/teacher/ask-queue', type: 'menu', roles: ['Teacher'] },
    ],
    [
      { id: 'tab-tutors', labelKey: 'menu.findTutor', icon: '', route: '/tutors', type: 'menu', roles: ['Student'] },
      { id: 'tab-bookings', labelKey: 'menu.myBookings', icon: '', route: '/my-bookings', type: 'menu', roles: ['Student'] },
    ],
    // Issue #781: öğrencilerin bildirdiği sorular; ana menü #719 sınırında kalır.
    [
      { id: 'tab-question-bank', labelKey: 'menu.questionBank', icon: '', route: '/question-bank', type: 'menu', roles: ['Teacher', 'Admin'] },
      { id: 'tab-question-reports', labelKey: 'menu.questionReports', icon: '', route: '/question-reports', type: 'menu', roles: ['Teacher'] },
    ],
    [
      { id: 'tab-study-pages', labelKey: 'menu.studyPages', icon: '', route: '/study-pages', type: 'menu', roles: ['Teacher'] },
      // Issue #61: öğretmen konu/alt konu çalışma linkleri yönetimi.
      { id: 'tab-study-links', labelKey: 'menu.studyLinks', icon: '', route: '/study-links', type: 'menu', roles: ['Teacher'] },
      { id: 'tab-teacher-flashcards', labelKey: 'menu.flashcards', icon: '', route: '/teacher/flashcards', type: 'menu', roles: ['Teacher'] },
    ],
    [
      { id: 'access-requests', labelKey: 'menu.accessRequests', icon: '', route: '/assignment-permission-requests', type: 'menu', roles: ['Teacher'] },
      // Issue #361: okulunu seçen öğrencilerin üyelik onayı (bağımsız öğretmende liste boş döner).
      { id: 'student-school-requests', labelKey: 'menu.studentSchoolRequests', icon: '', route: '/student-school-requests', type: 'menu', roles: ['Teacher'] },
      { id: 'tab-booking-requests', labelKey: 'menu.bookingRequests', icon: '', route: '/booking-requests', type: 'menu', roles: ['Teacher'], onlyIndependentTeacher: true },
      // Issue #583: açık uçlu etkinlik cevaplarını değerlendirme kuyruğu.
      { id: 'tab-open-text-reviews', labelKey: 'menu.openTextReviews', icon: '', route: '/open-text-reviews', type: 'menu', roles: ['Teacher'] },
    ],
    // Issue #1278: okul yöneticisi paneli.
    [
      { id: 'tab-school-admin-overview', labelKey: 'menu.schoolOverview', icon: '', route: '/school-admin/overview', type: 'menu', roles: ['Teacher'], onlySchoolAdmin: true },
      { id: 'school-admin-teacher-approvals', labelKey: 'menu.teacherApprovals', icon: '', route: '/school-admin/teacher-approvals', type: 'menu', roles: ['Teacher'], onlySchoolAdmin: true },
      { id: 'tab-school-admin-sections', labelKey: 'menu.schoolSections', icon: '', route: '/school-admin/sections', type: 'menu', roles: ['Teacher'], onlySchoolAdmin: true },
    ],
    [
      { id: 'tab-tutor-profile', labelKey: 'menu.tutorProfile', icon: '', route: '/tutor-profile', type: 'menu', roles: ['Teacher'], allowUnapprovedTeacher: true, onlyIndependentTeacher: true },
      { id: 'tab-availability', labelKey: 'menu.availability', icon: '', route: '/availability', type: 'menu', roles: ['Teacher'], onlyIndependentTeacher: true },
    ],
  ];
  // Bottom navigation items for mobile (max 4 primary items + menu trigger)
  bottomNavItems: MenuItem[] = [
    { id: 'teacher-approval-status', labelKey: 'menu.teacherApprovalStatus', icon: 'hourglass_top', route: TEACHER_APPROVAL_PENDING_URL, type: 'menu', onlyUnapprovedTeacher: true },
    { id: 'dashboard', labelKey: 'bottomNav.home', icon: 'home', route: '/dashboard', type: 'menu', roles: ['Student', 'Teacher'] },
    { id: 'today', labelKey: 'menu.today', icon: 'today', route: '/today', type: 'menu', roles: ['Student'], wideOnly: true },
    { id: 'exams', labelKey: 'menu.exams', icon: 'quiz', route: '/tests', type: 'menu', roles: ['Student', 'Teacher'] },
    { id: 'practice', labelKey: 'menu.practice', icon: 'bolt', route: '/practice', type: 'menu', roles: ['Student'] },
    // Issue #1447: gelişim haritası.
    { id: 'progress', labelKey: 'menu.progress', icon: 'insights', route: '/progress', type: 'menu', roles: ['Student'] },
    { id: 'question-bank', labelKey: 'menu.questionBank', icon: 'inventory_2', route: '/question-bank', type: 'menu', roles: ['Teacher'] },
    { id: 'my-calendar', labelKey: 'menu.myCalendar', icon: 'event_note', route: '/my-calendar', type: 'menu', roles: ['Student', 'Teacher'] },
    { id: 'parent-home', labelKey: 'bottomNav.home', icon: 'home', route: '/parent', type: 'menu', roles: ['Parent'] },
    { id: 'my-children', labelKey: 'menu.myChildren', icon: 'family_restroom', route: '/my-children', type: 'menu', roles: ['Parent'] },
    // Issue #417: tüm roller (onay bekleyen öğretmen dahil — dil/hesap ayarı); rota role göre (#373: öğrenci /student-profile).
    { id: 'settings', labelKey: 'menu.settings', icon: 'settings', route: this.settingsRoute, type: 'menu' },
  ];

  /**
   * Issue #287: onaysız öğretmende Teacher rolü öğe görünürlüğü için sayılmaz — yalnız Teacher'a (veya Teacher'la
   * birlikte başka rollere) açılan öğeler, kullanıcının başka bir rolü onları açmıyorsa gizlenir.
   */
  private isItemAllowed(item: MenuItem, unapprovedTeacher: boolean, notIndependent: boolean): boolean {
    if (item.onlyUnapprovedTeacher) {
      return unapprovedTeacher;
    }
    if (item.onlyIndependentTeacher && notIndependent) {
      return false;
    }
    if (item.onlySchoolAdmin && !this.authService.isSchoolAdmin()) {
      return false;
    }
    if (item.onlySchoolTeacherNotAdmin && (!notIndependent || this.authService.isSchoolAdmin())) {
      return false;
    }
    if (item.onlySchoolTeacher && !notIndependent) {
      return false;
    }
    if (!item.roles) {
      return true;
    }
    const roles =
      unapprovedTeacher && !item.allowUnapprovedTeacher ? this.userRoles.filter((r) => r !== 'Teacher') : this.userRoles;
    return item.roles.some((r) => roles.includes(r));
  }

  /** Drop leading/trailing dividers, collapse consecutive ones and drop group headers with no item under them. */
  private stripDividers(items: MenuItem[]): MenuItem[] {
    const result: MenuItem[] = [];
    const withItems = items.filter((item, i) => item.type !== 'header' || items[i + 1]?.type === 'menu');
    for (const item of withItems) {
      if (item.type === 'divider') {
        if (result.length === 0 || result[result.length - 1].type === 'divider') {
          continue;
        }
      }
      result.push(item);
    }
    while (result.length && result[result.length - 1].type === 'divider') {
      result.pop();
    }
    return result;
  }

  /** Onay durumu profil yenilenince değişebildiği için menü reaktif (issue #287). */
  readonly visibleMenuItems = computed<MenuItem[]>(() => {
    const unapprovedTeacher = this.authService.isUnapprovedTeacher();
    const notIndependent = this.isKnownNotIndependent();
    return this.stripDividers(
      this.menuItems
        .filter((item) => (item.id !== TARGET_PROGRAMS_MENU_ID && item.id !== MY_TARGET_MENU_ID) || this.targetGoalsEnabled())
        .filter((item) => this.isItemAllowed(item, unapprovedTeacher, notIndependent))
    );
  });
  readonly visibleBottomNavItems = computed<MenuItem[]>(() => {
    const unapprovedTeacher = this.authService.isUnapprovedTeacher();
    const notIndependent = this.isKnownNotIndependent();
    const items = this.bottomNavItems
      .filter((item) => this.isItemAllowed(item, unapprovedTeacher, notIndependent))
      .filter((item) => !item.wideOnly || !this.isMobile());
    // Issue #719: öğrenci ve öğretmende birincil işler alt çubukta; Ayarlar "Menü"nün içinde.
    return items.some((item) => item.id === 'dashboard') ? items.filter((item) => item.id !== 'settings') : items;
  });

  /**
   * #918: alt çubuktaki "Menü" yalnız menüde alt çubukta olmayan bir öğe varsa gösterilir (ör. veli: Ana Sayfa, Çocuklarım,
   * Ayarlar zaten alt çubukta). Menü (çıkış dahil) üst çubuktaki ☰ düğmesiyle yine açılır.
   */
  readonly showBottomMenuTrigger = computed(() => {
    const bottomRoutes = new Set(this.visibleBottomNavItems().map((item) => item.route));
    return this.visibleMenuItems().some((item) => item.type === 'menu' && !!item.route && !bottomRoutes.has(item.route));
  });

  /** Issue #719: kullanıcının görebildiği bölüm sekmeleri. */
  readonly visibleSectionTabs = computed<MenuItem[][]>(() => {
    const unapprovedTeacher = this.authService.isUnapprovedTeacher();
    const notIndependent = this.isKnownNotIndependent();
    return this.sectionTabs.map((group) =>
      group.filter((tab) => this.isItemAllowed(tab, unapprovedTeacher, notIndependent)),
    );
  });

  /** Issue #719: geçerli sayfanın bölüm sekmeleri (en az iki görünür sekme varsa). */
  readonly activeSectionTabs = computed<MenuItem[]>(() => {
    const path = this.currentUrl().split(/[?#]/)[0];
    return (
      this.visibleSectionTabs().find(
        (tabs) => tabs.length > 1 && tabs.some((tab) => path === tab.route || path.startsWith(`${tab.route}/`)),
      ) ?? []
    );
  });

  /**
   * #915: Soru Çöz bölümünde sekme başlığında sayı ("Yanlışlarım 10", "Bilgi kartları 6"). Bölüme her girişte bir kez
   * çekilir; servisler yalnız o an alınır, layout'un geri kalanı bu uçlara bağlı değildir. Hata sayıyı gizler.
   */
  private readonly injector = inject(Injector);
  private readonly practiceTabCounts = toSignal(
    toObservable(computed(() => this.isStudent && this.activeSectionTabs().some((tab) => tab.id === 'tab-mistakes'))).pipe(
      distinctUntilChanged(),
      switchMap((inPractice) =>
        !inPractice
          ? of({} as Record<string, number>)
          : forkJoin({
              mistakes: this.injector.get(PracticeService).getMistakes().pipe(map((notebook) => notebook.totalCount), catchError(() => of(0))),
              flashcards: this.injector.get(FlashcardService).getDueCount().pipe(catchError(() => of(0))),
            }).pipe(map(({ mistakes, flashcards }): Record<string, number> => ({ 'tab-mistakes': mistakes, 'tab-flashcards': flashcards }))),
      ),
    ),
    { initialValue: {} as Record<string, number> },
  );

  /** #915: sekmedeki bilgi sayısı (dikkat rozeti değil); 0 ya da bilinmiyorsa gösterilmez. */
  tabCount(tabId: string): number {
    return this.practiceTabCounts()[tabId] ?? 0;
  }

  /** Issue #384: profil bağımsız olmadığını söylüyor mu (reaktif — `user` signal'ı profil yenilenince değişir). */
  private isKnownNotIndependent(): boolean {
    return AuthService.isIndependentTutorOf(this.authService.user()) === false;
  }

  /**
   * Issue #385: seçili menü öğesi her gezinmede (link, geri/ileri, yenileme) URL'den türetilir; detay sayfaları üst
   * öğeyi seçer, karşılığı olmayan sayfada hiçbiri seçili değildir. Mobil alt menü aynı id'leri kullanır.
   */
  readonly activeMenuItem = computed(() => resolveActiveMenuItemId(this.currentUrl(), this.visibleMenuItems()));

  /** Öğretmen ve hesabının onaylı olduğu profilden BİLİNİYOR (bilinmeyen durum onaysız gibi ele alınır). */
  private isTeacherKnownApproved(): boolean {
    return (
      this.isTeacher &&
      !this.authService.isUnapprovedTeacher() &&
      teacherAccountApprovalOf(this.authService.user()) === true
    );
  }

  /** Atama izin talebi sayacı istendi mi (issue #287: yalnız onaylı öğretmen için, bir kez). */
  private accessRequestCountLoaded = false;

  /**
   * Sayaç ucu (access-requests/incoming/count) onaysız öğretmene 403 `TeacherNotApproved` döner ve interceptor
   * kullanıcıyı durum sayfasına taşır — bu yüzden yalnız onayı BİLİNEN öğretmende çağrılır (issue #287).
   */
  private loadAccessRequestCountIfApproved(): void {
    if (!this.isTeacherKnownApproved() || this.accessRequestCountLoaded) {
      return;
    }
    this.accessRequestCountLoaded = true;
    this.accessRequestService.refreshPendingCount().subscribe({ error: () => {} });
    this.loadStudentSchoolRequestCount();
    this.openTextReviewService.refreshPendingCount().subscribe({ error: () => {} });
    // Issue #1277: okul yöneticisinin bekleyen öğretmen başvurusu rozeti.
    if (this.authService.isSchoolAdmin()) {
      this.schoolAdminService.refreshSummary().subscribe({ error: () => {} });
    }
    if (!this.isKnownNotIndependent()) {
      this.bookingService.refreshPendingCount().subscribe({ error: () => {} });
    }
    // Issue #106: onay bilgisi geç geldiyse (init'te bilinmiyordu) DM rozeti şimdi çekilir — init çektiyse tekrar etmez.
    if (!this.directMessageBadgeLoaded) {
      this.directMessageBadgeLoaded = true;
      this.directMessageService.refreshUnreadCount('Teacher').subscribe({ error: () => {} });
    }
  }

  /**
   * Issue #361: bekleyen öğrenci okul başvurusu sayısı — onaylı öğretmen (onay bilindiğinde) ve admin için bir kez çekilir;
   * sonrası başvuru sayfasının liste yüklemeleriyle güncellenir. Hata sessizce yutulur (rozet 0 kalır).
   */
  private loadStudentSchoolRequestCount(): void {
    if (this.studentSchoolRequestCountLoaded) {
      return;
    }
    this.studentSchoolRequestCountLoaded = true;
    this.studentSchoolRequestService.refreshPendingCount().subscribe({ error: () => {} });
  }

  /** Issue #861: "Bekleyenler" kuyruk sayfaları (sekme grubundaki rotalar). */
  private onAdminPendingRoute(): boolean {
    const path = this.currentUrl().split(/[?#]/)[0];
    return this.sectionTabs[0].some((tab) => path === tab.route || path.startsWith(`${tab.route}/`));
  }

  /**
   * Issue #861: admin "Bekleyenler" sayıları açılışta, kuyruk sayfasına her girişte, pencere odağında ve kuyruk sayfası
   * açıkken dakikada bir tazelenir ("Yenile" düğmesine gerek kalmasın). Hata sessiz: rozet son değerde kalır.
   */
  private initAdminPendingBadge(): void {
    if (!this.authService.hasRealmRole('Admin')) {
      return;
    }
    const view = this.document.defaultView;
    const focus$ = view
      ? fromEvent(view, 'focus').pipe(throttleTime(EnhancedLayoutComponent.DM_FOCUS_REFRESH_THROTTLE_MS))
      : EMPTY;
    const enterQueue$ = this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      filter(() => this.onAdminPendingRoute()),
    );
    const whileOnQueue$ = interval(EnhancedLayoutComponent.ADMIN_PENDING_REFRESH_MS).pipe(filter(() => this.onAdminPendingRoute()));
    merge(enterQueue$, focus$, whileOnQueue$)
      .pipe(
        startWith(undefined),
        switchMap(() => this.adminPending.refresh().pipe(catchError(() => EMPTY))),
        takeUntil(this.destroy$),
      )
      .subscribe();
  }

  /** #845: veli onayı beklerken kapalı sayfalar (Mesajlar, Özel Ders) menüde kilitle işaretlenir. */
  private readonly parentLockedItemIds = new Set(['teacher-messages', 'tutors']);
  private readonly parentActivationRestricted = inject(ParentStatusStore).activationRestricted;

  isParentLocked(itemId: string): boolean {
    return this.parentActivationRestricted() && this.parentLockedItemIds.has(itemId);
  }

  /** #846: önbellekteki öğrenci yalnız `gradeId` taşır; sınıf adı sınıf listesinden. */
  private resolveGradeName(gradeId: number | null | undefined): void {
    if (!gradeId || this.userGradeName()) return;
    this.gradesService
      .getGrades()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (grades) =>
          this.userGradeName.set(grades.find((g) => g.id === gradeId)?.name ?? ''),
        error: () => {},
      });
  }

  /** Issue #106: DM menü öğesi mi (rozete ekran okuyucu açıklaması verilir). */
  isDirectMessageItem(itemId: string): boolean {
    return itemId === 'teacher-messages' || itemId === 'student-messages';
  }

  /** Menü öğesinin rozet sayısı (0 → gizli). */
  menuBadgeCount(itemId: string): number {
    switch (itemId) {
      case 'teacher-requests':
        return (
          this.accessRequestCount() + this.studentSchoolRequestCount() + this.bookingRequestCount() + this.openTextReviewCount()
        );
      case 'access-requests':
        return this.accessRequestCount();
      case 'student-school-requests':
        return this.studentSchoolRequestCount();
      case 'school-admin':
      case 'school-admin-teacher-approvals':
        return this.schoolAdminService.pendingTeacherApplications();
      case 'admin-pending':
        return this.adminPending.total();
      case 'tab-admin-teacher-approvals':
        return this.adminPending.summary()?.teacherApplications ?? 0;
      case 'tab-admin-school-requests':
        return this.adminPending.summary()?.schoolApplications ?? 0;
      case 'tab-admin-comment-reports':
        return this.adminPending.summary()?.commentReports ?? 0;
      case 'tab-admin-question-reports':
        return this.adminPending.summary()?.questionReports ?? 0;
      case 'tab-admin-open-text-reviews':
        return this.adminPending.summary()?.openTextAnswers ?? 0;
      case 'tab-booking-requests':
        return this.bookingRequestCount();
      case 'tab-open-text-reviews':
        return this.openTextReviewCount();
      case 'teacher-messages':
      case 'student-messages':
        return this.directMessageUnreadCount();
      default:
        return 0;
    }
  }

  /**
   * Issue #106 dilim (c): DM okunmamış rozeti girişte ve pencere odağında (en sık 30 sn'de bir) tazelenir — polling yok.
   * Öğretmende yalnız onayı bilinen hesapta (gelen kutusu ucu onaysıza 403). Çıkışta sıfırlanır.
   * Dilim (b): SignalR DM push'u (`directMessageReceived$`) geldiğinde aynı `refreshUnreadCount` çağrılır (polling yok).
   */
  /** Öğretmen DM rozeti ilk kez çekildi mi (init ve onay-geç-geldi yolları çift istek atmasın). */
  private directMessageBadgeLoaded = false;

  private initDirectMessageBadge(): void {
    const view = this.document.defaultView;
    if (!this.isStudent && !this.isTeacher) {
      return;
    }
    this.isAuthenticated
      .pipe(
        distinctUntilChanged(),
        switchMap((authenticated) => {
          if (!authenticated) {
            this.directMessageService.resetUnreadCount();
            return EMPTY;
          }
          const focus$ = view
            ? fromEvent(view, 'focus').pipe(throttleTime(EnhancedLayoutComponent.DM_FOCUS_REFRESH_THROTTLE_MS))
            : EMPTY;
          // Issue #106 dilim b: SignalR DM push'u anında rozeti tazeler; ardışık push'lar tek istekte birleşir (debounce).
          const push$ = this.signalR.directMessageReceived$.pipe(debounceTime(EnhancedLayoutComponent.DM_PUSH_REFRESH_DEBOUNCE_MS));
          return merge(of(undefined), focus$, push$).pipe(
            switchMap(() => {
              if (this.isStudent) {
                return this.directMessageService.refreshUnreadCount('Student').pipe(catchError(() => EMPTY));
              }
              if (!this.isTeacherKnownApproved()) {
                return EMPTY;
              }
              this.directMessageBadgeLoaded = true;
              return this.directMessageService.refreshUnreadCount('Teacher').pipe(catchError(() => EMPTY));
            })
          );
        }),
        takeUntil(this.destroy$)
      )
      .subscribe();
  }

  // Computed values


  ngOnInit() {
    this.assistantPanel.load();
    if (this.userRoles.includes('Admin') || this.userRoles.includes('Student')) {
      this.targetGoalService.getStatus().subscribe({ next: (status) => this.targetGoalsEnabled.set(status.enabled), error: () => undefined });
    }
    this.signalR.startConnection();
    this.initNotificationBadge();
    this.initDirectMessageBadge();

    this.initAdminPendingBadge();

    if (this.isTeacher) {
      this.signalR.accessRequestUpdates$.pipe(takeUntil(this.destroy$)).subscribe((update) => {
        if (update.kind === 'requested' && this.isTeacherKnownApproved()) {
          this.accessRequestService.refreshPendingCount().subscribe({ error: () => {} });
        }
      });
    }

    this.breakpointObserver
      .observe([EnhancedLayoutComponent.MOBILE_LAYOUT_QUERY])
      .pipe(takeUntil(this.destroy$))
      .subscribe((state) => {
        this.isMobile.set(state.matches);
        if (!state.matches) {
          this.isMobileSidenavOpen.set(false);
        }
      });

    // Tablet portrait width (iPad 820–834px, #1381): the 280px sidenav left ~540px for the page, so cards and the
    // header search overflowed. Collapse it to icons on entering this range; expand again when the window grows
    // past it (rotation to landscape). The first emission only collapses, so a choice made on a wide screen stays.
    let wasNarrow: boolean | null = null;
    this.breakpointObserver
      .observe([EnhancedLayoutComponent.NARROW_DESKTOP_QUERY])
      .pipe(takeUntil(this.destroy$))
      .subscribe((state) => {
        if (state.matches) {
          this.sidenavService.setSidenavCollapsed(true);
        } else if (wasNarrow) {
          this.sidenavService.setSidenavCollapsed(false);
        }
        wasNarrow = state.matches;
      });

    var profile = localStorage.getItem('user_role');
    var user = localStorage.getItem('user');
    // Önbellekteki profil başka bir kullanıcıya aitse (A çıkıp B girdiğinde) hiç gösterme,
    // refresh cevabı gelene kadar başlık boş kalsın.
    const cachedUserIsCurrent = this.authService.isCachedUserCurrent();
    if (!cachedUserIsCurrent) {
      this.authService.clearCachedUser();
      this.userName.set('');
      this.userEmail.set('');
      this.userAvatarUrl.set('');
    } else {
      this.setUserInfo();
      this.loadAccessRequestCountIfApproved();
    }

    var refresh =
      !cachedUserIsCurrent ||
      !user ||
      (profile == 'Student' && !JSON.parse(user).student) ||
      (profile == 'Teacher' && !JSON.parse(user).teacher) ||
      // Issue #287: onay durumu yalnız refresh ile gelir; onaylı olduğu bilinmeyen öğretmende her açılışta tazelenir
      // (admin onayı sonrası menü/erişim açılsın).
      (profile == 'Teacher' && JSON.parse(user).teacher?.teacherAccountApproved !== true) ||
      // Issue #361: okul üyeliği onay bekleyen öğrencide her açılışta tazelenir (onay sonrası band kalksın, okul kapsamı açılsın).
      (profile == 'Student' && JSON.parse(user).student?.pendingSchoolId != null);
    if (refresh) {
      // Reaktif profil kaynağı (issue #191): schoolId ve öğretmen onay durumu (#287) yalnızca bu refresh ile gelir;
      // `refreshProfile` sonucu `user` signal'ına yazar.
      this.authService.refreshProfile().subscribe({
        next: (res) => {
          if (res) {
            this.setUserInfo();
            this.loadAccessRequestCountIfApproved();
          }
          if (!res) {
            this.router.navigate(['/register']);
          } else if (profile == 'Student' && !res.student) {
            this.router.navigate(['/register'], { queryParams: { role: 'student' } });
          } else if (profile == 'Teacher' && !res.teacher) {
            this.router.navigate(['/register'], { queryParams: { role: 'teacher' } });
          }
        },
        error: (err) => {
          // #1372: one-login refusal — loginSessionInterceptor shows the notice and signs out after it.
          if (isLoginSessionError(err)) return;
          console.error('Error refreshing token:', err);
          // Handle error (e.g., redirect to login)
          this.authService.goLogin();
        },
      });
    }

    // UserThemeService'den theme değişikliklerini dinle
    this.userThemeService.userTheme$.pipe(takeUntil(this.destroy$)).subscribe((themeData) => {
      if (themeData) {
        this.userThemePreset.set(themeData.themePreset);
        this.userThemeCustomConfig.set(themeData.themeCustomConfig || null);
        this.updateUserProfileInLocalStorage(themeData.themePreset, themeData.themeCustomConfig || null);
        this.applyUserTheme();
      }
    });
  }

  /**
   * Issue #146: okunmamış sayacı oturum açılınca çekilir, sonra yalnızca kalıcı bildirim üreten hub push'larında
   * (debounce ile) tazelenir — periyodik yoklama yapılmaz. Oturum kapanınca sayaç sıfırlanır (önceki kullanıcının
   * sayısı görünmez). Hata sessizce yutulur (rozet eski değerde kalır).
   */
  private initNotificationBadge(): void {
    this.isAuthenticated
      .pipe(
        distinctUntilChanged(),
        switchMap((authenticated) => {
          if (!authenticated) {
            this.notificationService.resetUnreadCount();
            return EMPTY;
          }
          return merge(
            of(undefined),
            this.signalR.notificationsChanged$.pipe(debounceTime(EnhancedLayoutComponent.NOTIFICATION_REFRESH_DEBOUNCE_MS))
          ).pipe(switchMap(() => this.notificationService.refreshUnreadCount().pipe(catchError(() => EMPTY))));
        }),
        takeUntil(this.destroy$)
      )
      .subscribe();
  }

  public setUserInfo() {
    var user = localStorage.getItem('user');
    if (user) {
      const userObj = JSON.parse(user);
      this.userName.set(userObj.fullName || this.transloco.translate<string>('layout.profile.fallbackName') || '');
      this.userEmail.set(userObj.email || '');
      this.userAvatarUrl.set(userObj.avatar || '');
      this.userGradeName.set(userObj.student?.grade?.name || '');
      this.resolveGradeName(userObj.student?.gradeId);

      // Theme bilgisini user profile'dan al
      let themePreset = 'standard';
      let themeCustomConfig = null;

      if (userObj.student?.themePreset) {
        themePreset = userObj.student.themePreset;
        themeCustomConfig = userObj.student.themeCustomConfig;
      } else if (userObj.teacher?.themePreset) {
        themePreset = userObj.teacher.themePreset;
        themeCustomConfig = userObj.teacher.themeCustomConfig;
      }

      this.userThemePreset.set(themePreset);
      this.userThemeCustomConfig.set(themeCustomConfig);

      // LocalStorage'daki user objesini theme bilgisiyle güncelle
      this.updateUserProfileInLocalStorage(themePreset, themeCustomConfig);

      // Theme config service'i güncelle
      this.applyUserTheme();

      // UserThemeService'e bildir
      this.userThemeService.notifyThemeChange(themePreset, themeCustomConfig);
    }
  }

  toggleSidenav() {
    // Sınav ekranında sidenav her zaman kapalı; açma denemesi yok sayılır.
    if (this.isExamRoute()) {
      return;
    }

    if (this.isMobile()) {
      this.isMobileSidenavOpen.update((value) => !value);
      return;
    }

    this.sidenavService.toggleSidenav();
  }

  navigateTo(route: string, options: any = {}) {
    if (route) {
      this.router.navigate([route], options);

      if (this.isMobile()) {
        this.isMobileSidenavOpen.set(false);
      }
    }
  }

  onGlobalSearch() {
    const query = this.globalSearchControl.value?.trim() || '';
    this.navigateTo('/tests', { queryParams: { search: query } });
  }

  logout() {
    // Tablet uygulamasında auth-ui yok (#1379): yerel oturum + sunucu logout'u AuthService yapar.
    void this.accountHub.logout();
  }

  // Profile menu actions
  onNotifications() {
    this.router.navigate(['/notifications']);
  }

  // Track by function for ngFor performance
  trackByItemId(index: number, item: MenuItem): string {
    return item.id;
  }

  private updateUserProfileInLocalStorage(themePreset: string, themeCustomConfig: string | null) {
    const user = localStorage.getItem('user');
    if (user) {
      try {
        const userObj = JSON.parse(user);

        // Theme bilgilerini student veya teacher objesine ekle
        if (userObj.student) {
          userObj.student.themePreset = themePreset;
          userObj.student.themeCustomConfig = themeCustomConfig;
        } else if (userObj.teacher) {
          userObj.teacher.themePreset = themePreset;
          userObj.teacher.themeCustomConfig = themeCustomConfig;
        }

        // LocalStorage'ı ve `user` signal'ını güncelle
        this.authService.setUser(userObj);
      } catch (error) {
        console.warn('Failed to update user profile in localStorage:', error);
      }
    }
  }

  private applyUserTheme() {
    const themePreset = this.userThemePreset();
    const customConfig = this.userThemeCustomConfig();

    if (customConfig) {
      try {
        const parsedConfig = JSON.parse(customConfig);
        this.themeConfigService.setCustomTheme(parsedConfig);
      } catch (error) {
        console.warn('Invalid custom theme config, using preset:', error);
        this.themeConfigService.setTheme(themePreset as any);
      }
    } else {
      this.themeConfigService.setTheme(themePreset as any);
    }
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
  }
}

/** Web: the tablet tab bar for students and parents only (a teacher / admin role keeps the sidenav). */
export function usesTopTabsOnWeb(auth: Pick<AuthService, 'hasRealmRole'>): boolean {
  const learner = auth.hasRealmRole('Student') || auth.hasRealmRole('Parent');
  return learner && !auth.hasRealmRole('Teacher') && !auth.hasRealmRole('Admin');
}
