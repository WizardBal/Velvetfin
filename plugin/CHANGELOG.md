# Velvetfin changelog

What changed in each public release, newest first.

## What's new in 1.0.0.1

- **Streaming Services tiles:** Restored signature per-service ambient color glow and subtle tinted glass borders on Streaming Services tiles (previously masked by the tile readability scrim), with full RTL glow mirroring.
- **Responsive layout & Details polish:** Kept phone landscape See-all tiles wide, refined narrow-viewport hover preview padding so late metadata expands cleanly, and aligned enhanced Details ribbon padding and transparent artwork surfaces across desktop and mobile.
- **Packaging & reliability:** Included `plugin/package/README.md` in reproducible source archives and expanded server-side controller and logo store test coverage.

## What's new in 1.0.0.0

First public release of Velvetfin — a cinematic home screen, library browser, and personal theme plugin for Jellyfin's web client (`12.0.x` through `12.4.x`).

- **Home & Featured showcase:** ~74vh desktop Featured carousel with frosted-glass thumbnail switcher strip, pause/resume toggle, ambient desktop backdrop glow, mobile title and metadata display, local server **Trailer** playback when local trailers exist, and high-contrast split hardware-style technical spec badges (`8K UHD`, `4K UHD`, `1440p QHD`, `1080p FULL HD`, `720p HD`, `480p SD`, `DV HDR`, `HDR 10+`, `HDR 10`, `HDR HLG`, and speaker-icon audio codec + channel badges including `ATMOS 7.1`, `DTS-HD 7.1`, `TRUEHD 7.1`, `DD+ 5.1`, `AAC STEREO`, `STEREO 2.0`, and `MONO 1.0`).
- **Personalized rows & Streaming Services:** Continue Watching, Released This Year, Newly Added Movies and Episodes, Because You Watched, My List, Watch It Again, Highly Rated, Decades, Genres, Your Libraries, up to 12 pinned custom Collections/Playlists/Tags rows, and Streaming Services (with offline geometric emblems, signature accent tones, and optional admin-uploaded local PNG/WebP/JPEG/SVG logos).
- **Browse & built-in video libraries:** Velvetfin Browse on every Home row's **See all** view and on built-in video libraries (`Movies`, `TV Shows`, `Mixed`, `Home Videos`, `Music Videos`), with reversible sort pills, inline title quick-filter search, separated filter pills (Unplayed, Played, Favorites, Genre, Year, Rating, A–Z), Infinite scroll or 48-title page navigation, **Artwork fit** (`Fill frame` / `Fit full`), clickable Title + Year captions, watched/unwatched episode badges, and a one-click **Classic view** fallback.
- **Cinema Details & previews:** Full-bleed Details stage with genre eyebrow, unified facts and split hardware technical spec badges, frosted action bar, switchable-only track selector pills, translucent Studio Dossier with clickable Director and Writer links, and inline scrollable **Seasons & Episodes**, **Cast & Crew** (with Guest Stars), and **More Like This** rails with desktop click-and-drag scrolling and hover arrows. Hover/tap card previews show clean artwork, description text, clickable cast links, local **Trailer** action, and technical spec badges.
- **Frosted cinema glass, 5 Moods & Desktop Sidebar:** Five one-click **Mood** presets (`Cinema`, `OLED Noir`, `Midnight Glass`, `Nordic Frost`, `Velvet Orchid`), customizable accent color, background, Play button style, card sizes across five surfaces, optional collapsible desktop left navigation sidebar, RTL layout mirroring, and live `prefers-reduced-motion` support.
- **Unobstructed native playback:** Jellyfin's native video player, subtitles, Trickplay scrubbing, and playback plugins stay completely untouched.
- **Admin management & reliability:** Dashboard **Per-user settings** management, crash-safe configuration save journal, automatic Jellyfin `12.0.x`–`12.4.x` web client compatibility checking, on-demand lazy chunk loading, and strict zero-external-network privacy.
