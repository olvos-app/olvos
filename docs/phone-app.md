# Phone app

Olvos as an app on Android and iPhone: the same screens as in the browser, talking only to **your own server**. The app
holds the screens; your server holds your data.

It is early, and not in an app store. On Android you can download it or build it; on iPhone you build it. Without
installing anything, you can also open your server in the phone's browser and add it to the home screen.

## What you need

- A phone with Android 10 or newer, or an iPhone with iOS 16.4 or newer.
- An Olvos server with sign-in on (`OLVOS_PASSWORD`), reachable from the phone. See
  [self-hosting](self-hosting.md#use-it-from-other-devices).
- To build for Android: Node 24 or newer, Java 21 to 25 and the Android SDK with platform 37. Android Studio comes
  with a Java that works and installs the SDK.
- To build for iPhone: Node 24 or newer, and Xcode on a Mac.

## Download it for Android

On your phone, open the [latest release](https://github.com/olvos-app/olvos/releases/latest), download the file ending
in `.apk` and open it. Android asks once whether your browser may install apps. If a release has no `.apk`, build it as
below.

Updates install over the app and keep your sign-in. Olvos doesn't update itself: download the newer file when you want
it. A copy you built yourself has another signature, so remove it first.

## Build it for Android

```sh
npm ci
npm --prefix mobile ci
JAVA_HOME=/path/to/jdk ANDROID_HOME=/path/to/android/sdk npm run app:android
```

Set `JAVA_HOME` when the system's own Java is newer than 25 (on a Mac with Android Studio:
`/Applications/Android Studio.app/Contents/jbr/Contents/Home`).

The APK is written to `mobile/android/app/build/outputs/apk/debug/app-debug.apk`. Install it with
`adb install -r <that file>`, or copy it to the phone and open it.

This is a debug build, signed with your machine's debug key. A build to hand to other people needs a signing key of your
own: a PKCS12 file whose key is named `olvos`. Put its path in `OLVOS_ANDROID_KEYSTORE` and its password in
`OLVOS_ANDROID_KEYSTORE_PASSWORD`, then run `npm run app:android:release`. Keep the key out of the repository and never
share it.

`npm run app:web` alone rebuilds the screens into both phone projects without building either app.

## Build it for iPhone

```sh
npm ci
npm --prefix mobile ci
npm run app:ios
```

That builds the app for the iOS simulator (into `mobile/ios/DerivedData`). To try it there:

```sh
xcrun simctl boot "iPhone 17e"   # any simulator from `xcrun simctl list devices`
xcrun simctl install booted mobile/ios/DerivedData/Build/Products/Debug-iphonesimulator/App.app
xcrun simctl launch booted app.olvos.mobile
```

To put it on your own iPhone, open `mobile/ios/App/App.xcodeproj` in Xcode, choose your Apple account under
**Signing & Capabilities**, pick the phone and press Run. With a free Apple account the app stops opening after seven
days until you run it from Xcode again; a paid developer account signs it for a year.

## Use it

1. Open the app and enter your server's address, the one you open in a browser. `https://` is assumed.
2. Sign in with your password (and your authenticator code, if the server asks for one).

The phone stays signed in for 90 days from its last use. **Settings → Security** on any device lists the phone and
signs it out, which is what to do if it is lost. "Use another server" on the sign-in screen forgets the server and
the session.

**Settings → Security → Lock the app** asks for your fingerprint, face or phone passcode when the app opens, or comes
back after half a minute away.

- **Files.** Exports, backups and recovery codes go to **Downloads** on Android. An iPhone asks where to save them
  (**Save to Files**).
- **Receipts.** **Read a receipt** (Cash flow → Add a payment) opens the camera. On Android the picture
  taken this way stays in the app's own folder until the app next starts, then it is deleted.
- **Bank approval.** A bank that asks you to approve access on its own site opens in the phone's browser. Approve there,
  then switch back to the app: it reads the result and carries on.

## How it talks to your server

- The app's screens load from the app itself, so the server sees their requests as coming from another address. The
  server answers them only when sign-in is on, and only with the session token the app received at sign-in. A server
  with sign-in off tells the app that and nothing else, and the app asks you to turn it on.
- The token is kept in the app's own storage on the phone, private to the app. On Android it is excluded from cloud
  backups and device transfers; on an iPhone, from iCloud and computer backups. It is not held in the hardware keystore,
  so the app lock guards the screens, not the stored token.
- For a server on your home network or on Tailscale, the phone asks once whether the app may reach nearby devices
  (Android 17 and later) or your local network (iPhone). If you refuse, the app can't connect; allow it in the phone's
  settings for Olvos.
- An `http://` address is accepted, with a warning, for a server on your home network. Anyone on that network can read what you send over it, your password included. Use
  `https://` anywhere else.

## What doesn't work

- **Single sign-on.** The app signs in with a password only.
- **Asking by voice.** Type, or use the microphone on the phone's own keyboard.
- **Live prices** on a coin's page in Markets. The app shows the delayed price.
- **Notifications** from the app itself. Alerts can reach your phone by
  [ntfy, email or Signal](self-hosting.md#alert-delivery-optional).
- **A home-screen widget.**

## What's in it

The Android project is in `mobile/android` and the iPhone project in `mobile/ios`, both generated by
[Capacitor](https://capacitorjs.com) (MIT). The Android app also includes AndroidX libraries (Apache-2.0). The screens are the web app
built with `VITE_APP=1` (`src/lib/server.ts`), which turns on what only the app needs (the address screen, the token,
the app lock and Android's Back button) and leaves out what doesn't work there. Their licences are in
[mobile/THIRD_PARTY_NOTICES.md](../mobile/THIRD_PARTY_NOTICES.md), packaged inside the app with the web app's own
notices.
