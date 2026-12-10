# Dependency review — 2026-09-19

Expo SDK 57.0.24 is the stable npm release used for this foundation. `expo install` selected the matching React/React Native/native package versions; `expo install --check` passes. Package versions are locked by package-lock.json.

**Upgraded to Expo SDK 58 on 2026-12-10** (expo 58.1.2, React Native 0.88.2, React 19.3.0), with `expo install --fix`; `expo install --check` and `expo-doctor` pass. What the upgrade changed in the app:

- expo-file-system: `File.write()` and `FileHandle.readBytes()` are now asynchronous and are awaited (ocr.tsx, receipts.tsx, storage.ts, workspace.ts).
- React Native 0.88 removed `StatusBar.setTranslucent` and `StatusBar.setBackgroundColor`; the Expo Go status-bar workaround in app/_layout.tsx is gone.
- expo-router: a custom tab bar receives `navigateToTab(routeKey)` instead of `navigation`.
- `expo-modules-core` is no longer importable from the app; `requireNativeView`, `requireOptionalNativeModule` and `EventSubscription` come from `expo`.
- `npm install` needed `--legacy-peer-deps` once, to drop the `@expo/ui` 57 copy that expo-router 57 had pulled in; expo-router 58 makes it an optional peer and the app does not use it. A plain `npm install` resolves cleanly afterwards.

Sources reviewed:
- https://expo.dev/changelog/sdk-58
- https://expo.dev/changelog/sdk-57
- https://docs.expo.dev/versions/latest/sdk/filesystem/
- https://docs.expo.dev/versions/latest/sdk/imagepicker/
- https://docs.expo.dev/versions/latest/sdk/print/ (research only; not installed)

Expo packages are maintained in the Expo project and support Android. React Native, Expo, AsyncStorage, Gesture Handler, Reanimated, Worklets and the installed icon wrapper use MIT licensing (verify notices during release packaging). The app uses existing supplied icon artwork; its distribution rights must be owned by the publisher.

`npm audit --omit=dev` currently reports 15 moderate findings, no high or critical findings. The dependency paths include decode-uri-component through query-string/Expo Router, and uuid through xcode/Expo build tooling. npm proposes incompatible SDK downgrades as fixes; those were not applied. Resolve and re-evaluate before release. Do not use `npm audit fix --force` without checking SDK compatibility.

Expo Go only opens the SDK it was built for: this project needs Expo Go 58. Foundation modules are available in matching Expo Go; a development build is the intended production development environment. Future native scanner/OCR/PDF engines need separate Android support, maintenance and licensing reviews before installation.


## Advanced workflow update

The local Android engine now uses Tesseract4Android 4.9.0, AndroidX ExifInterface 1.4.1, and a bundled English tessdata_fast 4.1.0 model. It avoids network-dependent OCR and analytics SDKs. Android tests use AndroidX Test Runner 1.7.0 and JUnit extension 1.3.0. See ADVANCED-FEATURES.md for upstream sources, licenses and model hash; VERIFICATION.md records native compile/test results. expo-system-ui was added using Expo version matching, and react-dom is pinned to 19.2.3 to match React and avoid npm resolving an incompatible optional peer. The earlier audit result is historical; reassess dependencies before release.


## Crop editor update

`react-native-svg` 15.15.4 (MIT, Software Mansion) was added with `expo install` for the crop overlay: it draws the even-odd dim mask and the quad outline as animated paths. `expo install --check` reports compatible versions. It contains native code, so the Android development build must be rebuilt after pulling this change; a Metro reload alone is not enough.

The crop gestures use the already-installed `react-native-gesture-handler` and `react-native-reanimated`/`react-native-worklets`. `babel-preset-expo` adds `react-native-worklets/plugin` automatically when the package is present, which is what compiles the shared crop geometry into worklets; this was verified by running the preset over the source and counting the generated worklets rather than assuming it. Rotation uses the already-installed `expo-image-manipulator`. No new dependency was added for either.


## Advertising

`react-native-google-mobile-ads` 17.1.0 (Google Mobile Ads SDK with the User
Messaging Platform) is the only third-party SDK that contacts a server. It is
loaded through a guarded require so Expo Go, which lacks the native module,
still runs the app without ads. The config plugin writes the AdMob app id and
`DELAY_APP_MEASUREMENT_INIT` into the manifest; the SDK's own manifest merges
`com.google.android.gms.permission.AD_ID`, which is why the Play Console
Advertising ID declaration must now say yes. Native and rewarded-interstitial
units are intentionally unused.

The library is configured twice on purpose: the Expo config plugin props
(`androidAppId`, `delayAppMeasurementInit`, ...) write the manifest, and the
root-level `react-native-google-mobile-ads` key in app.json feeds the library's
own Gradle script and runtime BuildConfig. In 17.1.0 that Gradle script has a
typo in its "key absent" branch (it sets `googleAdsJson` instead of
`googleMobileAdsJson`), so a build without the root key fails with "Cannot get
property 'googleMobileAdsJson'". Keep both in sync.
Expo prints `Ignoring extra key in Expo config: "react-native-google-mobile-ads"` for that root key; this is expected and harmless, because Expo does not use it while the library's Gradle script does.

## OCR and native build update

No new runtime dependency was added for the OCR work: page preparation uses the Leptonica wrappers (`AdaptiveMap`, `Binarize`, `Skew`, `Rotate`, `Scale`, `Convert`) already shipped inside Tesseract4Android 4.9.0.

`com.google.guava:guava:33.3.1-android` was added as **compileOnly**. CameraX exposes `ListenableFuture`, but Gradle resolves `com.google.guava:listenablefuture` to the marker artifact `9999.0-empty-to-avoid-conflict-with-guava`, which contains no classes, and the Expo module plugin's consistent resolution pins the compile classpath to that same empty jar. Without this the module does not compile. Guava is already on the app's runtime classpath at the same version, so nothing extra is packaged and the APK does not grow.
