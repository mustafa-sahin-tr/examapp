# Student tablet app (epic #1045)

Capacitor wrap of `ui/` for iPad and Android tablets, student screens only. App id `com.mtafasahin.hedefokul`,
display name **Hedef Okul**, iPadOS 16+ (iPad only), Android 10+ (API 29).

## How it is built (#1379)

- **Angular build configuration `tablet`** (`ng build -c tablet` → `ui/dist/tablet/browser`, Capacitor `webDir`):
  client-side only (no SSR / prerender) and `fileReplacements` swaps `src/app/platform/app-target.ts` for
  `app-target.tablet.ts`.
- **API origin.** The WebView origin is `capacitor://localhost` (iOS) / `https://localhost` (Android), not the
  gateway. `apiOriginInterceptor` (last in the interceptor chain) sends `/api`, `/hub`, `/img` requests to the
  target's `apiOrigin` (the demo, `https://hedefokul.com`) and makes signed `/img/...` URLs in JSON responses
  absolute. SignalR hubs use `gatewayUrl()`. The other interceptors still see relative paths. Web builds: no-op.
- **CORS.** The gateway allows the two WebView origins (`Cors__AllowedOrigins__1/2` in
  `deploy/docker-compose.prod.yml` and `deploy/gcp/k8s/apps.yaml`); takes effect on the demo after a gateway deploy.
- **Routes.** `tabletRoutes()` (`src/app/platform/tablet-routes.ts`) keeps only `TABLET_ROUTE_PATHS` (student
  screens). Teacher / admin / parent / coach screens, registration, plans and purchases, tutoring and video
  lessons are not in the app router. `/` and unknown paths go to the dashboard.
- **Login.** Anonymous users go to the in-app entry `/tablet-login`; login is described below (#1380).
- **Icon and splash.** `ui/scripts/tablet-assets.sh` redraws every native icon / splash image from the brand
  mark (white "school" glyph on the `--brand-mark-gradient`); needs `rsvg-convert`.

## Login and session (#1380)

- **Flow.** The "Sign in" button makes `state` + PKCE S256 in the app (`src/app/platform/app-auth.ts`), keeps them in
  `localStorage` (`tablet_login_flow`, 30 min) and opens Keycloak `…/realms/exam-realm/protocol/openid-connect/auth`
  on the API origin in the system browser (`@capacitor/browser`: SFSafariViewController / Custom Tabs; no login
  inside the WebView). Keycloak redirects to **`com.mtafasahin.hedefokul:/oauth/callback`**, registered natively
  (iOS `CFBundleURLTypes` in `Info.plist`, Android intent filter in `AndroidManifest.xml`); `@capacitor/app`
  `appUrlOpen` (or the launch URL on a cold start) hands it to `TabletLoginFlowService`, which checks `state` and
  posts `/api/auth/exchange` with `redirectUri`.
- **auth-api.** A `redirectUri` in the exchange body must exactly match `Keycloak:AppRedirectUris`
  (`appsettings.json`), else 400 before Keycloak is called. The app branch returns `refreshToken` in the body and sets
  no cookie. **Students only, enforced here:** any other role gets 403 `app.studentsOnly` and its token is revoked at
  once. `POST /api/auth/app/refresh-token` and `POST /api/auth/app/logout` take the refresh token in the body (own
  per-IP limit `RateLimiting:AppToken:PermitLimit`, default 300/min: a classroom of tablets shares one IP). App logout
  revokes only that token (Keycloak `revoke`); the web logout ends all of the user's sessions and is not used.
- **Custom scheme.** Another app can register the same scheme. Mitigations: PKCE + `state` made in the app, and
  `prompt=login` so a code is never issued silently from the browser's SSO session. Claimed https links
  (Universal Links / App Links) would remove the risk; not done yet.
- **Keycloak.** The redirect URI is in the `exam-client` redirect URIs (dev `realm-export.json`, demo
  `demo-init.py`). Running Keycloaks are not re-imported: add it by hand (admin console → Clients → exam-client →
  Valid redirect URIs, or `kcadm.sh update clients/<id> -r exam-realm -s 'redirectUris=[…]'` keeping the existing
  values).
- **Session.** Scope `openid offline_access`: the refresh token is an offline token (no 30-minute SSO idle limit;
  realm offline idle timeout 30 days, offline max lifespan 60 days: after that the student logs in again). Refresh
  token rotation stays off realm-wide: turning it on would also log out web users who refresh in two tabs at once. It is stored with `@capacitor/preferences` (app sandbox; Android
  `allowBackup=false`), not in the WebView `localStorage`, which the OS may purge. At start-up the app initializer
  restores the access token from it when `localStorage` lost it; `AuthService.refreshToken()` uses the app endpoint.
- **Students only.** An account whose roles are not Student (or that also has Teacher / Admin) sees "use the
  website" with a "sign in with another account" button (the server already revoked the token). Registration stays on the web.

## Build and run

```bash
cd ui
npm run tablet:sync          # ng build -c tablet + cap sync (both platforms)
npm run tablet:ios           # … and open Xcode
npm run tablet:android       # … and open Android Studio
```

- iOS simulator from the command line (derived data outside the repo):
  `xcodebuild -project ios/App/App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=<iPad>' -derivedDataPath <tmp> CODE_SIGNING_ALLOWED=NO build`
- Android without Android Studio: the Unity Android SDK is used **read-only**
  (`ANDROID_HOME=/Applications/Unity/Hub/Editor/<version>/PlaybackEngines/AndroidPlayer/SDK`, JDK 21+), then
  `cd android && ./gradlew assembleDebug`. It ships only Build Tools 36.0.0, so `variables.gradle` pins
  `buildToolsVersion = '36.0.0'` for every module (root `build.gradle`); otherwise AGP asks for 35.0.0 and tries
  to install it into that SDK. Don't accept licences or install packages into the Unity SDK (the games use it).
  It has no emulator / system images: run on the real tablet (#1381).
- **iOS WebView mode and status bar (#1381).** iPadOS opens a WebView in *desktop* mode by default (Mac user agent,
  `env(safe-area-inset-*)` = 0): pages ran under the status bar (white strip in light mode, top bar of every page
  hidden) and wide layouts were cut on the right. `capacitor.config.ts` sets `ios.preferredContentMode: 'mobile'`
  and `@capacitor/status-bar` with `overlaysWebView: false`, so the WebView starts below the bar;
  `TabletStatusBarService` colors the bar after the app theme (`--ms-surface`, light text on dark). Android was
  not affected.
- **Navigation: top tab bar instead of the sidenav (#1381).** In the tablet app at tablet widths (≥ 769px) the
  sidenav is hidden and the top bar shows centered tabs — the bottom bar's primary items (student: Home, Tests,
  Practice, My Plan) plus **Account**. The Account page (`/account`) is an iOS-style grouped list: who is signed
  in, the menu items that are not tabs (My Target, Private Lessons, Messages, Badges, Settings — the layout
  publishes them through `AccountHubService`, so role / plan filtering stays in one place), My profile /
  subscription / notifications, app version and sign out. The Account tab is also active on those pages. The
  profile button and the global search box are hidden there. Phones keep the bottom bar. Preview it on the web with
  `localStorage['hedefokul.topTabs'] = '1'` and a reload.
- **Search (`/search`, students).** The tab bar's search button opens one search screen: tests and activities
  (`GET worksheets?search=&kind=`), All / Tests / Activities tabs with counts (All shows 5 rows per kind), one-column
  rows, recent searches on the device (`localStorage['hedefokul.recentSearches']`, only searches that found
  something). The query is in `?q=`.
- **Split test detail.** The student start view of a test / activity (`/test/:id`) is split at tablet widths:
  cover, title, stats, Start / Continue and rules in a sticky left column, the detail cards in one column on the
  right. The switch is `usesTabletLayout()` (`platform/tablet-ui.ts`), shared with the tab bar.
- **App version:** Settings → About shows the store version and build (`1.0 (2)`, `@capacitor/app`), the web shows
  the web version.
- Simulator test without the login UI: run the app's PKCE login for a demo student from a script, then
  `xcrun simctl spawn <sim> defaults write com.mtafasahin.hedefokul CapacitorStorage.hedefokul.refresh_token <token>`
  and launch; the app restores the session from that token.
- Native projects (`ui/ios`, `ui/android`) are committed; build outputs are git-ignored. Release builds, signing
  and TestFlight / Play internal testing: #1382.

## Store records and test builds (#1382)

- **Apple:** App ID `com.mtafasahin.hedefokul` (ASC API), App Store Connect app **Hedef Okul** (id 6841796689, SKU
  `hedefokul-tablet`, Turkish). TestFlight internal group **Sahip** (all builds). Signing: the portfolio's local
  "Apple Distribution" certificate + the app's App Store profile "Hedef Okul App Store" (cloud signing is not allowed for
  the API key). Upload: Release archive, then `xcodebuild -exportArchive` with `method app-store-connect`,
  `destination upload`, manual signing and the profile; `ITSAppUsesNonExemptEncryption=false` in `Info.plist`.
  Bump `CURRENT_PROJECT_VERSION` per upload. Archives go to `/Volumes/Mustafas HDD/Builds/examapp/tablet/ios/`.
- **Google Play:** app **Hedef Okul** (app id 4975754075509513043, free, tr-TR). `ui/scripts/tablet-release-android.sh`
  builds and signs the AAB with the shared Play upload key (`~/Unity/keystores`, keychain password) into
  `/Volumes/Mustafas HDD/Builds/examapp/tablet/android/`; upload with the Play Developer API (portfolio service account)
  to the `internal` track. Internal testers: the "internal tester" email list. Bump `versionCode` per upload.

## Offline sessions (#1378)

Slice 1 (backend, exam API, gateway `/api/exam/offline/*`, students only):

- **`POST offline/worksheets/{worksheetId}`** runs the normal start flow (`TestSessionService.StartTestAsync`: access,
  plan scope, plan use — same 403 / 429 responses as start-test), marks the session `IsOffline` and returns its
  package. Downloading again returns the same session. Refused with 409 `{ errorCode }`: mock exam worksheets
  (`MockExamNotOffline`), finished sessions (`NotInProgress`) and a timed session already answered online
  (`TimedSessionInProgress`: its server timer keeps running).
- **No server time limit offline.** The limit moves from `MaxDurationSeconds` (set to null, so `ExpireIfOverdue` and
  the expiry sweep never close it) to `OfflineTimeLimitSeconds`, which the package gives to the device timer.
- **`GET offline/sessions/{instanceId}/package`** — the package again: `session` (same shape as
  `test-canvas-instance`), `solveSettings`, `timeLimitSeconds`, `images` and `formatVersion`. The answer key and solutions are
  removed from every non-example question (`CorrectAnswerId`, `CorrectAnswer`, `PracticeCorrectAnswer`,
  `InteractionSolution`, choice `IsCorrect`); they come after sync from the normal result endpoint.
- **Images.** `images` lists the question (and v2), passage and choice images as signed `/img` URLs (valid 4 hours): the
  app downloads them right after the package, never at solve time. Images inside activity plans: slice 6.
- **`DELETE offline/sessions/{instanceId}`** soft-deletes a download with no answer (and no activity check) and
  deletes its self-study plan use (`{practice|self-activity}:worksheet:{id}:{userId}`), so the student gets it back;
  409 `AlreadyAnswered` otherwise. The conditional update shares the row with SaveAnswer, so a parallel answer wins.

Slice 2 (sync):

- **Only sync writes an offline session.** Online `save-answer` and the activity check answer 409 `OfflineSession`
  (checked in the same locked UPDATE as the Started check), so a timed test taken offline cannot be finished on the
  web without its limit. `end-test` and drawings stay open.
- **`POST offline/sessions/{instanceId}/sync`** `{ syncId, answers: [{ instanceQuestionId, selectedAnswerId,
  answerPayload, timeTaken }], drawings, finish, activeSeconds }`: each answer goes through the normal save path
  (grading, row lock, `AnswerSubmittedEvent`), then drawings, then `end-test` when `finish`. Response: saved count,
  rejected answers (`UnknownItem`, `InvalidAnswerPayload`, `NotInProgress`) and the session status.
- **Idempotent per `syncId`.** The `OfflineSyncs` row (unique (session, sync id)) is claimed before anything is written
  and keeps the response: a retry returns it and writes nothing; a parallel request with the same id gets 409
  `SyncInProgress`; a claim left without a response for 2 minutes (crashed request) is taken over. A new id after the
  session is finished: 409 `NotInProgress` (the app then reads the result). Duplicate item in one batch: 400.
- The device timer is not checked on the server (client time is not trusted either way).
Slice 3 (download manager, `ui/`, tablet app only):

- **Download** on the test detail (students, not for a finished session) calls `POST offline/worksheets/{id}`, then
  fetches every package image once and stores it with `@capacitor/filesystem` (`Directory.Data`) under
  `offline/u<userId>/<instanceId>/` (`package.json`, `img/<n>.<ext>`). Images are keyed by their storage path without the
  signature (`images` map in the index), so slice 4 can swap the signed URLs for local files. A failed image removes the
  half-written folder; plan refusals (403/429) go to the global entitlement dialog.
- **Index** `offline/u<userId>/index.json` lists the downloads (name, kind, question count, time limit, size, state
  `downloaded | inProgress | synced`). Per user, so a shared tablet keeps each student's downloads apart. At most
  `OFFLINE_MAX_DOWNLOADS` (20).
- **Downloads tab** (`/downloads`, top tabs, tablet app students only): list with size and state, delete. Deleting a
  `downloaded` session calls `DELETE offline/sessions/{id}` first (404/409 still delete the files; a network error keeps
  them); `inProgress` (unsent answers) cannot be deleted. A row opens the test page until offline solving (slice 4).
- Storage sits behind `OFFLINE_STORE` (`platform/offline-store.ts`), so tests use an in-memory store.
- The tablet router now also keeps `account` and `search` (tab bar targets), and the Account page lists only rows whose
  route exists in the tablet app (`isTabletRoute`).
Slice 4 (offline solve, `ui/`):

- **`offline/:testInstanceId`** opens the normal solve screen (`TestSolveCanvasComponentv3`) with route data
  `offline: true` and a route provider `TestService → OfflineTestService`. That subclass overrides only the network
  methods: the session comes from `package.json` (every signed image URL swapped for the stored file by storage key,
  local answers applied), solve settings from the package, and `saveAnswer` / `saveDrawings` / `completeTest` write
  `progress.json` (`startedAt`, `answers` and `drawings` by instance question id, `finishedAt`, `activeSeconds`).
  Writes are queued one after another.
- **Timer**: `maxDurationSeconds` = the package's `timeLimitSeconds`, remaining time from the first offline open
  (`startedAt`), so closing the app does not stop it (like online). A finished session opens as Completed and goes back.
- **State**: the first answer, drawing or finish marks the download `inProgress` (cannot be deleted); finishing also sets
  `finished` (chip "Finished, not sent"). Opening alone does not, so a never-answered download can still be cancelled.
- Leaving or finishing on the offline route goes to Downloads (`exitRoute`), not the test page. A downloaded test's
  "Continue" on its detail page and a Downloads row open the offline route.
- Not yet offline: the layout's counters (notifications, badges, assistant) fail quietly; question reports need the
  network. Cold start without network and sending are slice 5.
Slice 5a (sending, `ui/`):

- **Finished sessions are sent** with `POST offline/sessions/{id}/sync` (all local answers, drawings, `finish: true`,
  `activeSeconds`): on app start (layout, 1.5 s after), on the browser `online` event, when Downloads opens, and when a
  finished row is tapped (online → the result page; offline → "sent when you are online").
- The `syncId` is written to `progress.json` before the request and reused until a send succeeds, so a retry after a
  lost response gets the server's stored result. 409 `NotInProgress` (already closed on the server) counts as sent.
- After a send the row stays as "Sent" (`synced`): it opens the result page and stays until the student deletes it (no server call).
- Unfinished sessions are not sent yet (answers stay on the device until the student finishes).

### Slice 5b: offline start and sign-out

- **Session survives no network.** `AuthService.refreshToken()` ends the session only when the refresh is refused
  (`isRefreshRejected`: 400 / 401 / 403, or nothing to refresh with). No network (status 0), a timeout or a 5xx keeps
  the access token and the stored refresh token, so an expired access token offline does not sign the student out;
  the next request online refreshes again. Applies to the web too (a server hiccup no longer logs out).
- **Offline start.** In the tablet router `/` redirects to Downloads when `navigator.onLine` is false (the dashboard
  is all server data); online it stays the dashboard.
- **Sign-out.** `AccountHubService.logout()` (Account page and menu) first sends finished tests when online. If
  unsent work is left, or the device is offline (signing back in needs a network), a confirm dialog says so; the
  unsent files stay on the device under that account and are sent at its next sign-in.

### Server unreachable counts as offline (#1404)

- **Three states** (`ServerReachabilityService`, tablet app only; the web always says online): `online`; `noInternet`
  (`navigator.onLine === false`); `serverDown` — the device has a network but the server does not answer (`GET
  /api/exam/ping`, anonymous 204, no DB: status 0, timeout 4 s, 502/503/504/520–530).
- **Detection:** passive — `serverReachabilityInterceptor` (before `apiOriginInterceptor`) marks `serverDown` when a
  gateway call gets no answer and `online` when one is answered; active — a ping on start, on `online`, on "Try again",
  and every 20 s while not online.
- **Start:** `/` runs `tabletStartGuard`: ping, then Downloads unless online (replaces the `navigator.onLine` redirect).
- **Bar** (`app-connection-bar`, layout, not on solve pages): "You have no internet connection" (wifi_off) or "Hedef
  Okul cannot be reached right now" (cloud_off) + "Try again"; both say downloaded tests keep working, and link to
  Downloads when elsewhere.
- **Back online** (`onBackOnline`) sends finished offline tests (it replaced the layout's `online` listener). Sign-out
  asks with a ping, so a server outage also gets the "signing back in needs a connection" confirm.

### Slice 6: activities offline

- **Route.** `/offline-activity/:testInstanceId` runs the activity player (`ActivityPlayerComponent`) with the same
  route-level `OfflineTestService`; `offlineSolveRoute(item)` picks it for an activity download (Downloads, test
  detail), and the test solver / player hand over to each other's offline route when the kind does not match.
- **No check or solutions offline.** Grading is on the server and the package has no key, so the check panel
  (`offline` input) shows an info note and only "Finish", open without a check; the blank-item warning drops "you can
  still check". "Back" and finishing go to Downloads; no next-activity or progress calls on the device.
- **Sync checks it once (exam API).** An activity ends only after one check (#573). On a finishing sync of an
  activity with `CheckCount = 0`, `OfflineSessionService` calls `ITestSessionService.CheckOfflineActivityAsync`: one
  check over every item's saved answer (same grading, first-check summary, lock; allowed only on the offline session),
  then `EndTest` — so the result page, teacher tracking and `ActivityCompletedEvent` match an online solve. The online
  check endpoint still answers 409 for an offline session.
- **Unclosed finish is not "Sent".** If a finishing sync comes back with status `Started` (the server could not end
  it), the app keeps the row unsent and drops its `syncId`, so the next try is a fresh sync.
- Activity images are the item (question) images already in the package; plans carry no image URLs.

## Home screen widgets (#1452, iOS)

- **Extension** `ui/ios/App/HedefOkulWidget` (target `HedefOkulWidget`, bundle `com.mtafasahin.hedefokul.widget`, embedded in the app):
  Today (small, medium), Streak (small), My progress (medium, large). SwiftUI, light theme colours of the app, Turkish with English
  when the app language is English. Tapping opens `com.mtafasahin.hedefokul://open/<today|progress>`; `TabletLoginFlowService` routes
  known paths only (`widgetLinkPath`), also on cold start after the session is restored.
- **Data**: the web app builds a JSON snapshot (`platform/widget-snapshot.ts`) — Today publishes the list's next item and counts plus the
  weekly streak, the progress map publishes the topics that moved and the focus card. `WidgetSnapshotService` merges the parts with the
  last snapshot (localStorage) and calls the app's own plugin `WidgetBridge` (`App/WidgetBridgePlugin.swift`, registered by
  `MainViewController`), which writes it into a shared keychain access group (`Shared/WidgetSnapshotStore.swift`, group
  `$(AppIdentifierPrefix)com.mtafasahin.hedefokul.widgetshare`, read from the `WidgetKeychainGroup` Info.plist key, accessible after
  first unlock) and reloads the timelines. Capacitor Preferences cannot be used (always the app's standard defaults), and an App Group
  needs a manual developer-portal step (no ASC API for it); a keychain group needs no registration and the team's wildcard
  development profile covers it.
  The widget refreshes every 30 minutes on its own; it shows "open the app" until the first snapshot and after sign-out (`clear`).
- **Signing**: both targets carry the `keychain-access-groups` entitlement only. Development builds sign with the team's wildcard profile
  (`-allowProvisioningUpdates DEVELOPMENT_TEAM=38FN3NX7M8`). For TestFlight the widget needs its own App Store profile for
  `com.mtafasahin.hedefokul.widget` (register the bundle id through the ASC API first).
- **Android**: parked (owner, 2026-12-14); the Java widgets are on branch `feat/android-widget`.
- **Refresh on open (#1462)**: `WidgetRefreshService` (app initializer) refreshes on sign-in / session restore and whenever the app
  returns to the foreground (`appStateChange`, at most once a minute): it loads the Today sources (`TodayDataService`, shared with the
  Today screen), the weekly streak and, with the `analytics` feature, the progress map, and publishes the snapshot. Failures keep the
  last snapshot.

## Study reminder (#1462)

- Local notifications (`@capacitor/local-notifications`), no server push. Account page → Reminders: a switch (off by default) and a
  time (default 19:00). Turning it on asks for permission; refused → the switch goes back off with a note on where to allow it.
- The setting is per device (localStorage `hedefokul.studyReminder`). `StudyReminderService` schedules the next 7 days at that time
  (ids `146200…146206`, cancelled and rescheduled on every refresh and every Today screen load). Today's text names the open count
  and the next item; when the Today list is empty or all done, today's reminder is skipped; later days get a generic text.
- Tapping a reminder opens `/today`. Sign-out cancels the reminders (the setting stays). Students only; Android untested (parked).
