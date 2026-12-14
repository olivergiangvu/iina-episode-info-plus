# User guide — Episode Info Plus

[Home](../README.md) · [Stable download](https://github.com/olivergiangvu/iina-episode-info-plus/releases/tag/v1.3.7)

## 1. Install and configure

Use the README installation steps. Open Episode Info+ in the IINA plugins panel and check the TMDB API key and provider settings. Configure subtitle services only if you use them. Back up existing preferences before migration from the original Episode Info; keep it disabled until the Plus configuration is confirmed.

## 2. Watch and customize

Play a movie or episode and pause to show its information. Use the sidebar for lookup and manual selection. The plugin combines verified playback identity with TMDB metadata, using TVmaze as a TV fallback where appropriate.

| Feature | How to use |
| --- | --- |
| Incorrect title | Search manually; verify title, year and episode before selection |
| Overlay | Adjust available appearance, shade, width and poster position settings |
| Cast / Up Next | Enable when desired; extra provider requests may be needed |
| Subtitles / Skip Intro | Configure supported providers; results depend on availability |
| Now Playing artwork | Use a verified match with artwork; IINA/macOS support affects refresh |

A compatible AIOIINABridge app can provide authenticated identity context, but it is not needed for ordinary local-file usage. Missing provider data is not invented.

## 3. Update or troubleshoot

Use IINA's update mechanism or install the latest stable package over the existing Plus plugin. Quit with ⌘Q and reopen. Use v1.3.7, not retired v1.3.6 or v1.3.4.

| Symptom | Check |
| --- | --- |
| No metadata | TMDB key, network, correct title/episode, provider availability |
| Wrong show | Select correct series and year manually; avoid trusting filename alone |
| No overlay | Plugin enabled, pause state and overlay settings |
| No artwork in macOS | Verified artwork, current stable package and IINA support |
| No subtitles / intro | Provider configuration and content availability |
| Preferences missing | Restore backed-up settings; do not delete the original plugin until verified |

Report OS, IINA and plugin versions, a redacted title/episode example and the affected feature. Never share API keys or signed stream URLs. [Release history](https://github.com/olivergiangvu/iina-episode-info-plus/releases).
