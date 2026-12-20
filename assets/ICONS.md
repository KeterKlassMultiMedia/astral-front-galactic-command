# Astral Front — Art & Launcher Icon Packaging Guide

Do **not** crop the wide landscape key art banner (`assets/astral-front-banner.png`) directly into Android launcher icons. Use the dedicated square crest asset (`assets/astral-front-icon.png`) for all icon densities.

## Source Assets

| File | Dimensions | Usage |
| --- | --- | --- |
| `assets/astral-front-banner.png` | Landscape (315×250) | Dimmed `#menu` backdrop (`css/style.css`), `README.md`, and GitHub Release header |
| `assets/astral-front-icon.png` | Square (512×512 PNG) | Web favicon (`index.html`) and source image for `mipmap-*` Android launcher icons |

## Generating `android/app/src/main/res/mipmap-*` Launcher Icons

The GitHub Actions workflow (`.github/workflows/build-apk.yml`) automatically generates square, round, and adaptive foreground bitmaps from `assets/astral-front-icon.png` on every build. To regenerate them locally for a Capacitor `android/` checkout using ImageMagick:

```bash
SRC="assets/astral-front-icon.png"
BASE="android/app/src/main/res"

for spec in mdpi:48:108 hdpi:72:162 xhdpi:96:216 xxhdpi:144:324 xxxhdpi:192:432; do
  IFS=':' read -r density size fg_size <<< "$spec"
  dir="$BASE/mipmap-$density"
  mkdir -p "$dir"
  convert "$SRC" -resize "${size}x${size}!" "PNG32:$dir/ic_launcher.png"
  radius=$((size / 2))
  convert "$SRC" -resize "${size}x${size}!" \
    \( -size "${size}x${size}" xc:none -fill white -draw "circle $radius,$radius $radius,0" \) \
    -alpha set -compose DstIn -composite "PNG32:$dir/ic_launcher_round.png"
  inner=$((fg_size * 66 / 108))
  convert -size "${fg_size}x${fg_size}" xc:'#040F21' \
    \( "$SRC" -resize "${inner}x${inner}!" \) \
    -gravity center -composite "PNG32:$dir/ic_launcher_foreground.png"
done
```

For adaptive icon XMLs, pair the foreground with solid background color `#040F21` (exact corner match to `assets/astral-front-icon.png`).
