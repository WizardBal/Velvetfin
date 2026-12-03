"""Capture native observations for an owned disk-full recovery phase.

The caller provisions the data directory and its plugin mount. This module
never creates, removes, or repairs that mount; it rejects an unbound target.
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import subprocess
import shutil

from rig import OfflineSampler, RigApi, choose_port, owned_listener, wait_healthy, write_network_config
from offline_webroot import prepare_offline_webroot, verify_offline_webroot

RUNTIMES = ('12.0', '12.1', '12.2', '12.3')


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def runtime_hashes(runtime):
    runtime = Path(runtime).resolve(strict=True)
    result = {}
    for path in sorted(runtime.rglob('*')):
        if path.is_symlink() or getattr(path, 'is_junction', lambda: False)() or not path.resolve().is_relative_to(runtime):
            raise ValueError('Runtime contains a link or escaping path: ' + str(path))
        if path.is_file():
            result[path.relative_to(runtime).as_posix()] = digest(path)
    if not {'jellyfin.exe', 'ffmpeg.exe'} <= result.keys():
        raise ValueError('Runtime executable or ffmpeg missing')
    return result


def observe(runtime, minor, data, plugin_target, output, expected_dll, baseline=False):
    """Run a real server and retain raw HTTP bodies, process log and identity.

    A caller must verify the mounted VHD's identity independently. Resolving the
    plugins path here binds this process to exactly the caller's target.
    """
    runtime, data, target, output = map(lambda p: Path(p).resolve(),
                                        (runtime, data, plugin_target, output))
    if minor not in RUNTIMES:
        raise ValueError('Unexpected runtime minor')
    if (data / 'plugins').resolve(strict=True) != target:
        raise ValueError('Native plugin mount does not resolve to owned target')
    output.mkdir(parents=True, exist_ok=False)
    dlls = list(target.glob('Velvetfin_*/Jellyfin.Plugin.Velvetfin.dll'))
    matches = [p for p in dlls if digest(p) == expected_dll]
    if len(matches) != 1:
        raise ValueError('Expected plugin DLL is not uniquely present')
    shutil.copy2(matches[0], output / 'installed.dll')
    port_file = data / 'disk-full-port.txt'
    if baseline:
        port = choose_port(); port_file.write_text(str(port), encoding='ascii')
        write_network_config(data / 'config', port)
    else:
        port = int(port_file.read_text(encoding='ascii'))
    # Prepare in a phase-owned staging directory, preserving the one actual
    # config used by all three starts once its bytes have been established.
    from native_logging import prepare as prepare_logging, verify as verify_logging
    logging_profile = prepare_logging(runtime, output / 'logging-prepared', output)
    configured = data / 'config' / 'logging.json'
    staged = output / 'logging-prepared' / 'logging.json'
    if configured.exists():
        if configured.is_symlink() or configured.read_bytes() != staged.read_bytes():
            raise ValueError('Existing native logging configuration changed')
    else:
        shutil.copyfile(staged, configured)
    logging_profile['configured'] = str(configured)
    logging_profile['verification'] = verify_logging(logging_profile)
    if not logging_profile['verification']['passed']:
        raise ValueError('Native logging configuration failed verification')
    (output / 'native-logging-verification.json').write_text(json.dumps(logging_profile, indent=2) + '\n', encoding='utf-8')
    runtime_start = runtime_hashes(runtime)
    (output / 'runtime-start.json').write_text(json.dumps(runtime_start, indent=2) + '\n', encoding='utf-8')
    web, profile = prepare_offline_webroot(runtime / 'jellyfin-web', output)
    command = [str(runtime / 'jellyfin.exe'), '--datadir', str(data),
               '--configdir', str(data / 'config'), '--cachedir', str(data / 'cache'),
               '--logdir', str(data / 'log'), '--webdir', str(web),
               '--ffmpeg', str(runtime / 'ffmpeg.exe')]
    env = dict(os.environ)
    for key in ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'):
        env[key] = 'http://127.0.0.1:9'
    env['NO_PROXY'] = env['no_proxy'] = '127.0.0.1,localhost,::1'
    result = {'runtimeExpected': minor, 'command': command, 'pluginTarget': str(target),
              'expectedDllSha256': expected_dll, 'http': {}, 'healthy': False}
    log = (output / 'stdout.log').open('w', encoding='utf-8')
    process = None
    sampler = None
    try:
        process = subprocess.Popen(command, cwd=runtime, env=env, stdout=log,
                                   stderr=subprocess.STDOUT,
                                   creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        result['pid'] = process.pid
        sampler = OfflineSampler([process]); sampler.start()
        base = 'http://127.0.0.1:' + str(port)
        result['healthy'] = wait_healthy(base, process, 60)
        if not result['healthy']:
            raise RuntimeError('Native server failed to become healthy')
        result['listener'] = owned_listener(port, process)
        api = RigApi(base)
        if baseline:
            from controls.installer_interruptions import configure_offline_probe
            configure_offline_probe(api, output)
        else:
            status, body, _ = api.call('POST', '/Users/AuthenticateByName', {'Username':'rigadmin','Pw':'rig-pass-1'})
            if status != 200: raise RuntimeError('Could not authenticate owned offline server')
            api.token = json.loads(body)['AccessToken']
        for name, route in [('provider-config','/System/Configuration'),('provider-folders','/Library/VirtualFolders')]:
            status, body, _ = api.call('GET', route)
            (output / (name + '.body')).write_bytes(body)
            if status != 200: raise RuntimeError('Provider readback failed: '+name)
        for label, route in [('public', '/System/Info/Public'), ('health', '/health'),
                             ('settings', '/Velvetfin/Settings'), ('index', '/web/index.html')]:
            status, body, _ = api.call('GET', route)
            path = output / (label + '.body'); path.write_bytes(body)
            result['http'][label] = {'route': route, 'status': status,
                                     'body': path.name, 'sha256': digest(path)}
        public = json.loads((output / 'public.body').read_bytes())
        result['actualVersion'] = public.get('Version')
        if not str(result['actualVersion']).startswith(minor + '.'):
            raise RuntimeError('Native server version mismatch')
    finally:
        if sampler is not None:
            sampler.stop()
        if process is not None and process.poll() is None:
            process.terminate()
            try: process.wait(timeout=15)
            except subprocess.TimeoutExpired:
                process.kill(); process.wait(timeout=5)
        if sampler is not None:
            try: sampler.sample_once()
            except Exception as error: sampler.reason = 'post-exit identity sample failed: ' + str(error)
            sampler.receipt(output / 'offline-receipt.json')
        log.close()
        result['returncode'] = process.returncode if process is not None else None
        result['webrootFinal'] = verify_offline_webroot(profile)
        (output / 'runtime-end.json').write_text(json.dumps(runtime_hashes(runtime), indent=2) + '\n', encoding='utf-8')
        from server_log import retain
        retain(output, 'disk-full')
        (output / 'process.json').write_text(json.dumps(result, indent=2) + '\n', encoding='utf-8')
    return result
