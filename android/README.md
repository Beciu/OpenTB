# OpenTB for Android

A small app around **GeckoView 157**, Mozilla's browser engine (the one in
Firefox), bundled so every phone runs the same current engine. It opens the
OpenTB server the user chooses; all screens come from that server, so server
updates reach the app without a new APK. A new APK is needed only when this
shell changes (name, icon, permissions, engine version).

- **First start:** asks for the home-network address, the internet address,
  or both (`SetupActivity`). Later: the web app's *Settings → About → Server
  address* (it opens `opentb-app://settings`, caught by `MainActivity`), or
  *Change server* on the "can't reach the server" screen.
- **Which address:** the home one when it answers (a 1.5 s check of
  `/api/v1/ac-reports/sharing`), otherwise the internet one; checked again
  when the network changes.
- **Links** to other sites, SMS tickets and the weather open in the phone's
  own apps. Location works (Android permission asked on first use).
- **Notifications** without Google services: the web app subscribes with an
  "opentb-app:<uuid>" endpoint; the server keeps matching notifications in
  `push_inbox`, which `PushCheck` collects every 15 minutes (WorkManager)
  and when the app opens, and shows as Android notifications.
- **Updates** (a bar above the tabs, or *Settings → App updates*): the web
  app finds a newer APK on the OpenTB server, or else a newer GitHub release
  (tag `v<version>`). `ApkDownload` downloads the APK for this processor
  type, carries on from where an earlier try stopped, and checks its
  SHA-256; `Updater` hands it to Android's installer. What's new stays shut
  until the new version is installed.
- **Home-screen icon** follows *Settings → App logo* (activity-alias
  IconA…IconD, switched by `AppIcon` when the user leaves the app).
- **Device name** for AC reports: the phone's own name, passed to the page
  in the URL #fragment (never sent to the server).
- **Version:** the same as the web app (`frontend/package.json`).
- Android 8.0 (API 26) or newer.

## APKs

| Flavor | File | Processors |
| --- | --- | --- |
| `arm64` | `OpenTB-<v>-arm64-v8a.apk` | 64-bit ARM: nearly all phones since 2017 |
| `armv7` | `OpenTB-<v>-armeabi-v7a.apk` | 32-bit ARM: older / budget phones |
| `x86_64` | `OpenTB-<v>-x86_64-test.apk` | emulators, testing only (not released) |

## Building

Only Docker is needed:

```bash
android/build.sh /path/to/signing-folder   # signed release APKs in android/dist/
android/build.sh                           # unsigned, for testing
```

The signing folder holds `opentb-release.jks` and `keystore-password.txt`.
**Keep it out of the repo and backed up**: Android installs an update over
an installed app only when both are signed with the same key.

The shell version is `shellVersion` in `app/build.gradle.kts`; the engine is
`geckoviewVersion` (latest: `maven.mozilla.org/maven2/org/mozilla/geckoview/geckoview/maven-metadata.xml`).

## Testing

`Dockerfile.emulator` gives headless Android 8.0 and Android 11 emulators
(needs KVM: run with `--privileged`). Android 11's image also runs ARM apps
through Google's ARM translation, so it can test both release APKs; Android
8.0 runs the x86_64 build.
