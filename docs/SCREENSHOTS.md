# Native PiP and Cinematic overlay — screenshot gallery

Actual macOS screenshots from the v1.5.0 development and acceptance cycle, 14 December 2026. Images are resized/re-encoded for documentation, not mockups. RC.3 passed final visual acceptance; no new RC.3 or Stable screenshot was supplied. Earlier RC screenshots illustrate the feature, not the final synopsis behavior.

## Native PiP rich metadata (RC.1)

![Native PiP with poster, synopsis, Trakt resume status and cast portraits](screenshots/pip-rich-metadata-rc1.webp)

Poster, description and cast are rendered inside native PiP. The card is read-only; macOS owns the transport controls.

## Main-player Cinematic overlay (RC.1)

![IINA main window with Cinematic metadata card, cast, Resume, Up Next and Skip Intro](screenshots/main-cinematic-overlay-rc1.webp)

The main player retains the interactive WebView overlay independently of PiP.

## Native PiP skip cue (RC.1)

![Native PiP displaying Skip intro available and Option+S hint](screenshots/pip-skip-hint-rc1.webp)

During a recognized segment, the cue displays the existing Option+S shortcut. It is not a clickable button.

## Synopsis refinement (RC.2, historical)

![The Gilded Age native PiP synopsis and cast, before final four-line refinement](screenshots/pip-synopsis-rc2.webp)

This image documents the remaining truncation issue that prompted RC.3. Do not use it as evidence of final text fitting. RC.3 was subsequently accepted by the owner for long synopsis, resize and resume cleanup; Stable preserves its runtime bytes.

[Stable release](releases/v1.5.0.md) · [User guide](USER-GUIDE.md)
