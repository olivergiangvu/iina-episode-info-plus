# Episode Info Plus

**A playback-aware IINA plugin providing episode/movie info on pause, smarter automatic matching, subtitles, and skip intro.**

[![CI](https://github.com/olivergiangvu/iina-episode-info-plus/actions/workflows/episode-info-plus-ci.yml/badge.svg)](https://github.com/olivergiangvu/iina-episode-info-plus/actions/workflows/episode-info-plus-ci.yml)

Maintained as an independent fork of [Zain Imam's Episode Info](https://github.com/Zain-Imam/iina-episode-info) under the MIT license. Smart matching follows a conservative, conflict-aware approach inspired by [Trakt Scrobbler Plus v0.2.5](https://github.com/olivergiangvu/iina-trakt-scrobbler-plus).

## Episode Info Plus features

**Current Stable: [v1.3.7](https://github.com/olivergiangvu/iina-episode-info-plus/releases/tag/v1.3.7)** (`ghVersion` 32), published 2026-12-14 after owner acceptance of installed v1.3.5-beta.2, consolidated CI and verified complete package. Includes verified identity handoff and learned aliases while preserving native Now Playing, subtitles, Skip Intro and existing overlay. [Release notes](docs/releases/v1.3.7.md). **Do not install v1.3.6:** its incomplete parallel-publisher package has been retired as a historical prerelease. The audited Mac remains on beta.2 until explicitly updated.

**Previous Stable: [v1.3.5](https://github.com/olivergiangvu/iina-episode-info-plus/releases/tag/v1.3.5)** — promoted 12 November 2026 after CI and user-reported Mac verification. Restores verified TMDB poster artwork in native macOS Now Playing via mpv attached pictures, preserves v1.3.4 matching and adds permanent package/regression gates. [Release notes](docs/releases/v1.3.5.md). v1.3.4 is retained as a historical, non-compliant prerelease, not recommended for installation.

**Historical v1.3.4 — year-aware StremThru filenames and AIOStreams HLS title recognition.** In addition to the beta.1 release-year and episode verification, this release supports a clean IINA player label such as `Hell Barrister · S01E01 · Episode 1` for opaque HLS streams, without treating random `.m3u8` tokens as movie titles. A provider must still verify the exact episode. Field-tested with AIOStreams and IINA. [Full release notes](docs/releases/v1.3.4.md).

**Historical beta: v1.3.4-beta.1 — year-aware Automatic Lookup for opaque StremThru playback.** The mpv release filename `Mystic.Nine.S01E08.2026.2160p.WEB-DL...` now keeps `episodeYear=2026` separate from the show's premiere year, so a 2026 episode is not confused with *The Mystic Nine* (2016). A year immediately after S/E is no longer misread as an episode title. TMDB must confirm the exact episode air year; unknown/mismatched dates are not guessed. When multiple otherwise matching series have different episode air years and the filename gives no year, Auto Lookup requests manual selection instead of following IMDb/TMDB popularity. A safe diagnostic trace reports candidate source, parsed year, match outcome and reject reason without logging stream tokens. Automated fixtures cover the real opaque URL shape, 2016 vs 2026, and Fallout's later-season episode year. **Historical beta qualification note: at that time, stable was v1.3.3 and Mac/IINA playback verification was required.**

**Historical Glass baseline (v1.3.3)** — promoted from the Mac-tested beta.9. Light/Dark Glass and sidebar are visually aligned; no functional changes to matching, metadata, subtitles or Skip Intro since beta.9. See [v1.3.3 release notes](docs/releases/v1.3.3.md). Previous Stable v1.3.2 remains for rollback.

**v1.3.3-beta.9 — native OSD-style text repair:** Immediately removes all beta.8 light text strokes and four-direction white edging. Light Glass now uses crisp, unoutlined near-black typography over one evenly translucent neutral-grey material, scaled with Shade (about 59% at Shade 57%) to protect contrast on darker video. No central scrim, poster/color changes, Cast/Up Next API changes or per-video sampling. Dark Mode and native IINA sidebar are unchanged. This is an approximation of native OSD; HTML/WebView cannot guarantee the exact native video-backdrop blur. Mac visual verification is required before Stable.


**v1.3.3-beta.8 (Light Glass glyph contrast):** Replaces the lost per-text contrast after beta.7 removed its opaque center scrim with *glyph-level* pearlescent edge separation. Light titles, synopsis, metadata and cast roles retain dark native-ink fill but receive narrow crisp light edges so they are identifiable over the dark footage that can show through the low-alpha Glass. No text-column background, white blur rectangle, or extra full-card opacity is reintroduced. The Up Next pill stays a controlled surface; the rating remains amber. Light sidebar, all Dark Mode styling, runtime matching and network code remain unchanged. This is a visual beta; validate on IINA/macOS with both a dark and light scene before promotion.



**v1.3.3-beta.7 (uniform Light Glass):** Removes the 52%-white blurred `#text::before` cushion behind the overlay's center column. That extra layer was responsible for the visibly opaque/milky patch compared with Dark Mode. Light now has one continuous low-alpha background film (unchanged Shade mapping from beta.5), no text-specific background or blur, and retains the high-contrast opaque micro-typography introduced in beta.6. Dark Mode, sidebar styling, Glass variants, metadata, Trakt+ and stored preferences are unchanged. Visual checking against both a bright and dark IINA scene is required before Stable.



**Glass visual update (beta.5):** Dark Mode remains completely unchanged. Light Mode now uses a low-alpha pearl tint (~14% at Shade 57%) across the full card and a softly blurred, localized 52% backing only beneath the text column, rather than the prior 68% opaque-looking global overlay. Text, Cast and Up Next remain fully opaque with dark neutral typography. The sidebar and metadata/recognition code are unchanged. Light Mode rendering must be checked on both dark and bright video before Stable promotion.

**v1.3.3-beta.6 (Light Glass microtype + sidebar rating):** Keeps beta.5 background, Shade mapping and approved Dark Mode intact. In Light Glass only, strengthens metadata, synopsis, cast roles and Up Next microtext without dimming text or adding a white halo, while retaining full video translucency. Light native-glass sidebar gets a richer dark amber rating, stronger 'Found automatically' and 'Not right? Search' text and a deep-green TMDB/TVmaze verified label (including the provisional warning state). No changes to the matching engine, API requests, Glass background opacity, Trakt+ or stored settings.

**v1.3.3-beta.5 (translucent Light Glass, localized readability):** Light Mode Glass Clear now uses readable dark smoked glass and near-white text, never a low-contrast dark-blue-on-grey card. Shade remains adjustable with a minimum opacity for high contrast, and cast/Up Next remain crisp. Frosted and Colorful retain poster-backed blur with contrast-safe text. The Light sidebar canvas is transparent like Trakt+; both sidebars share the same semantic glass tokens and native IINA host material. Text, posters, cast, Up Next and existing settings remain fully opaque. No matching, TMDB/TVmaze, subtitle or scrobble changes. Beta.3 also uses Trakt+-inspired neutral near-black headings, stronger help/metadata labels and readable form captions in the Episode Info+ Light sidebar, without changing its transparency. Beta must be checked on macOS in both appearances before Stable promotion.

**v1.3.2 Stable:** promoted from v1.3.2-beta.1 following real playback validation on IINA/macOS (Dr. Stone S04E22, verified TMDB metadata, cast and Up Next rendered together on the Glass card). Selectively backports upstream v1.3.5 Glass variants (Frosted, Colorful, Clear), adjustable card width (Auto or 40–100%), poster side (Auto/Left/Right), and optional Cast and Up Next. Keeps the fork's automatic Light/Dark text contrast, PiP, TMDB/TVmaze metadata, streaming recognition and original settings. Extra TMDB requests run only when Cast or Up Next are enabled; both default off. No plugin identifier, permissions, Trakt+ or storage migrations. **Previous Stable v1.3.1 remains available for rollback.**

**v1.3.1 Stable — selective upstream v1.3.4–v1.3.5 integration:** Harden TMDB candidate 404 handling using IINA error `statusCode`; recover sidebar settings lost during busy startup; automatically present TMDB search results when episode identification is uncertain; and, only after the user picks a TV series, navigate to the inferred season/episode. AIOStreams, MediaFusion, TVmaze, Light/Dark/PiP styling, subtitle functions, and stored settings are unchanged. The conservative bare-title movie shortcut is intentionally deferred to avoid false positives. v0.1.2 remains available for rollback. Also adds verified unique episode-title matching, conservative absolute anime numbering and TheIntroDB v4. New Glass/cast/Up Next controls are deferred for Light/Dark UI review.

**v0.1.2 Stable** — promoted from v0.1.2-beta.1 after a successful on-device IINA test of AIOStreams HLS playback. Parse `#aios_title=...` from streaming URL fragments and IINA display labels, including `index.m3u8#aios_title=OK! Let's Get Divorced · S01E10 · A Second Chance At Love`. The fix resolves the generic `index.m3u8` / “there is no usable name” issue, normalizes series + S/E for TMDB verification, and rejects contradictory titles without trusting a fragment as an external ID. Metadata, poster, episode details and overlay were user-verified. **No Trakt+ changes, new permissions, or settings migrations.**

**v0.1.1 Stable** — promoted from the beta.3 build validated on real IINA/macOS playback (Fallout S02E07), with the same matching engine, sidebar and overlay behavior. This release includes:

- **MediaFusion/TorBox matching:** read real `mpv.filename` release names before `Fallout (2024)`-style display titles; verify season/episode against supported playback routes and avoid premature movie classification.
- **Metadata request compatibility:** encode TMDB/TVmaze query parameters into URLs before using the IINA HTTP bridge, including numeric season/episode fields. Distinguish a candidate 404 from transport failures.
- **Fallback:** TMDB remains primary; if unavailable or unable to confirm, TVmaze can enrich a conservatively matched TV episode without an extra API key. TVmaze fallback passed automated tests; independent on-device fallback has not yet been confirmed.
- **Diagnostics:** user-triggered TMDB and TVmaze endpoint checks under Automatic Lookup, without exposing stored credentials or playback tokens.
- **UI:** original high-contrast macOS Light/Dark sidebar, PiP overlays and existing settings remain unchanged.

**Previous stable:** v0.1.1 (and v0.1.0) remain available from Releases for rollback.

- Playback metadata: explicit IMDb/TMDB IDs, normalized filenames, Comet streaming URLs and Stremio IDs; improved embedded filename parsing (DMM) and safe MediaFusion season/episode route hints.
- Two-stage lookup: a clearly marked **provisional** identity appears immediately when playback signals agree; TMDB fills in poster, synopsis and episode metadata later.
- TMDB timeouts retain a provisional identity; contradictory titles, IMDb IDs, season/episode numbers or extra/sample candidates are rejected for manual selection.
- Native **Light/Dark appearance** for the sidebar and all overlay layouts (Classic, Compact, Poster), including floating/PiP use.
- Keeps original Episode Info features: TMDB search, recent picks, subtitle sources (OpenSubtitles, SubDL, Wyzie) and intro/recap/credits skipping.

## Installation and future updates

Open **IINA → Settings/Preferences → Plugins → Install from GitHub** and enter:

```text
https://github.com/olivergiangvu/iina-episode-info-plus
```

Or install the `.iinaplgz` file from [Releases](https://github.com/olivergiangvu/iina-episode-info-plus/releases). Current published stable: **1.3.7**. The plugin identifier remains `io.github.olivergiangvu.iinaepisodeinfoplus`, so it can replace the earlier Plus beta, while original Episode Info and Trakt+ have separate identifiers.

GitHub auto-updates use `ghRepo: olivergiangvu/iina-episode-info-plus` and a monotonic integer `ghVersion` (currently **32** for v1.3.7 Stable). **Manually reinstall the new package once** if your previous beta had no `ghRepo`; automatic version checks then follow this repository.

## Preserving settings

The original `epinfo_*` storage keys are intentionally retained, including the TMDB API key, per-URL picks and caches, because user testing showed that existing preferences appeared in the Plus UI. This does **not** prove whether the settings are independently migrated or shared between different plugins on every IINA build. Back up settings and keep the original plugin disabled rather than deleting it until persistence has been confirmed. Never share API keys or tokenized playback URLs in public issues.

## Matching design

```text
Playback URL, filename, metadata
          ↓
Structured external-ID + season/episode conflict checks
          ↓
Provisional identity, when evidence is consistent
          ↓
TMDB verification and metadata enrichment
          ├─ verified → full overlay (TMDB)
          ├─ unavailable / no exact match → TVmaze fallback (TV only)
          │             ├─ verified → full overlay (TVmaze)
          │             └─ unavailable → keep provisional identity
          └─ conflict → clear provisional / manual search
```

Provisional IMDb + filename association is not yet proof that the provider ID belongs to that title. Route-only season/episode identification without show ID must not claim a verified show.

## Development and releases

Changes are validated in a branch and PR before merging into `main`. CI tests matching fixtures, UI scripts and `.iinaplgz` archive integrity. New plugin versions must increase both `version` and integer `ghVersion`; the canonical verified CI publisher publishes only the explicitly approved Stable after a merge to `main`. The obsolete parallel publisher is retired.

## Attribution

**Original project:** [Zain-Imam/iina-episode-info](https://github.com/Zain-Imam/iina-episode-info). Copyright © 2026 Zain Imam; MIT licensed. The original author is credited in [LICENSE](LICENSE) and the plugin manifest.

The fork remains linked upstream for selectively reviewing future fixes to subtitle and skip-intro features, while retaining its independent auto-matching and UI implementation.
