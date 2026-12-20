![Astral Front: Galactic Command Key Art](assets/astral-front-banner.png)

# Astral Front: Galactic Command

Offline-first galactic strategy and real-time tactical combat game built with vanilla ES modules, HiDPI Canvas rendering, and a zero-permission Android WebView APK wrapper.

## Android APK Download & Release Notes

- **GitHub Releases:** Download the latest `AstralFront-release.apk` from the repository's **Releases** page (see [RELEASE_NOTES.md](RELEASE_NOTES.md) for the release template and installation notes).
- **Zero-Permission Offline Play:** The Android package bundles `index.html`, `css/`, `js/`, and `assets/` directly into the APK and serves them locally inside an offline WebView (`https://appassets.androidplatform.net/assets/`) with persistent local campaign saves.
- **Launcher Icon:** Packaged with a dedicated square adaptive launcher crest (`assets/astral-front-icon.png` and `app/src/main/res/drawable/ic_launcher_art.png`) rather than cropping the landscape key art banner.

## Key Assets

| Asset | Path | Purpose |
| --- | --- | --- |
| Key Art Banner (Landscape) | `assets/astral-front-banner.png` | Dimmed launch menu backdrop (`#menu`), README hero, and GitHub Release header |
| Square Crest Icon (512×512) | `assets/astral-front-icon.png` | Web favicon and square source asset for Android APK packaging |
| Android Adaptive Icon | `app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml` | Adaptive foreground (`ic_launcher_art.png` in 66dp safe zone) + `#040F21` background + `mdpi`–`xxxhdpi` raster fallbacks |

## Running Locally (Web)

Serve the repository root over any local static HTTP server (required for ES modules):

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080/index.html`.

## Building the Android APK

```bash
./gradlew :app:assembleDebug
# or for release packaging:
./gradlew :app:assembleRelease
```

The Gradle `SyncWebAssetsTask` automatically copies `index.html`, `css/`, `js/`, and `assets/` into the APK's WebView assets directory so both web and Android builds share a single source of truth.
