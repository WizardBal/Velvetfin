# Third-Party Notices & Legal Information

## Velvetfin License

Velvetfin is free software licensed under the **GNU General Public License,
Version 3 only (`GPL-3.0-only`)**. See [LICENSE](LICENSE) for the complete
license text.

Copyright (C) 2026 Velvetfin contributors.

Velvetfin is distributed in the hope that it will be useful, but **WITHOUT ANY
WARRANTY**; without even the implied warranty of MERCHANTABILITY or FITNESS FOR
A PARTICULAR PURPOSE. See the GNU General Public License for more details.

## Jellyfin Non-Affiliation & Trademark Notice

Velvetfin is an independent, community-developed plugin and is **not affiliated
with, endorsed by, or sponsored by the Jellyfin project**. Jellyfin is a
trademark of the Jellyfin contributors.

## Third-Party Trademarks

Streaming service, network, studio, and media-format names referenced by
Velvetfin solely for local Jellyfin library metadata matching or technical
stream labeling (such as HDR10, Dolby Vision, Atmos, DTS, Netflix, HBO, Prime
Video, Apple TV, Hulu, Paramount+, Disney+, Showtime, and Peacock) are
trademarks or registered trademarks of their respective owners.

Velvetfin ships **no third-party brand logos, trademarks, or copyrighted media
artwork**. Built-in Streaming Services tiles use original, abstract geometric
glyphs; optional custom service logos are supplied locally by the server
administrator on their own Jellyfin server.

## Bundled & Referenced Components

### Inter Font (`inter.woff2`)
- **Copyright:** Copyright 2016 The Inter Project Authors (`https://github.com/rsms/inter`)
- **License:** SIL Open Font License, Version 1.1 (`OFL-1.1`)
- **License file:** [plugin/src/Jellyfin.Plugin.Velvetfin/Assets/inter-OFL.txt](plugin/src/Jellyfin.Plugin.Velvetfin/Assets/inter-OFL.txt) (also packaged as `Inter-font-license.txt` inside every plugin release archive).

### Jellyfin Server APIs (`Jellyfin.Controller`, `Jellyfin.Model`)
- **Usage:** Compile-time NuGet references only (`ExcludeAssets="runtime"`, `PrivateAssets="all"`). Not redistributed inside Velvetfin release binaries; supplied at runtime by the user's Jellyfin Server.
- **License:** GPL-2.0-only / GPL-3.0-only (Jellyfin contributors).

### Test-Only `jellyfin-web` Fixtures (`tools/fixtures/jellyfin/`)
- **Usage:** Automated unit and browser regression tests only. Never compiled into or distributed inside Velvetfin plugin binaries.
- **License:** GPL-2.0-or-later (Jellyfin contributors).

## Privacy & Network Guarantee

Velvetfin contains **no analytics, no telemetry, and no external network
connections**. Every script, stylesheet, font, icon, and optional admin-uploaded
logo is served exclusively from the user's own Jellyfin server.
