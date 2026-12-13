// Expo config. Static values live in the object below; the two platform security
// settings at the bottom are derived from EXPO_PUBLIC_API_URL at build time:
//   https://...  -> only encrypted traffic is allowed (production)
//   http://...   -> plain http is allowed, for demos against a laptop on the same Wi-Fi
// Keep this default the same as API_URL in src/lib/api.ts.
const API_URL = process.env.EXPO_PUBLIC_API_URL || 'https://app.astropower24.com/api';
const PLAIN_HTTP = API_URL.startsWith('http://');
const fs = require('fs');
const googleServices = process.env.GOOGLE_SERVICES_JSON || './google-services.json';

const config = {
  "name": "AstroPower24",
  "slug": "astropower24",
  "version": "1.1.3",
  "orientation": "portrait",
  "icon": "./assets/images/icon.png",
  "scheme": "astropower24",
  "userInterfaceStyle": "light",
  "ios": {
    "bundleIdentifier": "com.astropower24.app",
    "appleTeamId": "45X45NLCD3"
  },
  "android": {
    "versionCode": 6,
    "adaptiveIcon": {
      "backgroundColor": "#FBF7EF",
      "foregroundImage": "./assets/images/android-icon-foreground.png",
      "backgroundImage": "./assets/images/android-icon-background.png",
      "monochromeImage": "./assets/images/android-icon-monochrome.png"
    },
    "predictiveBackGestureEnabled": false,
    "package": "com.astropower24.app"
  },
  "web": {
    "output": "single",
    "favicon": "./assets/images/favicon.png"
  },
  "plugins": [
    "expo-router",
    [
      "expo-splash-screen",
      {
        "backgroundColor": "#FBF7EF",
        "image": "./assets/images/splash-icon.png",
        "imageWidth": 160
      }
    ],
    "expo-secure-store"
  ],
  "experiments": {
    "typedRoutes": true,
    "reactCompiler": true
  }
};

module.exports = {
  expo: {
    ...config,
    android: {
      ...config.android,
      ...(fs.existsSync(googleServices) ? { googleServicesFile: googleServices } : {}),
      // Not used by the app; Google Play asks apps to justify storage, photo and draw-over-apps permissions, so they are removed.
      // ID documents are picked with the system file picker, which needs no permission.
      blockedPermissions: ['android.permission.CAMERA', 'android.permission.SYSTEM_ALERT_WINDOW',
        'android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE',
        'android.permission.READ_MEDIA_IMAGES', 'android.permission.READ_MEDIA_VIDEO'],
      allowBackup: false, // keep the session token and app data out of Google cloud / adb backups
    },
    ios: {
      ...config.ios,
      infoPlist: {
        // voip: PushKit wakes the app for incoming consultation calls, shown with CallKit (modules/ap24-call-service).
        UIBackgroundModes: ['audio', 'remote-notification', 'voip'],
        // App Transport Security: block plain http unless this is a local-network demo build.
        NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: PLAIN_HTTP },
      },
    },
    // EAS project id (expo.dev project @sushalt/astropower24); enables EAS Build and push notifications.
    // EAS_PROJECT_ID overrides it, e.g. to build under a different Expo account.
    extra: { ...config.extra, eas: { projectId: process.env.EAS_PROJECT_ID || '6dc39727-e0c0-4ac7-9153-2a0bb5f0a86f' } },
    plugins: [
      ...config.plugins,
      ['expo-notifications', { color: '#3A1670' }],
      ['@livekit/react-native-expo-plugin', { android: { audioType: 'communication' } }],
      ['@config-plugins/react-native-webrtc', { microphonePermission: 'Allow AstroPower24 to use your microphone for voice consultations.' }],
      ['expo-build-properties', {
        android: {
          usesCleartextTraffic: PLAIN_HTTP,
          // R8: shrinks and obfuscates the Java/Kotlin code and drops unused resources in release builds.
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          // WebRTC's Chromium class-loader hook is unused by this SDK; its generated
          // bridge is absent from android-prefixed 150.7871.04 (R8's exact suggested rule).
          extraProguardRules: '-dontwarn livekit.org.jni_zero.JniZeroJni',
        },
      }],
      './plugins/with-cert-pinning',
    ],
  },
};
