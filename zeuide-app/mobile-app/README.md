# ZeuIDE Mobile

The iOS and Android apps are mobile clients for a running ZeuIDE browser server. The server remains responsible for workspaces, terminals, extensions, AI providers, and running project commands; the phone does not execute those server processes locally.

## Build

```sh
yarn install
yarn build:mobile
yarn mobile:add:android
yarn mobile:add:ios
yarn mobile:sync
```

Open `android/` in Android Studio or `ios/App/App.xcodeproj` in Xcode to run on a device or simulator. Android builds need Android Studio and an Android SDK. iOS device builds need Xcode and an Apple signing team.

## Connect a device

Start ZeuIDE's browser server on a machine that the device can reach, and enter its HTTPS address in the mobile app. For a development server, put it behind a TLS enabled reverse proxy with authentication before making it reachable from another device. Do not expose an unauthenticated Theia server to the public internet. The native WebView permits navigation to the user-entered ZeuIDE server; the connector itself is served locally by the app.

The browser server's default development command binds to `127.0.0.1`, so it is only available on the same machine. Connecting from a phone requires a separately configured, protected server endpoint.
