# User guide — Episode Info Plus

[Home](../README.md) · [Stable download](https://github.com/olivergiangvu/iina-episode-info-plus/releases/tag/v1.5.0)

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

## 3. Cinematic and interactive matching

Select Cinematic under Overlay → Theme. Synopsis, Artwork and Controls can be toggled; Cast uses the same On the Card setting as other themes. Up Next is hidden until requested. IINA's own floating controls may briefly overlap the overlay.

Enable Automatic Lookup and Ask on pause when matching is uncertain to choose verified candidates directly on the video. If no safe candidates are available, use manual search in the sidebar.

### Native PiP rich metadata

[See real macOS screenshots of native PiP, the main overlay and skip cue](SCREENSHOTS.md).

Enable **PiP Rich Metadata Overlay**, with Synopsis and Cast as desired. Pause in native PiP to see the metadata card; resume to dismiss it. Poster and cast bitmaps use optional local FFmpeg (`brew install ffmpeg` if needed); missing art or FFmpeg falls back to text. Long descriptions are shortened to fit. During a recognized skip segment, the read-only cue indicates the existing Option+S shortcut. Custom clickable PiP buttons are not supported; shortcut behavior outside active IINA may vary.

## 4. Share a confirmed match with Trakt+

Install [Trakt Scrobbler Plus](https://github.com/olivergiangvu/iina-trakt-scrobbler-plus) v0.2.11 or later if you want to share a manually confirmed match. After making a manual selection, select **Use confirmed Episode Info+ match** in the Trakt+ plugin menu, review the result and Apply. For the reverse direction, apply Manual Correction in Trakt+, then choose **Use confirmed Trakt+ match** in the EP+ menu. Use the same player and playlist entry within five minutes. Both plugins reverify IDs; unsupported mpv versions or missing proof leave ordinary independent operation unchanged. No token or raw media URL is exchanged.

### Assisted matching

A confirmed match from the other Plus plugin appears automatically in the sidebar for the same playback entry. The card distinguishes available, matching and differing identities. Select **Verify & use match** to request independent provider verification. A differing match requires explicit replacement. Cinematic's **Reserve space for IINA controls** setting is on by default; disable it if the native OSC is positioned elsewhere. Discovery itself uses local player data, not background provider requests. The five-minute claim lifetime remains unchanged.

## 5. Update or troubleshoot

Use IINA's update mechanism or install the latest stable package over the existing Plus plugin. Quit with ⌘Q and reopen. Use v1.5.0, not retired v1.3.6 or v1.3.4.

| Symptom | Check |
| --- | --- |
| No metadata | TMDB key, network, correct title/episode, provider availability |
| Wrong show | Select correct series and year manually; avoid trusting filename alone |
| No overlay | Plugin enabled, pause state and overlay settings |
| No artwork in macOS | Verified artwork, current stable package and IINA support |
| No subtitles / intro | Provider configuration and content availability |
| Preferences missing | Restore backed-up settings; do not delete the original plugin until verified |

Report OS, IINA and plugin versions, a redacted title/episode example and the affected feature. Never share API keys or signed stream URLs. [Release history](https://github.com/olivergiangvu/iina-episode-info-plus/releases).
