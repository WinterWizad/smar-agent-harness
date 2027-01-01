# Android APK builds in GitHub Actions

The release APK is built on GitHub's runners instead of a local machine:
`.github/workflows/android-apk.yml`. Runs are free because the repository is
public, and a full build takes ~16 minutes (a local Windows build takes ~54).

## Run it

- Manual: `gh workflow run android-apk.yml` (or Actions > android-apk > Run workflow)
- Automatically on tags: push `v*` to build that tag

The finished `app-release.apk` is uploaded as the `smar-release-apk` artifact
on the run page (kept 30 days): Actions > run > Artifacts.

## What the job does

1. `npm ci` in `mobile/`
2. Installs the Android SDK packages the app compiles against (platform 37,
   build-tools 37.0.0, NDK 27.1, CMake 3.22.1)
3. `npx expo prebuild --platform android --no-install` - `android/` is
   gitignored, so Expo regenerates it from `app.json`
4. `node scripts/ci-sign-android.mjs android` - patches the generated project
   to sign the release build with the SMAR release key
5. `./gradlew assembleRelease`
6. Uploads the APK artifact

## Signing (read this before losing the key)

Expo's template signs release builds with a throwaway debug key. Every build
would then be a different signature and Android would refuse to upgrade the
installed app. The workflow instead uses a stable release keystore:

- Keystore: `C:\Users\prajw\.config\opencode\smar-signing\smar-release.keystore`
  on the user's machine (alias `smar-release`, password in
  `credentials.txt` next to it) - **back this up**; losing it means the app
  can never be updated in place again.
- Certificate SHA-256:
  `49:DB:99:6A:FA:57:4B:42:05:E9:F5:F4:D5:BD:16:D9:4E:5D:B9:C6:7E:2A:6C:34:0A:33:3A:66:7B:5C:C3:41`
- GitHub secrets (Settings > Secrets and variables > Actions):
  `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
  `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`

## Install on the phone

```powershell
gh run download <run-id> -n smar-release-apk -D C:\Users\prajw\AppData\Local\Temp\opencode\ci-apk
adb install -r C:\Users\prajw\AppData\Local\Temp\opencode\ci-apk\app-release.apk
```

The first install over an app signed with the old debug key needs an
uninstall first (`adb uninstall com.smar.harness`), which deletes the app's
data. After that, every CI build upgrades in place.

## Fast JS/TS iteration (Expo Dev Client)

Currently `android-apk.yml` always runs `./gradlew assembleRelease`, which
freezes the TypeScript/JS bundle inside the APK. For fast UI/prompt/service
iteration without waiting ~16 minutes per edit:

1. **Build a dev-client APK once on CI:** Add an `assembleDebug` build-type
   option to `.github/workflows/android-apk.yml` (keep `signing=debug` using
   `signing/debug.keystore` so `adb install -r` upgrades in place without
   wiping app data). `expo-dev-client` is already in `mobile/package.json`.
2. **Stream JS edits over USB in ~2 seconds:**
   ```powershell
   adb reverse tcp:8081 tcp:8081
   cd mobile
   npm run start:dev
   ```
3. **When a full CI APK rebuild is still required:** Any change to Kotlin/native
   code (`engine/`, `mobile/android/`), native packages in `mobile/package.json`,
   or building the final standalone QA/release APK.
