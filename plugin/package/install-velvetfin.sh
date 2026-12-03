#!/usr/bin/env bash
# Install Velvetfin into the Jellyfin TrueNAS app.
# sudo bash /mnt/<pool>/<share>/install-velvetfin.sh /mnt/<pool>/<share>/Velvetfin-<version>.zip
set -euo pipefail
if [ "$(id -u)" -ne 0 ]; then
  echo "Please run this with sudo:  sudo bash $0"; exit 1
fi
ZIP="${1:-}"
if [ -z "$ZIP" ]; then
  ZIP=$({ find /mnt -maxdepth 6 -path /mnt/.ix-apps -prune -o -type f -name 'Velvetfin-[0-9]*.zip' -print 2>/dev/null || true; } |
    while IFS= read -r CANDIDATE; do
      BASE=$(basename "$CANDIDATE")
      if [[ "$BASE" =~ ^Velvetfin-([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)\.zip$ ]]; then printf '%s\t%s\n' "${BASH_REMATCH[1]}" "$CANDIDATE"; fi
    done | sort -V -k1,1 | tail -n 1 | cut -f2-)
fi
if [ -z "$ZIP" ] || [ ! -f "$ZIP" ]; then
  echo "Couldn't find Velvetfin-*.zip under /mnt. Copy it into one of your shares first,"
  echo "or give its path: sudo bash $0 /mnt/<pool>/<share>/Velvetfin-<version>.zip"; exit 1
fi
echo "Using $ZIP"
mapfile -t CANDIDATES < <(docker ps --format '{{.Names}}' | grep -i jellyfin || true)
CONTAINER="${VELVETFIN_CONTAINER:-}"
if [ -z "$CONTAINER" ] && [ "${#CANDIDATES[@]}" -gt 1 ]; then
  echo "Found multiple Jellyfin containers. Choose one explicitly:"
  printf '  %s\n' "${CANDIDATES[@]}"
  echo "sudo env VELVETFIN_CONTAINER=<name> bash $0 /mnt/<pool>/<share>/Velvetfin-<version>.zip"; exit 1
fi
if [ -z "$CONTAINER" ] && [ "${#CANDIDATES[@]}" -eq 1 ]; then CONTAINER="${CANDIDATES[0]}"; fi
if [ -z "$CONTAINER" ]; then echo "The Jellyfin app isn't running. Start it under Apps, then run this again."; exit 1; fi
CONFIG=$(docker inspect -f '{{range .Mounts}}{{if and (eq .Destination "/config") .RW}}{{.Source}}{{end}}{{end}}' "$CONTAINER")
if [ -z "$CONFIG" ] || [ ! -d "$CONFIG" ]; then echo "Couldn't find a writable /config mount for $CONTAINER on this host. Check that /config is mounted read-write."; exit 1; fi
OWNER=$(stat -c '%u:%g' "$CONFIG")
echo "Jellyfin container: $CONTAINER"
echo "Jellyfin config:    $CONFIG (owner $OWNER)"
WORK=$(mktemp -d)
STAGING_ROOT=""
STAGED=""
PREVIOUS=""
DEST=""
cleanup() {
  if [ -n "$PREVIOUS" ] && [ -d "$PREVIOUS" ] && [ ! -e "$DEST" ]; then mv "$PREVIOUS" "$DEST"; fi
  if [ -n "$STAGING_ROOT" ] && [ -d "$STAGING_ROOT" ] && [ ! -L "$STAGING_ROOT" ]; then
    # This exact folder was created by this process, outside Jellyfin's discovery tree.
    if [ -z "$PREVIOUS" ] || [ ! -d "$PREVIOUS" ]; then rm -rf -- "$STAGING_ROOT"; fi
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# Validate the flat catalog layout before extracting it. Read the archive once
# so the files extracted are the same files that were inspected.
if ! python3 -c '
import io, pathlib, stat, sys, zipfile
try:
    raw = pathlib.Path(sys.argv[1]).read_bytes()
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        entries = archive.infolist()
        names = [entry.filename for entry in entries]
        # ZipFile normalizes dot segments and platform separators on extraction.
        # Reject those forms first so a disguised flat archive cannot bypass
        # the exact-layout validation below.
        if (len({name.casefold() for name in names}) != len(names) or
            any(not name or entry.orig_filename != name or "\\" in name or ":" in name or name.startswith("/") or
                any(part in ("", ".", "..") for part in (name[:-1] if name.endswith("/") else name).split("/")) or
                stat.S_ISLNK(entry.external_attr >> 16)
                for name, entry in zip(names, entries))):
            raise ValueError("ambiguous archive paths")
        expected = {"Jellyfin.Plugin.Velvetfin.dll", "meta.json", "logo.png", "LICENSE", "Inter-font-license.txt"}
        flat = any(name.casefold() in {item.casefold() for item in expected} for name in names)
        if flat:
            if (len(names) != len(expected) or set(names) != expected or
                len({name.casefold() for name in names}) != len(names) or
                any(entry.is_dir() or stat.S_IFMT(entry.external_attr >> 16) not in (0, stat.S_IFREG) for entry in entries)):
                raise ValueError("invalid flat layout")
        archive.extractall(sys.argv[2])
except (OSError, ValueError, zipfile.BadZipFile):
    sys.exit(1)
' "$ZIP" "$WORK"; then
  echo "That zip doesn't look like a flat Velvetfin package or a readable nested package."; exit 1
fi
mapfile -t SOURCES < <(find "$WORK" -mindepth 1 -maxdepth 1 -type d -name 'Velvetfin_*')
if [ -e "$WORK/Jellyfin.Plugin.Velvetfin.dll" ] || [ -e "$WORK/meta.json" ]; then
  if [ "${#SOURCES[@]}" -ne 0 ] || [ ! -f "$WORK/Jellyfin.Plugin.Velvetfin.dll" ] || [ ! -f "$WORK/meta.json" ] || [ ! -f "$WORK/logo.png" ]; then
    echo "That zip doesn't look like a flat Velvetfin package."; exit 1
  fi
  # The catalog layout has no enclosing folder: the version and identity are
  # read from its metadata, never from an arbitrary archive filename.
  if ! VERSION=$(python3 -c '
import json, re, sys
try:
    with open(sys.argv[1], encoding="utf-8") as f:
        meta = json.load(f)
    version = meta["version"]
    if (meta["name"] != "Velvetfin" or
        meta["guid"].lower() != "7ec9b8b8-51c5-4462-bad0-63ba142c905e" or meta["imagePath"] != "logo.png" or
        not isinstance(version, str) or
        not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+", version) or
        any(int(part) > 65535 for part in version.split("."))):
        raise ValueError("invalid plugin metadata")
    print(version)
except (OSError, ValueError, TypeError, KeyError, AttributeError):
    sys.exit(1)
' "$WORK/meta.json"); then
    echo "That zip doesn't have valid Velvetfin metadata."; exit 1
  fi
  SRC="$WORK"
  NAME="Velvetfin_$VERSION"
else
  if [ "${#SOURCES[@]}" -ne 1 ]; then echo "That zip doesn't look like a Velvetfin package: expected exactly one Velvetfin_* folder."; exit 1; fi
  SRC="${SOURCES[0]}"
  if [ ! -f "$SRC/Jellyfin.Plugin.Velvetfin.dll" ]; then echo "That zip doesn't look like a Velvetfin package."; exit 1; fi
  NAME=$(basename "$SRC")
  if [[ ! "$NAME" =~ ^Velvetfin_([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)$ ]]; then echo "That zip doesn't look like a versioned Velvetfin package."; exit 1; fi
  VERSION="${BASH_REMATCH[1]}"
fi
for OLD in "$CONFIG"/plugins/Velvetfin_*; do
  [ -d "$OLD" ] || continue
  OLDNAME=$(basename "$OLD")
  if [[ "$OLDNAME" =~ ^Velvetfin_([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)$ ]]; then
    INSTALLED="${BASH_REMATCH[1]}"
    if [ "$INSTALLED" != "$VERSION" ] && [ "$(printf '%s\n%s\n' "$INSTALLED" "$VERSION" | sort -V | tail -n 1)" = "$INSTALLED" ]; then
      echo "$INSTALLED is installed; this zip is older ($VERSION). Nothing changed."; exit 1
    fi
  fi
done
if [ ! -d "$CONFIG/plugins" ]; then mkdir -p "$CONFIG/plugins"; chown "$OWNER" "$CONFIG/plugins"; fi
for LEFTOVER in "$CONFIG"/.velvetfin-staging.*; do
  if [ -d "$LEFTOVER" ] && [ ! -L "$LEFTOVER" ] && [[ "$(basename "$LEFTOVER")" =~ ^\.velvetfin-staging\.[A-Za-z0-9]{8}$ ]]; then
    echo "Found staging from an interrupted Velvetfin install: $LEFTOVER (preserved for recovery)."
  fi
done
STAGING_ROOT=$(mktemp -d "$CONFIG/.velvetfin-staging.XXXXXXXX")
STAGED="$STAGING_ROOT/plugin.new"
mkdir "$STAGED"
cp -r "$SRC/." "$STAGED/"
chmod 755 "$STAGED"
chown -R "$OWNER" "$STAGED"
DEST="$CONFIG/plugins/$NAME"
if [ -e "$DEST" ]; then
  PREVIOUS="$STAGING_ROOT/plugin.previous"
  mv "$DEST" "$PREVIOUS"
fi
mv "$STAGED" "$DEST"
STAGED=""
if [ -n "$PREVIOUS" ]; then rm -rf "$PREVIOUS"; PREVIOUS=""; fi
echo "Installed to $DEST"
for OLD in "$CONFIG"/plugins/Velvetfin_*; do
  if [ -d "$OLD" ] && [ "$(basename "$OLD")" != "$NAME" ]; then echo "Jellyfin removes older Velvetfin folders when it starts."; break; fi
done
echo "Restarting Jellyfin..."
docker restart "$CONTAINER" >/dev/null
echo "Done. In about a minute, open Jellyfin > Dashboard > Plugins > Velvetfin."
echo "Reload Jellyfin on each device."
