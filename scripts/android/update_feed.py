#!/usr/bin/env python3
"""Publish only the latest verified Android release metadata to a static Pages project."""
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

PROJECT = 'opengym-agent-updates'
REPO = 'bitA23187/opengym-agent'
TAG = re.compile(r'android-v(\d+\.\d+\.\d+)-([1-9]\d{0,9})')


def manifest(releases):
    candidates = [(int(tag[2]), row) for row in releases
                  if not row['draft'] and not row['prerelease']
                  and (tag := TAG.fullmatch(row['tag_name']))]
    code, latest = max(candidates, key=lambda entry: entry[0])
    tag = latest['tag_name']
    apk = f'openGym-v{code}.apk'
    assets = []
    for item in latest['assets']:
        name = item['name']
        if name != apk and not re.fullmatch(rf'openGym-v[1-9]\d*-to-v{code}\.patch', name):
            continue
        url = f'https://github.com/{REPO}/releases/download/{tag}/{name}'
        if (item['state'] != 'uploaded' or item['browser_download_url'] != url or
                not 0 < item['size'] <= 2 ** 30 or not re.fullmatch(r'sha256:[a-f0-9]{64}', item.get('digest') or '')):
            raise ValueError(f'Unverified asset: {name}')
        assets.append({k: item[k] for k in ('name', 'size', 'digest', 'state', 'browser_download_url')})
    if not any(asset['name'] == apk for asset in assets):
        raise ValueError('Missing APK')
    return {'schema': 1, 'release': {'tag_name': tag, 'body': latest['body'] or '', 'assets': assets}}


def deploy(expected_tag):
    data = subprocess.check_output(['gh', 'api', f'repos/{REPO}/releases?per_page=100'])
    feed = manifest(json.loads(data))
    if expected_tag and feed['release']['tag_name'] != expected_tag:
        raise ValueError('GitHub has not listed the expected release yet. Retry update_feed.py.')
    print('Publishing', feed['release']['tag_name'], flush=True)
    # An isolated directory keeps builds, credentials and Functions out of this deployment.
    with tempfile.TemporaryDirectory() as tmp:
        public = Path(tmp) / 'public'
        public.mkdir()
        (public / 'update.json').write_text(json.dumps(feed, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        (public / '_headers').write_text('/update.json\n  Access-Control-Allow-Origin: *\n  Cache-Control: public, max-age=60, must-revalidate\n  X-Content-Type-Options: nosniff\n')
        wrangler = shutil.which('wrangler')
        cli = [wrangler] if wrangler else ['npx', '--no-install', 'wrangler']
        subprocess.run([*cli, 'pages', 'deploy', 'public', '--project-name', PROJECT, '--branch', 'main'],
                       cwd=tmp, check=True)


if __name__ == '__main__':
    deploy(None)
