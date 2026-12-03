# Velvetfin

Velvetfin gives Jellyfin's web client a modern, cinematic home screen, library browser, and frosted cinema glass theme — with a Featured showcase, personalized rows, an optional desktop navigation sidebar, and redesigned title details while keeping native video playback, subtitles, and playback plugins completely unobstructed.

Administrators set the starting experience for everyone in **Dashboard → Plugins → Velvetfin**, and each person can tailor their own home with the **Customize** button.

> **Version:** `1.0.0.1` · **License:** [GPL-3.0-only](LICENSE) · **Network:** 100% offline (connects only to your Jellyfin server)

## Screenshots

![Velvetfin Home with vertical cards](docs/screenshots/home-vertical.png)

<details>
<summary>More Velvetfin screenshots</summary>

![Home with horizontal cards](docs/screenshots/home-horizontal.png)

![See all with the movie grid and sorting controls](docs/screenshots/see-all.png)

![Movie Details with playback and track controls](docs/screenshots/details.png)

![Personal Customize panel](docs/screenshots/customize.png)

![Velvetfin settings in the Jellyfin Dashboard](docs/screenshots/plugin-settings.png)

</details>

The screenshots use a fictional library featuring open-licensed artwork from [Blender Studio Open Movies](https://studio.blender.org/films/) (CC BY 3.0 / CC BY 4.0, Blender Foundation) and Public Domain classic cinema posters. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Features

**Home**

- A Featured showcase framed at ~74vh on desktop with a frosted-glass thumbnail switcher strip, pause/resume button, high-contrast split hardware-style technical spec badges (`8K UHD`, `4K UHD`, `1080p FULL HD`, `DV HDR`, `HDR 10+`, `ATMOS 7.1`, `DD+ 5.1`, `AAC STEREO`, and more), subtle desktop ambient backdrop glow, visible title and metadata on mobile, and a local **Trailer** button when local trailers exist on your Jellyfin server.
- Rows for Continue Watching, Released This Year, Newly Added Movies, Newly Added Episodes, Because You Watched, My List, Watch It Again, Highly Rated, decades, genres, up to 12 custom pinned Collections/Playlists/Tags, Streaming Services (with offline geometric emblems, accent tones, and optional admin-uploaded local logos), and Your Libraries — all with smooth desktop click-and-drag horizontal scrolling alongside navigation arrows for keyboards and TV remotes.
- An optional collapsible desktop left navigation sidebar (**Customize → Home → Desktop sidebar**, off by default) for one-click access to Home, Favorites, Search, visible libraries, and Customize.
- A **See all** page for every row and on built-in video library views, with reversible sort pills, an inline quick-filter search box, separated filter pills (Unplayed, Played, Favorites, Genre, Year, Rating, and A–Z), Movies/Shows filters, clickable Title + Year card captions, watched checkmarks / unwatched episode count badges, full-bleed artwork with an **Artwork fit** (`Fill frame` / `Fit full`) option, Infinite scroll or 48-title page navigation, and a **Classic view** fallback button.

**The look on every page**

- Refined frosted cinema glass surfaces and elevation highlights carry through Home, Browse, Details, search, settings, the dashboard, and metadata editing, paired with five one-click **Mood** presets (`Cinema`, `OLED Noir`, `Midnight Glass`, `Nordic Frost`, `Velvet Orchid`).
- Native Jellyfin video playback, subtitles, Trickplay scrubbing, and player plugins stay completely unobstructed.
- The dashboard option **Use the Velvetfin look for everyone** sets the default. Each person can turn the look off in Customize to use Jellyfin's standard styling.

**Customize**

- Each person chooses their own rows, row order, custom pinned rows, optional **Desktop sidebar**, libraries, streaming services, Featured titles, motion, card style, **Artwork fit**, card titles, card sizes, and watched badges.
- Hidden libraries stay private to that person and still appear under Your Libraries.
- Each person can pick one of five curated **Mood** presets or customize their accent colour, background, Play button style, corners, and blur.

**Details and previews**

- Compact hover previews on desktop and tap previews on touch screens, displaying clean artwork, localized title, plot description, split hardware technical spec badges, clickable cast links, a local **Trailer** button when local trailers exist, and status actions.
- A redesigned movie and show Details page with high-contrast split technical spec badges, a local **Trailer** button when available on your Jellyfin server, switchable-only track selector pills, a translucent Studio Dossier with clickable Director and Writer links, and inline scrollable **Seasons & Episodes**, **Cast & Crew** (combining Guest Stars), and **More Like This** rails.

**Offline and private**

- Velvetfin contains zero analytics, zero telemetry, and makes zero requests to any external server. Local trailers, fonts, geometric emblems, and optional admin-uploaded service logos are served strictly from your own Jellyfin server.
- Personal choices are stored in Jellyfin's per-user display preferences.

## Compatibility

- Jellyfin server and web client **12.0.x through 12.4.x** (including patch releases).
- If the installed web client is a different version, Velvetfin leaves Jellyfin's standard interface in place and logs one warning.
- Jellyfin's TV layout keeps the standard home.
- Supported clients: desktop web browsers (Chromium >= 108, Firefox >= 115, Safari >= 15.4), Jellyfin Desktop 2.0, and the official Jellyfin Android app WebView. See [docs/clients.md](docs/clients.md).

## Installing

### 1. Plugin repository (recommended)

Add `https://raw.githubusercontent.com/WizardBal/Velvetfin/main/manifest.json` under **Dashboard → Plugins → Repositories**, install **Velvetfin** from the catalog, and restart Jellyfin.

### 2. Manual install (any Jellyfin)

1. Download `Velvetfin-1.0.0.1.zip` from the [Velvetfin releases page](https://github.com/WizardBal/Velvetfin/releases).
2. Find Jellyfin's `plugins` directory:
   - Docker: `/config/plugins`
   - Debian or Ubuntu packages: `/var/lib/jellyfin/plugins`
   - Windows: `%ProgramData%\Jellyfin\Server\plugins`
3. Create a `Velvetfin_1.0.0.1` folder under `plugins` and extract all files from the ZIP directly into it so `Jellyfin.Plugin.Velvetfin.dll`, `meta.json`, and `logo.png` sit directly inside `plugins/Velvetfin_1.0.0.1/`.
4. Restart Jellyfin and confirm that **Velvetfin** shows as **Active** under **Dashboard → Plugins**.

### 3. TrueNAS SCALE app helper

Copy `Velvetfin-1.0.0.1.zip` and `install-velvetfin.sh` into a share, then run:

```bash
sudo bash /mnt/<pool>/<share>/install-velvetfin.sh /mnt/<pool>/<share>/Velvetfin-1.0.0.1.zip
```

The script locates the running Jellyfin container (or accepts `VELVETFIN_CONTAINER=<name>`), refuses downgrades, stages files outside the plugins folder, and restarts the container.

### After installing or updating

Reload Jellyfin on each device.

## Setting it up

### Dashboard defaults

Configure defaults in **Dashboard → Plugins → Velvetfin**:

- whether the Velvetfin home and look are on, and whether each person may switch them off
- Featured source, slide count, and rotation interval
- default rows, row order, and default-hidden libraries
- Streaming Services layout (tiles, service bar, one row per service, or off) and optional local logo uploads (PNG, WebP, JPEG, or offline SVG)
- look defaults, including 5 one-click **Mood** presets or custom accent colour, background, Play button style, and card corners
- **Per-user settings → Manage user settings**: administrators can view, adjust, or reset any user's Velvetfin preferences directly inside the Dashboard plugin page

## Managing artwork

Velvetfin displays the posters, backdrops, and logos already stored in Jellyfin. Use Jellyfin's **Edit Images** screen to manage artwork for any movie or show.

## Updating and uninstalling

- **Updating** preserves all server and per-user settings.
- **Uninstalling:** remove Velvetfin from **Dashboard → Plugins** and restart Jellyfin to return to Jellyfin's standard interface.
- **Downgrading** to an older version is not supported; Jellyfin retains the higher version number.

## FAQ

- **Does this change Android TV, Apple TV, Swiftfin, or other native clients?** No. Velvetfin enhances Jellyfin's web client (desktop browsers, Jellyfin Desktop, and the official Android app's WebView) while leaving native TV and third-party apps untouched.
- **Will a Jellyfin update break my server?** No. Velvetfin checks the installed web client version before mounting and leaves Jellyfin's standard interface active if an unsupported version is detected.
- **Does Velvetfin touch the video player or Intro Skipper?** No. Native Jellyfin playback, subtitles, Trickplay, and playback plugins stay completely unobstructed.
- **Does Velvetfin connect to external servers or send telemetry?** No. Everything is served strictly from your own Jellyfin server.

## Troubleshooting

- **The standard Jellyfin interface shows instead of Velvetfin.** Check the Jellyfin server log for a `[Velvetfin]` warning about the web client version or configuration file.
- **Velvetfin's settings file is unreadable or from a newer version.** Velvetfin leaves the file untouched and steps aside. Repair or restore `plugins/configurations/Jellyfin.Plugin.Velvetfin.xml`, then restart Jellyfin.
- **The page looks out of date after an update.** Reload the browser tab or restart the Jellyfin app.

## Building from source

Install the .NET 10 SDK and Node.js 24.15+, then build from the repository root:

```bash
npm ci
npm run build:check
dotnet build plugin/src/Jellyfin.Plugin.Velvetfin/Jellyfin.Plugin.Velvetfin.csproj -c Release
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/test-bootstrap.md](docs/test-bootstrap.md) for running the full test suites.

## Reporting problems

Use the [security policy](SECURITY.md) to report security vulnerabilities privately.

For bugs and feature requests, open an issue at https://github.com/WizardBal/Velvetfin/issues and include your Jellyfin server/web client version, client browser or app, reproduction steps, and any redacted `[Velvetfin]` log lines.

## License, Privacy & Trademarks

- **License:** Velvetfin is licensed under **GPL-3.0-only** — see [LICENSE](LICENSE).
- **Third-Party Notices:** Bundled Inter font (`SIL OFL 1.1`) and reference component notices are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **Jellyfin Non-Affiliation:** Velvetfin is an independent, community-developed plugin and is **not affiliated with, endorsed by, or sponsored by the Jellyfin project**. Jellyfin is a trademark of the Jellyfin contributors.
- **Third-Party Trademarks:** Any streaming service, studio, network, or media format names referenced for local library metadata matching or technical stream badges are trademarks of their respective owners. Velvetfin ships no third-party logos or copyrighted media artwork.
- **AI-Assisted Development:** Velvetfin is designed, directed, reviewed, and tested on real Jellyfin servers by its maintainer with AI coding-assistant support. All source code is publicly auditable under GPL-3.0-only and verified by automated TypeScript, C#, security, and multi-browser CI tests.

## Changelog

See [plugin/CHANGELOG.md](plugin/CHANGELOG.md) for release notes.
