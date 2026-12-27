# Lightweight Android development

The Android app uses the shared React frontend and Capacitor 7. Android Studio,
an emulator, NDK and CMake are not needed for this project's command-line build.

## This Mac

Prepared on 2026-10-26 for Apple silicon:

| Component | Version |
| --- | --- |
| Java | Temurin JDK 21.0.13 |
| Gradle wrapper | 8.11.1, binary distribution |
| Android SDK Platform | API 35 |
| Android SDK Build Tools | 34.0.0, the default for AGP 8.7 |
| Android Platform Tools | 37.0.1 |
| Android command-line tools | 22.0 |

SDK location: `~/Library/Android/sdk`.
JDK location: `~/Library/Java/JavaVirtualMachines/temurin-21.jdk`.
The ignored `frontend/android/local.properties` points to the local SDK.

Start a fresh terminal with:

```sh
source "$HOME/.config/opengym/android-env.sh"
java -version
adb version
```

The environment file is local to this Mac; no shell startup files were changed.
Installation archives and logs are in `~/Library/Caches/opengym-android-setup`.
JDK, Gradle and command-line archives were checked with their published SHA-256
values. SDK package archives were checked against Google's repository checksums.
No emulator system image or additional phone OS was downloaded.

## Build

From the repository root:

```sh
source "$HOME/.config/opengym/android-env.sh"
cd frontend
VITE_MOBILE=1 npm run build
node ../scripts/catalogue/stage-media.mjs dist
npx --no-install cap sync android
cd android
./gradlew --no-daemon assembleDebug
```

The debug APK is `frontend/android/app/build/outputs/apk/debug/app-debug.apk`.
Its application ID ends in `.test`, so it can coexist with the release app.
Building does not install it on a phone. A release update needs the appropriate
signing key; the debug key does not replace a release signature.

If Gradle needs network access through this Mac's existing local proxy, set this
for the build command:

```sh
export GRADLE_OPTS="${GRADLE_OPTS:-} -Dhttps.proxyHost=127.0.0.1 -Dhttps.proxyPort=7890 -Dhttp.proxyHost=127.0.0.1 -Dhttp.proxyPort=7890"
```

After dependencies have been cached, `./gradlew --offline assembleDebug` avoids
network requests. New dependencies or build variants can require more downloads.

An Android 17 phone can test this app built with SDK 35. Adopting Android 17 APIs
and target behaviors is a separate SDK/toolchain upgrade.

## Home and sleep-detail health sync

- Native iOS: HealthKit panel.
- iPhone browser: Shortcuts panel.
- Android native app and other browsers: no Apple Health panel or pending-status request.

Android's existing Health Connect integration in Settings writes workouts and
weight. Reading sleep, heart rate and HRV is separate future work.

## Android updates for this fork

Build 30 is the first client for the `bitA23187/opengym-agent` release feed.
Install it once as a signed APK. Older clients still check the upstream repository.
Keep the exact signed APK for each build. Never reuse a version code, even when
the display version is unchanged.

Settings → About & updates shows the installed Android version and build.
As of build 31, Check for updates reads a static Cloudflare Pages manifest first. If it is unavailable or invalid, the client queries GitHub directly. Automatic checks run on entering or
resuming the idle Home screen, at most once every 24 hours after success. An
active workout, timer, or open sheet delays the check. A failed automatic check
can retry after 15 minutes. Skipping a build affects automatic prompts on that
device only. Checking sends no workout records or account credentials to GitHub.

### Prepare and publish

Use JDK 21, Python 3.9+, Android Build Tools and the authenticated GitHub CLI.
Build the mobile assets and copy them to Android as above. Run
`./gradlew :app:testReleaseUnitTest :app:assembleRelease` in `frontend/android`.
Align and sign the release with the existing installation's signing key.
The updater expects package `ch.duartesantos.opengym` and an increasing
`versionCode`. The separate `.test` application cannot install this channel.

Run from the repository root with a new output directory for each invocation.

```sh
# Local rehearsal with one or more previous signed APKs
python3 scripts/android/release.py signed.apk artifacts/android/rehearsal --base previous.apk
# Preview with up to three published Android bases, without publishing
python3 scripts/android/release.py signed.apk artifacts/android/preview --github
```

The script prints the expected tag (for example `android-v1.4.5-30`), file
sizes and hashes. Before publishing, check the target account, repository and
source revision, and push the corresponding reviewed tag. The following command
publishes a public release under that existing tag. Use a plain-text notes file
for the in-app changelog.

```sh
python3 scripts/android/release.py signed.apk artifacts/android/publish --publish notes.txt
```

The command downloads up to three previous Android releases and prepares a
direct patch from each. It verifies the APK signatures, runs the Android Java
patch reader on each smaller patch and compares its output byte for byte with
the signed target before calling `gh release create`. The initial release has
only the full APK. For a locally distributed initial build, publish that same
signed file so the next release can generate its patch.

Build 31 and later use `https://opengym-agent-updates.pages.dev/update.json`.
After creating a GitHub release, `--publish` regenerates the static manifest
from the newest stable Android release and deploys it with Wrangler Pages
Direct Upload (Wrangler 4 on PATH, signed in to the project account).
No Pages Functions are used. Only metadata and static headers go to Pages.
For a manual release or to retry a failed Pages step, run
`python3 scripts/android/update_feed.py` without recreating the tag or release.
Verify the live JSON tag, size and SHA-256 against GitHub.
The public GitHub API supplies the asset sizes, SHA-256 digests and download
URLs. The client scans the latest 100 releases for stable Android tags,
ignoring drafts, prereleases, older date-based tags and source releases.
Build 31, for example, serves `openGym-v31.apk` and optionally
`openGym-v30-to-v31.patch`. Each OGD1 patch contains the old APK digest and
a gzip-compressed stream of literal data and copy ranges. Allow space for the
patch, reconstructed APK and Android installer staging. The client verifies
the patch and base, then checks the final APK digest, package, version code
and signing certificate. A failed patch requires confirmation before the full
APK is downloaded. Temporary files stay in app cache until cleanup.

### Device acceptance

On a test device install the initial signed APK. Check for a newer published
build in Settings, deny and then grant permission to install from openGym.
Confirm the displayed download size, system installation prompt, new version
code and retained workouts. Repeat with a missing patch and a different base
APK of the same build, checking that the full download requires consent.
Verify the manual check still works after skipping a build or disabling
automatic checks.
