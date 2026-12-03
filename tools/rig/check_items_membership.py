"""Check recursive ParentId + Ids filtering against a disposable Jellyfin server.

Run with ``python tools/rig/check_items_membership.py --runtime PATH``. This
creates a temporary database and three tiny local media items, and never uses
the owner's server or changes the selected runtime. The result is a diagnostic
API contract check, not plugin release qualification.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import urllib.parse

from make_library import generate_clip
from rig import RigApi, _require, setup_server, wait_healthy, write_network_config


ROOT = Path(__file__).resolve().parents[2]


def query(api, **params):
    return _require(api, 'GET', '/Items?' + urllib.parse.urlencode({'userId': api.user_id, **params}))['Items']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime', type=Path, required=True)
    args = parser.parse_args()
    runtime = args.runtime.resolve(strict=True)
    exe = runtime / 'jellyfin.exe'
    if not exe.is_file() or not (runtime / 'jellyfin-web').is_dir():
        raise RuntimeError('Expected a Jellyfin Windows runtime with jellyfin.exe and jellyfin-web')
    out = ROOT / '.test-results'
    out.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='membership-probe-', dir=out) as temp:
        run = Path(temp)
        library = run / 'library'
        media = [library / 'Movies' / 'Visible Movie (2020)' / 'Visible Movie (2020).mkv',
                 library / 'Movies' / 'Other Movie (2020)' / 'Other Movie (2020).mkv',
                 library / 'Hidden Movies' / 'Hidden Movie (2020)' / 'Hidden Movie (2020).mkv',
                 library / 'TV Shows' / 'Visible Show' / 'Season 01' / 'Visible Show - S01E01.mkv']
        clip = run / 'clip.mkv'
        generate_clip(clip, str(runtime / 'ffmpeg.exe') if (runtime / 'ffmpeg.exe').is_file() else 'ffmpeg')
        for item in media:
            item.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(clip, item)
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            port = listener.getsockname()[1]
        data = run / 'data'
        config = data / 'config'
        write_network_config(config, port)
        args = [str(exe), '--datadir', str(data), '--configdir', str(config), '--cachedir', str(data / 'cache'),
                '--logdir', str(data / 'log'), '--webdir', str(runtime / 'jellyfin-web')]
        if (runtime / 'ffmpeg.exe').is_file():
            args += ['--ffmpeg', str(runtime / 'ffmpeg.exe')]
        dead_proxy = 'http://127.0.0.1:9'
        env = dict(os.environ, HTTP_PROXY=dead_proxy, HTTPS_PROXY=dead_proxy, ALL_PROXY=dead_proxy,
                   http_proxy=dead_proxy, https_proxy=dead_proxy, all_proxy=dead_proxy,
                   NO_PROXY='127.0.0.1,localhost,::1', no_proxy='127.0.0.1,localhost,::1')
        base = f'http://127.0.0.1:{port}'
        with (run / 'server.log').open('w', encoding='utf-8') as log:
            proc = subprocess.Popen(args, cwd=runtime, env=env, stdout=log, stderr=subprocess.STDOUT,
                                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            try:
                if not wait_healthy(base, proc):
                    raise RuntimeError('Disposable Jellyfin server did not become healthy')
                api = RigApi(base)
                setup_server(api, library, len(media), run / 'people.json', scan_timeout=180)
                version = _require(api, 'GET', '/System/Info/Public')['Version']
                views = {v['Name']: v['Id'] for v in _require(api, 'GET', f'/UserViews?userId={api.user_id}')['Items']}
                movies = query(api, ParentId=views['Movies'], IncludeItemTypes='Movie', Recursive='true', Limit=30)
                hidden_movies = query(api, ParentId=views['Hidden Movies'], IncludeItemTypes='Movie', Recursive='true', Limit=30)
                episodes = query(api, ParentId=views['TV Shows'], IncludeItemTypes='Episode', Recursive='true', Limit=30)
                if (len(movies), len(hidden_movies), len(episodes)) != (2, 1, 1):
                    raise AssertionError(f'Unexpected fixture counts: {len(movies)}, {len(hidden_movies)}, {len(episodes)}')
                visible = movies[0]['Id']
                visible2 = movies[1]['Id']
                hidden = hidden_movies[0]['Id']
                episode = episodes[0]['Id']
                id_checks = []
                for parent_name, requested, expected in [
                    ('Movies', [visible], {visible}),
                    ('Movies', [hidden], set()),
                    ('Movies', [visible, hidden, episode], {visible}),
                    ('Hidden Movies', [visible, hidden, episode], {hidden}),
                    ('TV Shows', [visible, hidden, episode], {episode}),
                ]:
                    result = query(api, ParentId=views[parent_name], Ids=','.join(requested), Recursive='true',
                                   EnableImages='false', EnableUserData='false', EnableTotalRecordCount='false', Limit=len(requested))
                    actual = {item['Id'] for item in result}
                    id_checks.append({'library': parent_name, 'requestedCount': len(requested),
                                      'expectedCount': len(expected), 'actualCount': len(actual), 'passed': actual == expected})
                scan_checks = []
                all_fixture_ids = {visible, visible2, hidden, episode}
                for include_types in ['Movie,Episode', None]:
                    for parent_name, expected in [('Movies', {visible, visible2}), ('Hidden Movies', {hidden}), ('TV Shows', {episode})]:
                        found, totals = [], []
                        for start in range(20):
                            params = {'userId': api.user_id, 'ParentId': views[parent_name], 'Recursive': 'true',
                                      'StartIndex': start, 'Limit': 1, 'EnableImages': 'false', 'EnableUserData': 'false',
                                      'EnableTotalRecordCount': 'true', 'SortBy': 'SortName', 'SortOrder': 'Ascending'}
                            if include_types:
                                params['IncludeItemTypes'] = include_types
                            page = _require(api, 'GET', '/Items?' + urllib.parse.urlencode(params))
                            totals.append(page.get('TotalRecordCount'))
                            if not page['Items']:
                                break
                            found.extend(item['Id'] for item in page['Items'])
                        actual = set(found)
                        passed = (expected.issubset(actual) and not actual.intersection(all_fixture_ids - expected)
                                  and len(found) == len(actual) and all(n == len(found) for n in totals))
                        scan_checks.append({'library': parent_name, 'types': include_types or 'all',
                                            'expectedFixtureCount': len(expected), 'actualCount': len(found),
                                            'stableTotal': all(n == len(found) for n in totals), 'passed': passed})
                print(json.dumps({'serverVersion': version, 'parentAndIds': id_checks, 'parentOnlyPaged': scan_checks}, indent=2))
                if not all(c['passed'] for c in scan_checks):
                    raise AssertionError('Paged ParentId-only enumeration did not enforce expected membership')
            finally:
                proc.terminate()
                try:
                    proc.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)


if __name__ == '__main__':
    main()
