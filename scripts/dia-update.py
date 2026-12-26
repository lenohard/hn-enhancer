"""Publish committed HN Companion builds to the Mac's existing Dia installation."""
import ctypes
import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'dist'
LABEL = 'com.user.hn-enhancer-dia'
AGENT = Path.home() / 'Library/LaunchAgents' / f'{LABEL}.plist'
STATE = Path.home() / 'Library/Application Support/HN Companion'
REVISION = STATE / 'published-commit'


def publish():
    commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    if REVISION.exists() and REVISION.read_text() == commit and (DIST / 'chrome/manifest.json').is_file():
        return
    # Build a single committed snapshot. Keep the live directory intact on any failure.
    with tempfile.TemporaryDirectory(dir=ROOT, prefix='.hn-build-') as temp:
        stage = Path(temp)
        archive = subprocess.check_output(['git', 'archive', commit], cwd=ROOT)
        subprocess.run(['tar', '-xf', '-'], input=archive, cwd=stage, check=True)
        (stage / 'node_modules').symlink_to(ROOT / 'node_modules')
        subprocess.run(['pnpm', 'run', 'release-build'], cwd=stage, check=True)
        output = stage / 'dist'
        manifest = json.loads((output / 'chrome/manifest.json').read_text())
        if not manifest.get('version_name'):
            raise RuntimeError('Missing local build fingerprint')
        for entry in manifest['content_scripts']:
            for file in entry['js'] + entry.get('css', []):
                if not (output / 'chrome' / file).is_file():
                    raise FileNotFoundError(file)
        if DIST.exists():
            # macOS RENAME_SWAP atomically exchanges two directories on the same volume.
            libc = ctypes.CDLL(None, use_errno=True)
            if libc.renamex_np(os.fsencode(output), os.fsencode(DIST), 2) != 0:
                error = ctypes.get_errno()
                raise OSError(error, os.strerror(error))
        else:
            output.rename(DIST)
        REVISION.write_text(commit)
        print(f'Published {commit} as {manifest["version_name"]}', flush=True)


def install():
    AGENT.parent.mkdir(parents=True, exist_ok=True)
    domain = f'gui/{os.getuid()}'
    if AGENT.exists():
        subprocess.run(['launchctl', 'bootout', f'{domain}/{LABEL}'], check=False)
    config = {
        'Label': LABEL,
        'ProgramArguments': [sys.executable, str(Path(__file__).resolve())],
        'EnvironmentVariables': {'PATH': '/opt/homebrew/bin:/usr/bin:/bin'},
        'StartInterval': 60,
        'RunAtLoad': True,
        'StandardOutPath': str(STATE / 'update.log'),
        'StandardErrorPath': str(STATE / 'update.log'),
    }
    AGENT.write_bytes(plistlib.dumps(config))
    subprocess.run(['launchctl', 'bootstrap', domain, str(AGENT)], check=True)


if __name__ == '__main__':
    STATE.mkdir(parents=True, exist_ok=True)
    if sys.argv[1:] == ['--install']:
        install()
    elif not sys.argv[1:]:
        publish()
    else:
        sys.exit('Usage: python3 scripts/dia-update.py [--install]')
