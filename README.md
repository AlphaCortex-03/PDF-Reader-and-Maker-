<div align="center">

# PDF Reader & Maker

**Scan, read, create and edit PDFs on Android. Fully offline.**

[![Release](https://img.shields.io/github/v/release/AlphaCortex-03/PDF-Reader-and-Maker-)](https://github.com/AlphaCortex-03/PDF-Reader-and-Maker-/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Android 8.0+](https://img.shields.io/badge/Android-8.0%2B-3DDC84?logo=android&logoColor=white)

[Download the APK](https://github.com/AlphaCortex-03/PDF-Reader-and-Maker-/releases/latest) · [Changelog](CHANGELOG.md) · [Report a problem](https://github.com/AlphaCortex-03/PDF-Reader-and-Maker-/issues)

<img src="docs/screenshots/home.jpg" width="19%" alt="Home screen"> <img src="docs/screenshots/tools.jpg" width="19%" alt="Tools screen"> <img src="docs/screenshots/files.jpg" width="19%" alt="Files screen"> <img src="docs/screenshots/watermark.jpg" width="19%" alt="Watermark tool"> <img src="docs/screenshots/reader.jpg" width="19%" alt="Reader in night mode">

</div>

## Private by design

Documents are processed and stored on the phone. There is no account and no upload, and the app's content security policy blocks requests to the internet.

## Features

| Area | What it does |
| --- | --- |
| **Scan** | Finds page edges, straightens the page, 16 filters, brightness and colour adjustments, ID card mode |
| **Read** | Light, sepia and night modes, search, bookmarks, read aloud, highlight, underline, notes, signatures |
| **Convert to PDF** | Photos, Word, Excel (`.xlsx`), PowerPoint, text, Markdown and CSV |
| **Convert from PDF** | Pages to JPG or PNG up to 300 DPI, pictures stored in the PDF, text with OCR (English) |
| **Pages** | Merge, split, organize, delete, rotate, crop, insert blank pages, 2 or 4 pages per sheet |
| **Edit** | Text or logo watermarks, page numbers, headers and footers, signatures, image filters, flatten forms |
| **Files** | Compress to a quality or a target size, repair damaged PDFs, add or remove a password, print, share |
| **Organize** | Folders, favorites, search, a private folder, app lock, backup and restore |

### Known limits

- Old `.doc` and `.ppt` files open as text only. Old `.xls` files must be saved as `.xlsx` first.
- Charts and cell colours in Excel files are not converted.
- The app lock hides documents inside the app but does not encrypt them. Use the Password tool to encrypt a PDF.

## Install

1. Download the APK from the [latest release](https://github.com/AlphaCortex-03/PDF-Reader-and-Maker-/releases/latest) on an Android 8.0 or newer phone.
2. Open it and allow installs from your browser if Android asks.

## Build from source

You need Node.js 22 or newer, JDK 21 and the Android SDK (platform 37).

```sh
git clone https://github.com/AlphaCortex-03/PDF-Reader-and-Maker-.git
cd PDF-Reader-and-Maker-
npm ci
npm run android          # builds the web app and copies it into the Android project
cd android
./gradlew assembleRelease
```

The APK is written to `android/app/build/outputs/apk/release/`. To try the app in a browser, run `npm run dev` and open http://localhost:3000.

Without a key of your own, the APK is signed with the Android debug key. For the Play Store, create `android/keystore.properties` with `storeFile`, `storePassword`, `keyAlias` and `keyPassword`. Git ignores this file; never commit it.

## Tests

```sh
npm run lint                               # types
npm test                                   # unit tests
npm run build && sh tests/e2e/run.sh       # every tool, in a real browser
```

The browser tests use Google Chrome. Set `CHROME` to its path if it is not in the default Windows location.

## Project layout

```
src/components/        screens, reader, scanner and tool panels
src/services/pdf/      conversion, stamps, repair, OCR, compression
src/services/imaging/  page detection, filters, perspective correction
android/               Android project and the native bridge (files, print, share, lock)
tests/                 unit tests and browser tests
docs/original-design/  product requirements and the first UI prototype
```

## Built with

[React](https://react.dev), [Vite](https://vite.dev), [Tailwind CSS](https://tailwindcss.com), [Capacitor](https://capacitorjs.com), [pdf-lib (Cantoo fork)](https://github.com/cantoo-scribe/pdf-lib), [PDF.js](https://mozilla.github.io/pdf.js/), [Tesseract.js](https://github.com/naptha/tesseract.js), [Mammoth](https://github.com/mwilliamson/mammoth.js), [JSZip](https://stuk.github.io/jszip/), [Marked](https://marked.js.org) and [Lucide](https://lucide.dev). Each keeps its own licence.

## License

[MIT](LICENSE) © 2026 Gopal Singar
