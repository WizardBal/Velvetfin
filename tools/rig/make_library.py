"""Generate deterministic, offline Jellyfin libraries for the Velvetfin rig.

The large tier hard-links one ffmpeg-generated clip for every episode. Content
is generated locally; no media or metadata is fetched from the internet.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import tempfile
import zipfile
from datetime import datetime
from xml.sax.saxutils import escape
from pathlib import Path
try:
    from .library_fingerprint import fingerprint
except ImportError:
    from library_fingerprint import fingerprint

HTML_SENTINEL = '<img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" onload="window.__velvetfinXss=true">'


def _run(command: list[str]) -> None:
    result = subprocess.run(command, check=False, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        raise RuntimeError(f"media generation failed ({result.returncode}): {result.stderr.decode('utf-8', 'replace')[-1500:]}")


def generate_clip(path: Path, ffmpeg: str, duration: int = 1) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    captions = []
    for language, text in [("eng", "English fixture caption"), ("jpn", "Japanese fixture caption"), ("und", "Unknown-language fixture caption")]:
        caption = path.parent / (language + ".srt")
        caption.write_text(f"1\n00:00:00,000 --> 00:00:{duration:02d},000\n{text}\n", encoding="utf-8", newline="\n")
        captions.append(caption)
    _run([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
          f"color=c=black:s=160x90:d={duration}:r=8", "-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}",
          "-f", "lavfi", "-i", f"sine=frequency=660:duration={duration}",
          "-i", str(captions[0]), "-i", str(captions[1]), "-i", str(captions[2]),
          "-map", "0:v", "-map", "1:a", "-map", "2:a", "-map", "3:0", "-map", "4:0", "-map", "5:0",
          "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=jpn",
          "-disposition:a:0", "default", "-disposition:a:1", "0",
          "-metadata:s:s:0", "language=eng", "-metadata:s:s:1", "language=jpn", "-metadata:s:s:2", "language=und",
          "-disposition:s:0", "default", "-disposition:s:1", "forced", "-disposition:s:2", "0",
          "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-c:s", "srt", "-shortest", str(path)])


def generate_art(path: Path, ffmpeg: str, color: str, size: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    _run([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
          f"color=c={color}:s={size}:d=0.1,format=rgba", "-frames:v", "1", str(path)])


def _nfo(path: Path, title: str, kind: str, year: int, index: int = 0, season: int = 1, episode: int | None = None) -> None:
    corpus = ["", "x", "Z" * 300, "   ", "مرحبا بالعالم", "mixed RTL שלום", "Family 👨‍👩‍👧‍👦 👍🏽", "e\u0301", "join\u200der", HTML_SENTINEL, "</style><style>body{display:none}</style>", "http://example.invalid/fixture", "W" * 400]
    boundary = escape(corpus[index % len(corpus)])
    rating = ["G", "PG", "PG-13", "R", "NC-17", "Unrated"][index % 6]
    extra = f'<plot>{boundary}</plot><genre>{boundary}</genre><studio>{escape(["Netflix", "Hulu", "Peacock Theatre", "Hulu Japan", "Disney+", ""][index % 6])}</studio><tag>{boundary}</tag><rating>{index % 11}</rating><actor><name>{boundary or "Rig Person"}</name><role>Rig role</role></actor>'
    if kind == "movie":
        date = [f'{year}-01-01', '1900-01-01', '2024-02-29', f'{year}-12-31T23:59:59', '', f'{datetime.now().year + 1}-01-01'][index % 6]
        premiere = f'<premiered>{date}</premiered>' if date else ''
        body = f'<movie><title>{escape(title)}</title><year>{year}</year>{premiere}{extra}<mpaa>{rating}</mpaa><uniqueid type="imdb">tt{index:07d}</uniqueid><set>Rig Franchise {index // 7}</set></movie>'
        target = path.with_suffix(".nfo")
    else:
        body = f'<episodedetails><title>{escape(title)}</title><season>{season}</season><episode>{episode if episode is not None else index + 1}</episode><aired>{year}-01-01</aired>{extra}<mpaa>{rating}</mpaa></episodedetails>'
        target = path.with_suffix(".nfo")
    target.write_text('<?xml version="1.0" encoding="utf-8"?>\n' + body + "\n", encoding="utf-8")


def _route_media(destination: Path, ffmpeg: str, clip: Path, poster: Path, backdrop: Path) -> tuple[list, int]:
    """Populate extra native route types with generated, entirely local media."""
    libraries = [('Music', 'music'), ('Home Videos', 'homevideos'), ('Books', 'books'), ('Music Videos', 'musicvideos'), ('Mixed', 'mixed')]
    count = 0
    music = destination / 'Music' / 'Fixture Artist' / 'Fixture Album'
    music.mkdir(parents=True)
    for track in [1, 2]:
        target = music / f'{track:02d} Fixture Track.flac'
        _run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=45',
              '-metadata', f'title=Fixture Track {track}', '-metadata', 'album=Fixture Album', '-metadata', 'artist=Fixture Artist',
              '-metadata', 'album_artist=Fixture Artist', '-metadata', 'genre=Fixture Genre', '-metadata', f'track={track}', str(target)])
        target.with_suffix('.lrc').write_text('[00:00.00]Fixture lyric\n[00:10.00]Locally generated music\n', encoding='utf-8')
        count += 1
    photos = destination / 'Home Videos' / 'Photos'
    photos.mkdir(parents=True)
    for name, source in [('Fixture Landscape', backdrop), ('Fixture Portrait', poster)]:
        shutil.copyfile(source, photos / (name + '.jpg')); count += 1
    for folder, title, kind in [('Home Videos', 'Fixture Clip', 'Video'), ('Music Videos', 'Fixture Performance', 'MusicVideo'), ('Mixed', 'Fixture Mixed Movie', 'Movie')]:
        target = destination / folder / title / (title + '.mkv')
        target.parent.mkdir(parents=True)
        shutil.copyfile(clip, target); count += 1
        if kind == 'Movie': _nfo(target, title, 'movie', datetime.now().year, 10002)
        elif kind == 'MusicVideo': target.with_suffix('.nfo').write_text('<musicvideo><title>Fixture Performance</title><artist>Fixture Artist</artist><album>Fixture Album</album><genre>Fixture Genre</genre></musicvideo>', encoding='utf-8')
        shutil.copyfile(poster, target.parent / 'poster.jpg')
        shutil.copyfile(backdrop, target.parent / 'backdrop.jpg')
    books = destination / 'Books'
    books.mkdir()
    contents = {
        'mimetype': 'application/epub+zip',
        'META-INF/container.xml': '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
        'OEBPS/content.opf': '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">urn:velvetfin:fixture:book</dc:identifier><dc:title>Fixture Book</dc:title><dc:creator>Fixture Author</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest><spine><itemref idref="chapter"/></spine></package>',
        'OEBPS/chapter.xhtml': '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Fixture Book</title></head><body><h1>Fixture Book</h1><p>This local chapter verifies the native book reader.</p></body></html>',
        'OEBPS/nav.xhtml': '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><h1>Contents</h1><ol><li><a href="chapter.xhtml">Fixture Book</a></li></ol></nav></body></html>'
    }
    with zipfile.ZipFile(books / 'Fixture Book.epub', 'w') as archive:
        for name, content in contents.items(): archive.writestr(zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0)), content.encode('utf-8'))
    count += 1
    spoken = books / 'Fixture Audio Book'
    spoken.mkdir()
    _run([ffmpeg, '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=45', '-c:a', 'aac', '-b:a', '48k',
          '-metadata', 'title=Fixture Audio Book', '-metadata', 'album=Fixture Audio Book', '-metadata', 'artist=Fixture Narrator', str(spoken / 'Fixture Audio Book.m4b')])
    count += 1
    return libraries, count


def generate_library(destination: Path, tier: str, ffmpeg: str = "ffmpeg", *, route_media: bool = False) -> dict:
    """Create empty/small/medium/large media tree and return its manifest."""
    if route_media and tier not in ('medium', 'large'):
        raise ValueError('Route media requires the populated medium or large tier')
    if destination.exists() and any(destination.iterdir()):
        raise FileExistsError(f"destination is not empty: {destination}")
    destination.mkdir(parents=True, exist_ok=True)
    manifest = {"tier": tier, "libraries": [], "itemCount": 0, "titleCount": 0, "episodeCount": 0,
                "hardlinkCount": 0, "generatedBy": "tools/rig/make_library.py"}
    if tier == "empty":
        manifest["fixtureFormat"] = 2
        manifest["fileFingerprint"] = fingerprint(destination)
        (destination / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n")
        return manifest

    movies = {"small": 36, "medium": 1700, "large": 10000}[tier]
    series = {"small": 10, "medium": 300, "large": 2500}[tier]
    episodes_per_series = {"small": 2, "medium": 4, "large": 40}[tier]
    route_libraries = []
    with tempfile.TemporaryDirectory(prefix="velvetfin-library-", dir=destination.parent) as scratch:
        movie_template = Path(scratch) / "movie.mkv"
        episode_template = Path(scratch) / "episode.mkv"
        poster_template = Path(scratch) / "poster.jpg"
        backdrop_template = Path(scratch) / "backdrop.jpg"
        logo_template = Path(scratch) / "logo.png"
        dark_logo_template = Path(scratch) / "dark-logo.png"
        transparent_logo_template = Path(scratch) / "transparent-logo.png"
        tiny_logo_template = Path(scratch) / "tiny-logo.png"
        huge_logo_template = Path(scratch) / "huge-logo.png"
        generate_clip(movie_template, ffmpeg)
        generate_clip(episode_template, ffmpeg)
        resume_template = Path(scratch) / "resume.mkv"
        if tier == "small": generate_clip(resume_template, ffmpeg, 30)
        generate_art(poster_template, ffmpeg, "0x26344a", "600x900")
        generate_art(backdrop_template, ffmpeg, "0x182030", "1280x720")
        generate_art(logo_template, ffmpeg, "white@0.95", "800x310")
        generate_art(dark_logo_template, ffmpeg, "0x080808", "800x310")
        generate_art(transparent_logo_template, ffmpeg, "white@0.25", "800x310")
        generate_art(tiny_logo_template, ffmpeg, "white", "16x16")
        generate_art(huge_logo_template, ffmpeg, "white", "8000x256")
        link_pools: dict[Path, list] = {}
        def hardlink(source: Path, target: Path) -> None:
            # NTFS limits one file to 1,024 links. Shard the tiny source every
            # 900 links; a 100,000-episode tier still stores only ~112 clips.
            pool = link_pools.setdefault(source, [source, 0, 0])
            if pool[1] >= 900:
                pool[2] += 1
                pool[0] = source.with_name(source.stem + f"-shard-{pool[2]}" + source.suffix)
                shutil.copyfile(source, pool[0])
                pool[1] = 0
            os.link(pool[0], target)
            pool[1] += 1
        for index in range(movies):
            title = ["Night Harbor", HTML_SENTINEL, "東京の物語", "مرحبا بالعالم",
                     "A\u200bZeroWidth Film", "Family 👨‍👩‍👧‍👦"][index % 6] if index < 6 else f"Fixture Movie {index:05d}"
            if index == 6: title = "Long title " + "Z" * 290
            if index == 8: title = "Case Variant"
            if index == 9: title = "case variant"
            safe_title = f"Fixture Movie {index:05d}"
            folder = destination / "Movies" / f"{safe_title} ({2000 + index % 25})"
            folder.mkdir(parents=True, exist_ok=True)
            target = folder / f"{safe_title}.mkv"
            if tier == "large": hardlink(movie_template, target)
            else: shutil.copyfile(movie_template, target)
            year = [datetime.now().year, datetime.now().year + 1, 1900, 2000, 2024][index % 5]
            _nfo(target, title, "movie", year, index)
            if index % 13 != 7: shutil.copyfile(poster_template, folder / "poster.jpg")
            if index % 13 != 11: shutil.copyfile(backdrop_template, folder / "backdrop.jpg")
            logo = {0: logo_template, 4: dark_logo_template, 8: transparent_logo_template,
                    12: tiny_logo_template, 16: huge_logo_template, 28: transparent_logo_template, 32: dark_logo_template}.get(index % 36)
            if logo: shutil.copyfile(logo, folder / "logo.png")
            if index % 36 == 20: (folder / "logo.png").write_bytes(bytes([0, 1, 2, 3]))
            manifest["itemCount"] += 1
            manifest["titleCount"] += 1

        for index in range(series):
            title = ["Astercoil Test", "Velmora Test", "Quorim Test", "Plain Test"][index % 4] if index < 4 else f"Fixture Series {index:05d}"
            root = destination / "TV Shows" / f"{title} ({2020 + index % 6})"
            root.mkdir(parents=True, exist_ok=True)
            status = "Ended" if index % 5 == 4 else "Continuing"
            studio = ["Netflix", "HBO", "Prime Video", "Apple TV+", "Hulu", "Paramount+", "Disney+", "Showtime", "Peacock", "PBS"][index % 10]
            genre = "Anime" if index % 10 == 0 else "Fixture Drama"
            (root / "tvshow.nfo").write_text(f'<tvshow><title>{title}</title><status>{status}</status><studio>{escape(studio)}</studio><genre>{genre}</genre><tag>Rig Featured</tag><mpaa>PG</mpaa></tvshow>\n', encoding="utf-8")
            if index % 7 != 5: shutil.copyfile(poster_template, root / "poster.jpg")
            if index % 7 != 6: shutil.copyfile(backdrop_template, root / "backdrop.jpg")
            manifest["titleCount"] += 1
            episode_count = 1000 if tier == "large" and index == 0 else 39 if tier == "large" and 1 <= index <= 960 else episodes_per_series
            for ep in range(1, episode_count + 1):
                season = 0 if index % 10 == 2 else 1
                number = ep
                if index % 10 in (1, 3) and ep > episode_count // 2:
                    season = 2 if index % 10 == 1 else 3
                    number = ep - episode_count // 2
                season_root = root / f"Season {season:02d}"
                season_root.mkdir(exist_ok=True)
                target = season_root / f"{title} S{season:02d}E{number:03d}.mkv"
                if tier == "large":
                    try:
                        hardlink(episode_template, target)
                    except OSError as exc:
                        raise RuntimeError(f"large tier requires hardlink support for low disk use: {exc}") from exc
                else:
                    # Both sequential playback fixtures need enough real time for
                    # the browser to auto-advance and persist the successor.
                    shutil.copyfile(resume_template if tier == "small" and index == 0 and ep in (1, 2) else episode_template, target)
                _nfo(target, f"Episode {ep}", "episode", datetime.now().year if index % 3 == 0 else 2020 + index % 6, ep - 1, season, number)
                # A local episode image avoids Jellyfin spawning an extractor
                # for every one-second clip while scanning large tiers.
                if tier == "large": hardlink(backdrop_template, target.with_suffix(".jpg"))
                else: shutil.copyfile(backdrop_template, target.with_suffix(".jpg"))
                manifest["itemCount"] += 1
                manifest["episodeCount"] += 1
                if tier == "large": manifest["hardlinkCount"] += 1

        if tier == "small":
            for name in ["Mixed", "Hidden Movies"]:
                folder = destination / name / ("Rig " + name + " Movie")
                folder.mkdir(parents=True)
                target = folder / "fixture.mkv"
                shutil.copyfile(movie_template, target)
                _nfo(target, "Rig " + name + " Movie", "movie", datetime.now().year, 10001)
                shutil.copyfile(poster_template, folder / "poster.jpg")
                shutil.copyfile(backdrop_template, folder / "backdrop.jpg")
                manifest["itemCount"] += 1; manifest["titleCount"] += 1
            music = destination / "Music" / "Rig Artist" / "Rig Album"
            music.mkdir(parents=True)
            for track in [1, 2]:
                _run([ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-metadata", f"title=Rig Track {track}", "-metadata", "album=Rig Album", "-metadata", "artist=Rig Artist", "-metadata", f"track={track}", str(music / f"{track:02d} Rig Track.flac")])
                manifest["itemCount"] += 1; manifest["titleCount"] += 1
            (destination / "Empty Library").mkdir()

        if route_media:
            route_libraries, added = _route_media(destination, ffmpeg, movie_template, poster_template, backdrop_template)
            manifest['itemCount'] += added; manifest['titleCount'] += added
            manifest['rigLibraries'] = [('Movies', 'movies'), ('TV Shows', 'tvshows')] + route_libraries
            manifest['routeMedia'] = True

    # Local markers are independent of Jellyfin's metadata downloaders.
    all_libraries = ["Movies", "TV Shows"] + (["Mixed", "Hidden Movies", "Music", "Empty Library"] if tier == "small" else []) + [name for name, _ in route_libraries]
    (destination / "library-index.json").write_text(json.dumps({"libraries": all_libraries,
        "internetProviders": False, "titleCount": manifest["titleCount"]}, indent=2) + "\n", encoding="utf-8")
    manifest["libraries"] = all_libraries
    manifest["corpus"] = {"audioLanguages": ["eng", "jpn"], "subtitles": ["eng-default", "jpn-forced", "und"],
        "series": ["continuing", "ended", "specials-only", "multiple-seasons", "missing-season"],
        "logos": ["light", "dark", "transparent", "16px", "8000px", "corrupt", "missing"],
        "thousandEpisodeSeries": tier == "large"}
    manifest["fixtureFormat"] = 2
    manifest["fileFingerprint"] = fingerprint(destination)
    (destination / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--tier", choices=("empty", "small", "medium", "large"), default="small")
    parser.add_argument("--ffmpeg", default=os.environ.get("FFMPEG", shutil.which("ffmpeg") or "ffmpeg"))
    parser.add_argument("--route-media", action="store_true", help="add offline books, audio, photos and video route content to a medium/large fixture")
    args = parser.parse_args()
    result = generate_library(args.destination, args.tier, args.ffmpeg, route_media=args.route_media)
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
