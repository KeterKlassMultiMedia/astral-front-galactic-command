![Astral Front: Galactic Command Key Art](assets/astral-front-banner.png)

# Astral Front: Galactic Command

Offline-first galactic strategy and real-time tactical combat game built with vanilla ES modules, HiDPI Canvas rendering, and Android APK packaging.

## Android APK Build & Download

- **Automated GitHub Actions Build (`.github/workflows/build-apk.yml`):** Triggers on `workflow_dispatch` and pushes to `main` touching `index.html`, `css/**`, `js/**`, `assets/**`, or the workflow file. It stages the static bundle into `www/`, wraps it with Capacitor Android (`com.keterklass.astralfront` / `Astral Front`) on Node 20 + Java 17, runs `./gradlew assembleDebug`, and publishes `android/app/build/outputs/apk/debug/app-debug.apk` as the **`astral-front-apk`** workflow artifact.
- **Sideloading & Testing Note:** `assembleDebug` produces a debug-signed APK intended for **sideloading and testing prior to release signing**. For production distribution or Google Play uploads, configure a release keystore and run `assembleRelease` / `bundleRelease` (see [RELEASE_NOTES.md](RELEASE_NOTES.md)).
- **Launcher Icon Packaging:** Uses the dedicated square crest asset (`assets/astral-front-icon.png`) to populate `android/app/src/main/res/mipmap-*` rather than cropping the landscape key art banner directly (see [assets/ICONS.md](assets/ICONS.md)).

## Key Assets

| Asset | Path | Purpose |
| --- | --- | --- |
| Key Art Banner (Landscape) | `assets/astral-front-banner.png` | Dimmed `#menu` launch backdrop, README hero, and release banner |
| Square Crest Icon (512×512) | `assets/astral-front-icon.png` | Web favicon and square source for `mipmap-*` APK launcher icons |
| Icon Packaging Guide | `assets/ICONS.md` | Density generator commands (`mdpi`–`xxxhdpi`) for `android/app/src/main/res/mipmap-*` |

## Running Locally (Web)

Serve the repository root over any local static HTTP server (required for ES modules):

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080/index.html`.
