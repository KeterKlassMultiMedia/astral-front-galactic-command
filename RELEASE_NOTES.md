![Astral Front: Galactic Command](assets/astral-front-banner.png)

# Astral Front: Galactic Command — Android APK Release Notes

Command interstellar fleets, secure contested star systems, and drop directly into real-time orbital and planetary engagements — completely offline on Android and desktop browsers.

## Download & Sideload (Android APK)

1. Download the `astral-front-apk` artifact (`app-debug.apk`) from the latest **Build Astral Front Debug APK** GitHub Actions run (or the signed release APK from the GitHub Releases **Assets** section once release signing is configured).
2. Open the `.apk` file on your Android device (Android 7.0 / API 24 or newer) and allow installation from your browser or file manager if prompted.
3. Launch **Astral Front** from your home screen.

> **Testing vs. Release Signing:** The CI workflow's `./gradlew assembleDebug` build is debug-signed for sideloading and device QA prior to release signing.

## Packaging Highlights

- **Launch Presentation:** Full-bleed dimmed key art banner (`assets/astral-front-banner.png`) behind `#menu` with preserved button contrast and notch/gesture safe-area padding.
- **Dedicated Square Launcher Icon:** Custom forged crest (`assets/astral-front-icon.png`) generated into `android/app/src/main/res/mipmap-*` densities instead of cropping the wide banner (see [assets/ICONS.md](assets/ICONS.md)).
- **Offline Runtime:** All HTML, CSS, ES modules, Canvas rendering, Web Audio SFX, and namespaced local saves (`kkmm.astral_front.campaign.v3`) run locally with zero external network dependencies.
