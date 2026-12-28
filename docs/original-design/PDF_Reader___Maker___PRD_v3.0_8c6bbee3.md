# PDF Reader & Maker: Product Requirements Document

*Version 3.0 | 5 December 2026 | Android first | 100% offline | Supersedes v2.0*

## 1. Document control

| Item | Detail |
| --- | --- |
| Product | PDF Reader & Maker (scan photos, create, read and manage PDFs) |
| Version | 3.0, ready for build planning |
| Platform | Android first (Kotlin and Jetpack Compose). iOS is out of scope until v1 ships |
| Connectivity | Fully offline. The app makes no network requests |
| UI reference | Combined interactive prototype (3D squircle icons, glass home screen, three themes) |
| Audience | Solo developer or small team building the app in the order given in section 13 |

## 2. What changed since v2.0

- **UI direction is final.** The Home screen now shows every main feature on one screen: continue reading, scan hero, tool grid, Personal folder, recent files and folders.
- **Visual system defined.** Three themes (Porcelain, Golden, Midnight), glass surfaces, 3D squircle icons and a motion specification (section 11).
- **Build order is sequential.** Seven phases, each with deliverables and exit criteria (section 13). Nothing starts before the phase it depends on is done.
- **Open decisions resolved.** Platform, PDF library, PIN behavior and DOCX scope now have a recommendation (section 5).
- **New sections.** Success measures, data model, architecture, risks and a phase-based test plan.
- **Kept from v2.0.** Offline-only scope, folder rules, corrected compression profiles, tool list and priorities, and the honest-security rule (a PIN lock is not encryption).

## 3. Product summary

PDF Reader & Maker lets people turn paper and photos into PDFs, shrink them, read them and organize them, all on the device. Sharing uses the Android share sheet. There is no account, no server and no tracking.

### 3.1 Goals

- Make scanning and image-to-PDF fast: from opening the app to a saved PDF in under a minute.
- Reduce PDF size with clear, honest quality trade-offs.
- Give a smooth, reliable reader with night and sepia modes.
- Organize documents with folders, search, sorting and favorites.
- Work 100% offline, and protect private files with an app lock and private storage.

### 3.2 Non-goals for v1

- No backend, cloud sync or accounts.
- No AI features that need the internet.
- No real-time collaboration.
- No iOS build until the Android release is stable.

### 3.3 Success measures

The app collects no analytics, so these are checked by testing on real devices before each release.

| Measure | Target |
| --- | --- |
| Scan 5 pages and save a PDF | Under 60 seconds on a mid-range phone |
| Cold start to usable Home screen | Under 2 seconds on a mid-range phone |
| First page of a 50 MB PDF appears | Under 2 seconds |
| Network requests during any task | Zero (verified in airplane mode and with a network monitor) |
| Data loss after cancel, low storage or crash | Zero cases in the test checklist |
| Touch targets and contrast | Meet accessibility guidelines on all three themes |

## 4. Target users

| User | Main jobs |
| --- | --- |
| Students | Scan notes, build assignment PDFs, read textbooks, submit small files |
| Office users | Scan forms and receipts, merge and sign documents, keep work files organized |
| Everyday users | Store ID copies, bills and medical papers privately; shrink files to send |
| Readers | Read books, manuals and reference PDFs comfortably at night |

## 5. Decisions resolved

| Question from v2.0 | Decision for v3.0 |
| --- | --- |
| Android only or cross-platform? | Android only. Minimum Android 8.0 (API 26), to be confirmed against device-share data before build |
| PDF creation library | An Apache-licensed library (for example PdfBox-Android). Avoid AGPL libraries unless the app is open source |
| Scanning engine | Google ML Kit Document Scanner (on-device) for crop, edge detection and filters |
| Reader engine | Android PdfRenderer for v1. Revisit only if rendering quality or speed fails testing |
| Should DOCX to PDF be built? | Not in v1. Revisit in the last phase and label it “Basic: text, images and simple tables” if built |
| Does the PIN encrypt files? | No. It is an access lock with app-private storage. The UI must never say “encrypted” |
| Target-size compression policy | Repeat encoding down to a minimum quality floor (JPEG 50). If the target cannot be reached, warn and offer the closest result |
| OCR languages | English first, using bundled on-device models. More languages later |
| Monetization | Still open (section 16). Default assumption: free with no ads in v1 |

## 6. Information architecture and navigation

The app uses a five-item floating bottom bar. The center **Create (+)** button is larger and raised above the bar, uses the theme’s accent gradient, and is available on every main screen.

| Position | Label | Destination |
| --- | --- | --- |
| Left | Home | Everything at a glance (section 7.1) |
| Left-middle | Files | All files, folders, favorites, search and sort |
| Center, raised | Create (+) | Opens the Create bottom sheet |
| Right-middle | Tools | All 16 PDF tools |
| Right | Settings | Theme, app lock, defaults, storage, backup, about |

Full-screen flows (Reader, Scanner) open over the tab bar and return to the same tab on close. The system Back gesture always closes the top-most sheet or screen first.

## 7. Screen specifications

### 7.1 Home

Home is a single scrolling screen. Components appear in this order:

1. **Header:** app mark, app name, “Works fully offline”, and a theme button that cycles Porcelain, Golden and Midnight.
2. **Search bar:** opens Files with the keyboard ready.
3. **Continue reading card:** cover, document title, “Page X of Y”, progress bar and a play button that reopens the last page. Hidden until the user has read something.
4. **Scan hero:** headline “Scan it. Make it PDF.”, a Scan button, a gallery button and an animated glass scan icon.
5. **Tool grid:** seven tool tiles plus More. Default tiles: Image to PDF, Import PDF, Compress, Merge, Split, Signature, OCR. A link shows all 16 tools.
6. **Personal folder card:** lock status, file count and size, and an Open folder button that asks for the PIN or biometrics.
7. **Recent files:** filter chips Recent, Favorites and Scans, then rows with thumbnail, name, pages, size, age and a favorite star.
8. **Folders strip:** horizontally scrolling folder cards with a Manage link.

Empty state for Recent files: “Nothing here yet. Scan or import a PDF to start this list.” with a Scan button.

### 7.2 Create bottom sheet

| Option | Result |
| --- | --- |
| Scan with camera | Opens the Scanner (batch scan, edge crop, ID card mode) |
| Image to PDF | Opens the system photo picker (up to 100 photos), then the page editor |
| Import PDF | Opens the system file picker and adds the PDF to a chosen folder |
| New folder | Asks for a name, then creates a folder |
| Close | Dismisses the sheet |

The sheet also closes by tapping outside it, pressing Back, or swiping it down. Options appear one after another when it opens.

### 7.3 Files

- Search by file name (full-text search arrives with OCR).
- Tabs: All, Recent, Favorites.
- Folders grid, then the documents list.
- Sort by name, size, created date or modified date, ascending or descending. The choice is remembered.
- Multi-select for share, move, delete and merge.
- Designed states: empty, loading, permission denied, error and duplicate name.

### 7.4 Tools

One list of 16 tools in a two-column grid. Each tile shows an icon, a name and a short description. Tools that need a file open the file picker first. See section 8.5 for behavior and priority.

### 7.5 Settings

- Theme: Porcelain, Golden, Midnight (default follows the system).
- PIN and biometric lock, auto-lock timeout, and PIN reset through the phone’s screen lock.
- Keep screen awake while reading.
- Default compression profile.
- Storage dashboard (usage per folder, cleanup).
- Local ZIP backup and restore (manual only).
- About, licenses and privacy statement.

### 7.6 Scanner

- Live camera with automatic edge detection and perspective correction.
- Auto-capture when edges are stable (can be turned off).
- Batch mode: keep the camera open and capture page after page.
- ID card mode: front and back placed on one page.
- Filters: Magic color, Original, Black and white, Grayscale.
- Compression profile cards (Small, Medium, High) with a live size estimate.
- Auto file name such as `Scan_2026-12-05_1432`, editable before saving.
- Save destination: a folder picker with an optional “remember my choice”.

### 7.7 Reader

- Top bar: back, document title, share.
- Page area with light, sepia and night modes.
- Bottom toolbars: reading mode, page indicator, and edit tools (highlight, underline, note, sign, rotate).
- Clear messages for password-protected, damaged, very large or unsupported PDFs.

## 8. Functional requirements

Priority key: **P0** is the first release, **P1** the next, **P2** later, **P3** long-term.

### 8.1 Maker: scan and image to PDF

| ID | Requirement | Priority |
| --- | --- | --- |
| M-01 | Capture with the camera or pick from the gallery | P0 |
| M-02 | Crop, rotate, edge detection and perspective correction | P0 |
| M-03 | Filters: Original, Black and white, Color enhance, Grayscale | P0 |
| M-04 | Multi-page documents, up to 100 pages (tune after device tests). Process one image at a time to limit memory | P0 |
| M-05 | Reorder, add, remove and preview pages | P0 |
| M-06 | Handle EXIF orientation so photos are never saved sideways | P0 |
| M-07 | Output size estimate, progress bar, cancel and error recovery | P0 |
| M-08 | Auto file name with date, editable at save | P0 |
| M-09 | Page size options: A4, Letter or fit to image; portrait or landscape; margins | P1 |
| M-10 | Batch scan mode and auto-capture | P1 |
| M-11 | ID card mode | P1 |
| M-12 | Magic color and shadow removal | P1 |

### 8.2 Compression

| Profile | Longest side | Approx. DPI on A4 | JPEG quality | Indicative size per page |
| --- | --- | --- | --- | --- |
| Small | 1240 px | 105 | 70 | 100 to 250 KB |
| Medium (default) | 1754 px | 150 | 80 | 250 to 600 KB |
| High | 2480 px | 300 | 90 | 0.8 to 2 MB |

- Sizes are estimates. Never promise an exact size in the UI. Show the estimate before saving and the real size after.
- Do not re-compress a JPEG when no resize or filter was applied.
- **Target-size compression (P2):** 100 KB, 500 KB, 1 MB or custom, using repeated encoding with a quality floor. Warn when the target cannot be reached.
- Before and after preview with old and new size (P0 for the preview, P2 for target size).

### 8.3 Folders and files

| Folder | Type | Delete | Rename |
| --- | --- | --- | --- |
| My Personal Folder (lock icon) | Mandatory, locked | No | No |
| Office | Mandatory | No | No |
| Education, Academic, Assignment, Classroom, Bills, Medical | Default | Yes, with confirmation | Yes |
| User-created folders | Custom | Yes, with confirmation | Yes |

- Create, rename and delete folders. Always confirm before deleting.
- Move or copy a PDF between folders. On a name clash offer Replace, Keep both (adds a number) or Cancel.
- File cards show thumbnail, name, pages, date, size, favorite and an overflow menu.
- Deleted files go to a Recycle Bin for 30 days (P1).
- Keep original photos and PDFs unless the user chooses to replace them.

### 8.4 Reader

| ID | Requirement | Priority |
| --- | --- | --- |
| R-01 | Open app-made PDFs, imported PDFs and PDFs from other apps (Open with) | P0 |
| R-02 | Pinch zoom, double-tap zoom, fit page and fit width | P0 |
| R-03 | Vertical continuous scroll, page slider and Go to page | P0 |
| R-04 | Resume at last page, with reading progress shown on Home | P0 |
| R-05 | Share, rotate pages and keep screen awake | P0 |
| R-06 | Night and sepia modes, brightness control | P1 |
| R-07 | Horizontal page-by-page mode, bookmarks, table of contents when present | P1 |
| R-08 | Search text inside the PDF (scanned PDFs need OCR first) | P1 |
| R-09 | Highlight, underline and notes saved into the PDF | P2 |
| R-10 | Select and copy text; Read Aloud with the phone’s text-to-speech | P2 |

Rendering rules: draw visible pages first, cache pages, use tiles for zoomed areas, limit memory and cancel stale render jobs.

### 8.5 Tools

| Tool | Behavior | Priority |
| --- | --- | --- |
| Import PDF | Pick a PDF, choose a folder, handle duplicates | P0 |
| Rename PDF | Rename with collision handling | P0 |
| Compress PDF | Show old and new size, presets, quality warning | P0 |
| Image to PDF | Photos to a single PDF | P0 |
| Merge PDF | Combine 2 or more PDFs, reorder files and pages | P1 |
| Split PDF | Page ranges or every page | P1 |
| PDF to JPG | Export pages as images, choose quality and folder | P1 |
| Delete pages | Preview, confirm, undo | P1 |
| Blank page | Insert with page size and position | P1 |
| Rotate pages | Per page or all pages, saved permanently | P1 |
| Watermark | Text, position, opacity, size, angle, page range | P1 |
| Signature | Draw once, save locally, place and resize | P1 |
| Page numbers | Position, style, start number, range | P1 |
| Password protect | Standard PDF encryption (AES), confirm password, warn that a lost password cannot be recovered | P2 |
| OCR | On-device text extraction, copy text, language choice | P2 |
| DOCX to PDF | Basic conversion only | P3 |

Also planned: page organizer grid view (P1), type text and fill simple forms (P2), storage dashboard (P2).

### 8.6 Sharing and local backup

- **Share:** the standard Android share sheet.
- **Save a copy:** the system file picker to any folder the user chooses.
- **Local ZIP backup and restore (P2):** manual only, never automatic. My Personal Folder is excluded unless the user ticks it.
- **Receive files (P1):** Open with and Share to app, so a PDF from chat or email opens in the reader and shared images become a PDF.

### 8.7 Security and privacy

- PIN lock for My Personal Folder, with an optional lock for the whole app. Store only a salted hash of the PIN.
- Biometric unlock and an auto-lock timeout. Forgot PIN resets through the phone’s own screen lock.
- Store Personal Folder files in app-private storage so other apps cannot browse them.
- Be honest in the UI: a PIN lock is not encryption. Only use the word “encrypted” for password-protected PDFs.
- Ask only for permissions that are needed. Use the system photo and file pickers so no broad storage permission is required.
- Delete temporary files after every task, including after cancel or crash.
- No document content is collected and there are no analytics in the first release.
- True redaction must remove the underlying data. Drawing a black box is not redaction (future feature).

## 9. Data model

Stored locally with Room (SQLite). File contents stay on disk, not in the database.

| Table | Key fields |
| --- | --- |
| Folder | id, name, type (personal, office, default, custom), locked, created date |
| Document | id, folder id, file name, path, pages, size, created, modified, favorite, is scan, deleted date |
| ReadingState | document id, last page, scroll position, last opened |
| Bookmark | id, document id, page, label |
| Annotation | id, document id, page, type, bounds, text |
| Setting | key, value (theme, sort, default profile, lock options) |

## 10. Architecture and technology

- **Modules:** UI, reader and rendering, image processing, storage, PDF tools, security.
- **Suggested stack:** Kotlin, Jetpack Compose, ML Kit Document Scanner, PdfRenderer, an Apache-licensed PDF library, Room, AndroidX Biometric. Check each license before release.
- **Threading:** never block the UI thread. Long tasks show progress and can be canceled safely.
- **Reliability:** handle low storage, interruptions, crashes and invalid files. Clean up partial outputs.

## 11. Design system

### 11.1 Look and feel

- **3D squircle icons:** rounded-square icons with a soft gradient, a top highlight and a colored shadow. Each tool keeps one color so people learn it.
- **Glass surfaces:** translucent, blurred cards over soft colored glows on Home, the tool grid and the bottom bar.
- **One hero moment:** the scan card with its sweeping light beam. Everything else stays calm.
- **Type:** Plus Jakarta Sans for headings, Inter for body text.

### 11.2 Themes

| Theme | Character |
| --- | --- |
| Porcelain | Cool white and cobalt blue (`#1A73E8`), the default light theme |
| Golden | Warm cream and amber (`#B7791F`) for a classic paper feel |
| Midnight | Deep navy with a light blue accent, follows the system dark setting |

### 11.3 Motion

- Sheets slide up with a smooth slowdown; their options appear one after another.
- Reader and Scanner slide in from the side and from the bottom.
- Cards press in slightly when tapped; the favorite star pops once.
- Toast messages drop in with a small bounce.
- Respect the phone’s reduce-motion setting by turning animation off.

### 11.4 Writing rules

- Buttons say what happens (“Save PDF”, “Open folder”). The same action keeps the same name everywhere.
- Errors explain what went wrong and how to fix it, and do not apologize.
- Empty screens invite one clear action.

### 11.5 Accessibility

- Screen-reader labels on every icon button, scalable text, large touch targets and strong contrast in all three themes.
- Visible keyboard and switch-access focus.

## 12. Non-functional requirements

- **Performance:** smooth scrolling on low-end devices; render incrementally; schedule work by available memory.
- **Offline:** scanning, conversion, reading, page operations and storage work without internet.
- **Privacy:** zero network requests in v1.
- **Compatibility:** Android 8.0 and above (to be confirmed).
- **Localization:** English first; regional languages later (P3).

## 13. Sequential build plan

Build in this order. Each phase ends only when its exit criteria pass. Durations assume one developer and are estimates to adjust after the first phase.

### Phase 0: Foundation (about 2 weeks)

- **Deliverables:** project setup, design tokens and three themes, reusable components (squircle icon, glass card, bottom sheet, toast), five-tab navigation shell with the raised Create button, Room database and the settings store.
- **Exit criteria:** every tab opens, themes switch live, the Create sheet opens and closes by button, outside tap and Back.

### Phase 1: Files and folders (about 2 weeks)

- **Deliverables:** default folders and the Personal folder rule set, create, rename, delete and move, Import PDF, Rename PDF, Files screen with search, tabs, sort and favorites, all empty and error states.
- **Exit criteria:** folder rules from section 8.3 behave exactly as written; no data loss on restart.

### Phase 2: Reader core (about 3 weeks)

- **Deliverables:** open a PDF from the app and from other apps, zoom, fit modes, page slider and Go to page, resume at last page, share, rotate, keep awake, damaged and password-protected messages.
- **Exit criteria:** a 100-page and a 50 MB PDF open and scroll smoothly on a low-end device.

### Phase 3: Maker (about 3 weeks)

- **Deliverables:** Smart Scan with ML Kit, gallery import, page editor (crop, rotate, reorder, filters), PDF creation, auto file name, save destination.
- **Exit criteria:** a 5-page scan saves in under 60 seconds; 100 pages complete without running out of memory.

### Phase 4: Compression and sharing (about 1 week)

- **Deliverables:** Small, Medium and High profiles with estimates and measured final size, before and after preview, Share sheet and Save a copy.
- **Exit criteria:** estimates stay within a believable range on real photos; no misleading size promises in the UI.

### Phase 5: Home and polish, then MVP release (about 2 weeks)

- **Deliverables:** the full Home screen (section 7.1), Reader day, sepia and night modes, motion pass, accessibility pass, store listing and privacy statement.
- **Exit criteria:** the full acceptance checklist (section 14) passes for all P0 items; the airplane-mode test shows zero network use. **Release the MVP here.**

### Phase 6: Utilities, P1 (about 6 weeks)

- **Deliverables, in this order:** Merge, Split, Delete pages, Rotate pages, Blank page, PDF to JPG, Watermark, Signature, Page numbers, Recycle Bin, page organizer, ID card mode and batch scan, Open with and Share to app, bookmarks and reader search.
- **Exit criteria:** every tool has a tested happy path, undo where specified and clear errors.

### Phase 7: Smart and secure, P2 (about 6 weeks)

- **Deliverables:** PIN and biometric lock with PIN reset, password-protect PDF, OCR, annotations, form text, Read Aloud, target-size compression, storage dashboard, local ZIP backup and restore.
- **Exit criteria:** the UI makes no encryption claim it cannot back up; backup never runs automatically.

### Phase 8: Advanced, P3 (later)

Full-text search across scanned documents, basic DOCX to PDF, compare PDFs, true redaction and more languages. Plan these only after the MVP has real users.

## 14. Acceptance checklist

**P0 (before the MVP release):**

- [ ] Five-item navigation works; the raised Create button opens the sheet from every main screen.
- [ ] Create sheet closes with Close, outside tap and Back.
- [ ] Camera, gallery, multi-page selection, crop, rotate, edge detection, filters and page ordering work.
- [ ] Compression profiles and estimates work; actual size is measured.
- [ ] PDFs open in the reader and from other apps.
- [ ] Folder rules, rename, delete, move and save destination match section 8.3.
- [ ] Files search, tabs, favorites and sort work and are remembered.
- [ ] Share sheet and Save a copy work.
- [ ] The app makes zero network requests (airplane mode and network monitor).
- [ ] Cancel, low storage and app restart cause no data loss.
- [ ] All three themes pass contrast checks; screen-reader labels are present.
- [ ] Performance is tested on low-end and mid-range devices.

**P1 and later:**

- [ ] Merge, split, PDF to JPG, page tools, watermark, signature and page numbers are tested.
- [ ] Reader search, bookmarks and modes are tested.
- [ ] PIN and biometric lock work; the UI never claims encryption that does not exist.
- [ ] ZIP backup and restore work and never run automatically.
- [ ] OCR and DOCX conversion are tested if released.

## 15. Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Out-of-memory on large scans or PDFs | Crashes, lost work | One image at a time, tiles, caching limits, 100-page cap tuned by testing |
| Poor edge detection on some cameras | Bad scans | Use ML Kit, allow manual crop, test on many devices |
| PDF library license problems | Legal exposure | Check licenses; prefer Apache or MIT |
| Over-promising security | Loss of trust | Honest wording: lock, not encryption |
| Scope creep | Late release | Follow the phase order; release the MVP at Phase 5 |
| Estimates miss real file sizes | Misleading UI | Show estimates as estimates and display actual size |

## 16. Open decisions

1. Monetization: free, ads or a one-time purchase.
2. Minimum Android version, after reviewing device-share data.
3. OCR languages and whether to bundle models in the app.
4. Whether DOCX to PDF is built at all, and at what quality.
5. Whether a later version should encrypt Personal folder files instead of only locking access.

## 17. Conclusion

An offline-only app is simpler to build, cheaper to run, easier to secure and easier to explain. Build the foundation, files and reader first, then scanning and compression, and release the MVP. Add utilities and smart features only after the core is stable.

## Appendix: Version history

| Version | Summary |
| --- | --- |
| 1.0 | First draft with an internal audit, inconsistent navigation and uniform compression profiles |
| 2.0 | Corrected navigation, compression, folder rules and tool list; added scan, reader and security features |
| 3.0 | Final UI direction and design system, sequential build plan, resolved decisions, data model, risks and phase-based acceptance |
