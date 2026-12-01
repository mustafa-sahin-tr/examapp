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
- **Login.** Anonymous users go to the in-app entry `/tablet-login`; the real login (system browser + deep
  link) is #1380. Logout clears the session through `AuthService.logout()`.
- **Icon and splash.** `ui/scripts/tablet-assets.sh` redraws every native icon / splash image from the brand
  mark (white "school" glyph on the `--brand-mark-gradient`); needs `rsvg-convert`.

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
- Native projects (`ui/ios`, `ui/android`) are committed; build outputs are git-ignored. Release builds, signing
  and TestFlight / Play internal testing: #1382.
