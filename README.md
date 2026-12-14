# Episode Info Plus for IINA

See movie and episode details while watching in IINA, with automatic matching, subtitles, skip-intro support and adaptive Light/Dark overlays.

[![Stable](https://img.shields.io/badge/Stable-v1.5.0-blue)](https://github.com/olivergiangvu/iina-episode-info-plus/releases/tag/v1.5.0) [![CI](https://github.com/olivergiangvu/iina-episode-info-plus/actions/workflows/episode-info-plus-ci.yml/badge.svg)](https://github.com/olivergiangvu/iina-episode-info-plus/actions/workflows/episode-info-plus-ci.yml)

[Download](https://github.com/olivergiangvu/iina-episode-info-plus/releases/tag/v1.5.0) · [User guide](docs/USER-GUIDE.md) · [Release notes](docs/releases/v1.5.0.md)

## Features

- Five pause themes including Cinematic, with optional Cast, poster, playback controls and spoiler-safe Up Next.
- Automatic matching for local files and supported AIOStreams/Comet/DMM-style streaming titles.
- TMDB details with TVmaze fallback for TV; manual selection for uncertain matches.
- Subtitle and Skip Intro integration, configurable Glass appearance and overlay layout.
- Native macOS Now Playing artwork where supported by IINA.
- Opt-in native PiP rich metadata on pause: poster, movie/episode synopsis, optional cast portraits, adaptive layout and Trakt+ resume status. Native transport controls remain unchanged.
- Read-only PiP skip cue for recognized intro, recap and credits segments; use the existing Option+S shortcut in IINA. No custom clickable PiP buttons.
- Optional authenticated identity handoff from a compatible AIOIINABridge app.
- Interactive candidate selection and optional confirmed-match exchange with [Trakt Scrobbler Plus](https://github.com/olivergiangvu/iina-trakt-scrobbler-plus).

- Assisted matching: discover a confirmed companion match directly in the sidebar, verify it explicitly, and review before replacing an existing identity.

## Screenshots

![Native PiP rich metadata with poster and cast (v1.5.0 RC.1)](docs/screenshots/pip-rich-metadata-rc1.webp)

![Cinematic main-player overlay (v1.5.0 RC.1)](docs/screenshots/main-cinematic-overlay-rc1.webp)

[Full screenshot gallery and capture notes](docs/SCREENSHOTS.md) · [v1.6.0 R&D roadmap](docs/roadmap/v1.6.0-rd.md)

## Install

1. Open **IINA → Settings → Plugins → Install from GitHub**.
2. Enter `olivergiangvu/iina-episode-info-plus`.
3. Install and restart IINA completely (⌘Q).
4. Open **Episode Info+** and configure your TMDB API key and any subtitle provider credentials you use.
5. Play a movie or episode and pause to see the overlay.

You can also install the stable `.iinaplgz` from Releases. Use **v1.5.0 or newer qualified Stable**; v1.3.6 and v1.3.4 are retired incomplete packages.

## Use it

```mermaid
flowchart LR
  A[Play a video] --> B[Match title and episode]
  B --> C[Metadata and artwork]
  C --> D[Pause overlay / Now Playing]
  B -->|Uncertain| E[Manual selection]
```

Choose the correct result in the sidebar if automatic lookup is ambiguous. Adjust appearance, poster layout and optional metadata in the plugin UI. Subtitle and intro availability depends on the selected providers.

## Updates and help

Install updates over the existing Plus plugin; the identifier is unchanged. Back up settings first and keep the original Episode Info disabled rather than deleting it until preferences are confirmed. See [the user guide](docs/USER-GUIDE.md) for setup, matching and troubleshooting.

## Credits

Independent MIT-licensed fork of [Zain Imam's Episode Info](https://github.com/Zain-Imam/iina-episode-info), with original author credited in [LICENSE](LICENSE). Matching concepts inspired by [Trakt Scrobbler Plus](https://github.com/olivergiangvu/iina-trakt-scrobbler-plus).
