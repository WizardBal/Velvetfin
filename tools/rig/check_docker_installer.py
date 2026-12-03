#!/usr/bin/env python3
"""Verify install-velvetfin.sh safety guards against real Docker containers."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import uuid
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))

from release_evidence import sha256, write_receipt

DEFAULT_SCRIPT = ROOT / 'plugin/package/install-velvetfin.sh'
BASE_IMAGE = 'alpine:3.21'
CLI_IMAGE = 'velvetfin-docker-cli:local'
SETTINGS_REL = 'plugins/configurations/Jellyfin.Plugin.Velvetfin.xml'
PREV_DLL_REL = 'plugins/Velvetfin_1.2.0.41/Jellyfin.Plugin.Velvetfin.dll'
NEW_VERSION_DIR = 'plugins/Velvetfin_1.2.0.99'
SETTINGS_BYTES = b'<PluginConfiguration><AccentColor>amber</AccentColor></PluginConfiguration>\n'
PREV_DLL_BYTES = b'previous-velvetfin-1.2.0.41-dll-bytes\n'
NEW_DLL_BYTES = b'candidate-velvetfin-1.2.0.99-dll-bytes\n'


def run_docker(*args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(
        ['docker', *args],
        cwd=ROOT,
        text=True,
        encoding='utf-8',
        errors='replace',
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    if check and result.returncode != 0:
        raise RuntimeError(f'docker {" ".join(args)} failed ({result.returncode}): {result.stdout.strip()}')
    return result


def ensure_cli_image() -> None:
    if run_docker('image', 'inspect', CLI_IMAGE, check=False).returncode == 0:
        return
    with tempfile.TemporaryDirectory(prefix='docker-cli-ctx-', dir=ROOT / '.test-results') as temp:
        ctx = Path(temp)
        (ctx / 'Dockerfile').write_text(
            f'FROM {BASE_IMAGE}\nRUN apk add --no-cache docker-cli bash python3\n',
            encoding='utf-8',
            newline='\n',
        )
        run_docker('build', '-t', CLI_IMAGE, str(ctx))


def make_test_zip(directory: Path) -> Path:
    archive = directory / 'Velvetfin-1.2.0.99.zip'
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as zipped:
        zipped.writestr('Velvetfin_1.2.0.99/Jellyfin.Plugin.Velvetfin.dll', NEW_DLL_BYTES)
    return archive


def seed_config_volume(volume: str) -> None:
    run_docker('volume', 'create', volume)
    seed_cmd = (
        f"mkdir -p /config/{Path(SETTINGS_REL).parent.as_posix()} /config/{Path(PREV_DLL_REL).parent.as_posix()} && "
        "cat > /config/" + SETTINGS_REL + " <<'EOF_SETTINGS'\n" + SETTINGS_BYTES.decode('utf-8') + "EOF_SETTINGS\n"
        "cat > /config/" + PREV_DLL_REL + " <<'EOF_DLL'\n" + PREV_DLL_BYTES.decode('utf-8') + "EOF_DLL"
    )
    run_docker('run', '--rm', '-v', f'{volume}:/config', BASE_IMAGE, 'sh', '-c', seed_cmd)


def inspect_volume_state(volume: str) -> dict:
    script = (
        'import hashlib, json, os, pathlib\n'
        'cfg = pathlib.Path("/config")\n'
        'files = {}\n'
        'for p in sorted(cfg.rglob("*")):\n'
        '    if p.is_file():\n'
        '        files[p.relative_to(cfg).as_posix()] = hashlib.sha256(p.read_bytes()).hexdigest()\n'
        'staging = [p.name for p in cfg.iterdir() if p.name.startswith(".velvetfin-staging.")]\n'
        'print(json.dumps({"files": files, "staging": staging, "newDirExists": (cfg / "' + NEW_VERSION_DIR + '").exists()}))\n'
    )
    out = run_docker('run', '--rm', '-v', f'{volume}:/config:ro', CLI_IMAGE, 'python3', '-c', script).stdout
    return json.loads(out.strip().splitlines()[-1])


def assert_volume_untouched(volume: str, label: str) -> None:
    expected = {
        SETTINGS_REL: hashlib.sha256(SETTINGS_BYTES).hexdigest(),
        PREV_DLL_REL: hashlib.sha256(PREV_DLL_BYTES).hexdigest(),
    }
    state = inspect_volume_state(volume)
    if state['files'] != expected or state['staging'] or state['newDirExists']:
        raise AssertionError(f'{label}: config volume mutated unexpectedly: {state!r}')


def assert_no_restart(container: str) -> None:
    restarts = run_docker('inspect', '--format', '{{.RestartCount}}', container).stdout.strip()
    if restarts != '0':
        raise AssertionError(f'{container} restarted unexpectedly (RestartCount={restarts})')


def run_installer_in_docker(input_dir: Path, zip_name: str, volumes: list[str], extra_env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    args = [
        'run', '--rm',
        '-v', '/var/run/docker.sock:/var/run/docker.sock',
        '-v', f'{input_dir}:/input:ro',
    ]
    for volume in volumes:
        args.extend(['-v', f'{volume}:/var/lib/docker/volumes/{volume}/_data'])
    for key, value in (extra_env or {}).items():
        args.extend(['-e', f'{key}={value}'])
    args.extend([CLI_IMAGE, 'bash', '/input/install-velvetfin.sh', f'/input/{zip_name}'])
    return run_docker(*args, check=False)


def verify_multiple_containers(input_dir: Path, archive_name: str, run_id: str) -> dict:
    # proves: VF-0320
    vol_a = f'vf-rig-cfg-a-{run_id}'
    vol_b = f'vf-rig-cfg-b-{run_id}'
    ctr_a = f'vf-rig-jellyfin-one-{run_id}'
    ctr_b = f'vf-rig-jellyfin-two-{run_id}'
    try:
        seed_config_volume(vol_a)
        seed_config_volume(vol_b)
        run_docker('run', '-d', '--name', ctr_a, '-v', f'{vol_a}:/config', BASE_IMAGE, 'sleep', '300')
        run_docker('run', '-d', '--name', ctr_b, '-v', f'{vol_b}:/config', BASE_IMAGE, 'sleep', '300')
        result = run_installer_in_docker(input_dir, archive_name, [vol_a, vol_b])
        if result.returncode == 0:
            raise AssertionError(f'VF-0320 failed: installer exited 0 with multiple Jellyfin containers:\n{result.stdout}')
        for expected in ('Found multiple Jellyfin containers.', 'VELVETFIN_CONTAINER=<name>', ctr_a, ctr_b):
            if expected not in result.stdout:
                raise AssertionError(f'VF-0320 failed: missing {expected!r} in output:\n{result.stdout}')
        assert_no_restart(ctr_a)
        assert_no_restart(ctr_b)
        assert_volume_untouched(vol_a, 'VF-0320 container A')
        assert_volume_untouched(vol_b, 'VF-0320 container B')
        return {
            'name': 'VF-0320 ambiguous Docker containers require explicit VELVETFIN_CONTAINER',
            'passed': True,
            'behaviours': ['VF-0320'],
            'exitCode': result.returncode,
            'containers': [ctr_a, ctr_b],
        }
    finally:
        run_docker('rm', '-f', ctr_a, ctr_b, check=False)
        run_docker('volume', 'rm', '-f', vol_a, vol_b, check=False)


def verify_readonly_config_volume(input_dir: Path, archive_name: str, run_id: str) -> dict:
    # proves: VF-0366
    vol_ro = f'vf-rig-cfg-ro-{run_id}'
    ctr_ro = f'vf-rig-jellyfin-ro-{run_id}'
    try:
        seed_config_volume(vol_ro)
        run_docker('run', '-d', '--name', ctr_ro, '-v', f'{vol_ro}:/config:ro', BASE_IMAGE, 'sleep', '300')
        result = run_installer_in_docker(input_dir, archive_name, [vol_ro], {'VELVETFIN_CONTAINER': ctr_ro})
        if result.returncode == 0:
            raise AssertionError(f'VF-0366 failed: installer exited 0 on read-only /config mount:\n{result.stdout}')
        if "Couldn't find a writable /config mount" not in result.stdout:
            raise AssertionError(f'VF-0366 failed: missing read-only refusal message in output:\n{result.stdout}')
        assert_no_restart(ctr_ro)
        assert_volume_untouched(vol_ro, 'VF-0366 read-only config')
        return {
            'name': 'VF-0366 read-only Docker /config volume refuses upgrade without mutating settings',
            'passed': True,
            'behaviours': ['VF-0366'],
            'exitCode': result.returncode,
            'container': ctr_ro,
        }
    finally:
        run_docker('rm', '-f', ctr_ro, check=False)
        run_docker('volume', 'rm', '-f', vol_ro, check=False)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--script', type=Path, default=DEFAULT_SCRIPT, help='Installer script to verify.')
    parser.add_argument('--receipt', type=Path, default=ROOT / '.test-results/docker-installer-verification.json')
    args = parser.parse_args()

    script_path = args.script.resolve()
    if not script_path.is_file():
        raise SystemExit(f'Missing installer script: {script_path}')
    if b'\r' in script_path.read_bytes():
        raise SystemExit(f'Installer contains CR line endings: {script_path}')

    running = [name for name in run_docker('ps', '--format', '{{.Names}}').stdout.splitlines() if 'jellyfin' in name.lower()]
    if running:
        raise SystemExit(f'Pre-existing running Jellyfin containers interfere with installer check: {running}')

    (ROOT / '.test-results').mkdir(exist_ok=True)
    run_docker('info', '--format', '{{.ServerVersion}}')
    ensure_cli_image()

    run_id = uuid.uuid4().hex[:8]
    with tempfile.TemporaryDirectory(prefix='docker-installer-', dir=ROOT / '.test-results') as temp:
        input_dir = Path(temp)
        shutil.copy2(script_path, input_dir / 'install-velvetfin.sh')
        archive = make_test_zip(input_dir)
        tests = [
            verify_multiple_containers(input_dir, archive.name, run_id),
            verify_readonly_config_volume(input_dir, archive.name, run_id),
        ]

    if script_path == DEFAULT_SCRIPT.resolve():
        write_receipt(args.receipt, {
            'passed': True,
            'tests': tests,
            'executed_behaviours': ['VF-0320', 'VF-0366'],
            'hashes': {
                'plugin/package/install-velvetfin.sh': sha256(DEFAULT_SCRIPT),
                'tools/rig/check_docker_installer.py': sha256(Path(__file__).resolve()),
            },
        })
    print('PASS: Docker installer guards verified (VF-0320, VF-0366)')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
