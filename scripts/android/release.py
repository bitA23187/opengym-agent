#!/usr/bin/env python3
"""Prepare updates from final signed APKs. Publishing requires an existing Android tag."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
DELTA = HERE.parents[1] / 'frontend/android/app/src/main/java/ch/duartesantos/opengym/ApkDelta.java'
REPO = 'bitA23187/opengym-agent'
PACKAGE = 'ch.duartesantos.opengym'
TAG = re.compile(r'android-v(\d+\.\d+\.\d+)-(\d+)')
MAX_SIZE = 1024 ** 3


def digest(path):
    sha = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            sha.update(block)
    return sha.digest()


def records(path):
    # Copy exact signed bytes, including alignment padding. Keep the signing block
    # and central directory with the final literal instead of re-encoding the ZIP.
    with ZipFile(path) as apk:
        entries = sorted(apk.infolist(), key=lambda e: e.header_offset)
        return {a.filename: (a.header_offset, b.header_offset - a.header_offset)
                for a, b in zip(entries, entries[1:])}


def copy_ranges(base, target):
    old = records(base)
    spans = []
    with base.open('rb') as src, target.open('rb') as dst:
        for name, (offset, length) in records(target).items():
            if name not in old or old[name][1] != length:
                continue
            start = old[name][0]
            src.seek(start)
            dst.seek(offset)
            if src.read(length) != dst.read(length):
                continue
            if spans and spans[-1][0] + spans[-1][2] == start and spans[-1][1] + spans[-1][2] == offset:
                spans[-1][2] += length
            else:
                spans.append([start, offset, length])
    return spans


def make_patch(base, target, output):
    spans = copy_ranges(base, target)
    with target.open('rb') as src, output.open('wb') as raw, gzip.GzipFile(
            filename='', fileobj=raw, mode='wb', compresslevel=6, mtime=0) as out:
        out.write(b'OGD1' + digest(base))
        for start, offset, length in spans + [[0, target.stat().st_size, 0]]:
            remaining = offset - src.tell()
            out.write(struct.pack('>III', remaining, start, length))
            while remaining:
                data = src.read(min(remaining, 65536))
                if not data:
                    raise ValueError('Truncated APK')
                out.write(data)
                remaining -= len(data)
            src.seek(offset + length)


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def inspect(apk, tools):
    if not 0 < apk.stat().st_size <= MAX_SIZE:
        raise ValueError(f'Invalid size: {apk}')
    meta = run(tools / 'aapt', 'dump', 'badging', apk).splitlines()[0]
    match = re.match(r"package: name='([^']+)' versionCode='(\d+)' versionName='(\d+\.\d+\.\d+)'", meta)
    if not match or match[1] != PACKAGE:
        raise ValueError(f'Unexpected Android package or version: {meta}')
    certs = run(tools / 'apksigner', 'verify', '--print-certs', apk)
    hashes = re.findall(r'Signer #\d+ certificate SHA-256 digest: ([a-f0-9]+)', certs)
    if len(hashes) != 1:
        raise ValueError(f'Expected one signing certificate: {apk}')
    return int(match[2]), match[3], hashes[0]


def previous_releases(code, directory):
    rows = json.loads(run('gh', 'release', 'list', '-R', REPO, '--limit', '100',
                          '--exclude-drafts', '--exclude-pre-releases', '--json', 'tagName'))
    tags = {int(m[2]): m[0] for row in rows if (m := TAG.fullmatch(row['tagName']))}
    if tags and max(tags) >= code:
        raise ValueError('Increment versionCode before publishing')
    for old in sorted(tags, reverse=True)[:3]:
        name = f'openGym-v{old}.apk'
        run('gh', 'release', 'download', tags[old], '-R', REPO, '-p', name, '-D', directory)
        yield directory / name


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('apk', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--tools', type=Path)
    source = parser.add_mutually_exclusive_group()
    source.add_argument('--base', type=Path, action='append')
    source.add_argument('--github', action='store_true', help='Download the three previous releases')
    parser.add_argument('--publish', type=Path, metavar='NOTES', help='Use GitHub bases and publish')
    args = parser.parse_args()
    if args.publish and (args.base or not args.publish.is_file()):
        parser.error('Publishing requires a notes file and uses GitHub bases')
    tools = args.tools or Path(os.environ['ANDROID_HOME']) / 'build-tools/34.0.0'
    code, version, signer = inspect(args.apk, tools)
    tag = f'android-v{version}-{code}'
    if args.publish:
        run('gh', 'api', f'repos/{REPO}/git/ref/tags/{tag}')
    args.output.mkdir(parents=True, exist_ok=False)
    target = args.output / f'openGym-v{code}.apk'
    shutil.copyfile(args.apk, target)
    files = [target]
    with tempfile.TemporaryDirectory() as temp:
        bases = previous_releases(code, Path(temp)) if args.github or args.publish else args.base or []
        for base in bases:
            old, _, cert = inspect(base, tools)
            patch = args.output / f'openGym-v{old}-to-v{code}.patch'
            if cert != signer or old >= code or patch.exists():
                raise ValueError(f'Incompatible or duplicate base: {base}')
            make_patch(base, target, patch)
            if patch.stat().st_size >= target.stat().st_size:
                patch.unlink()
                continue
            if len(files) == 1:
                run('javac', '-d', temp, DELTA, HERE / 'VerifyPatch.java')
            run('java', '-cp', temp, PACKAGE + '.VerifyPatch', base, patch, target, Path(temp) / 'restored.apk')
            files.append(patch)
    print(tag)
    for path in files:
        print(path.name, path.stat().st_size, digest(path).hex())
    if args.publish:
        print(run('gh', 'release', 'create', tag, '-R', REPO, '--verify-tag',
                  '--title', f'openGym Android {version} ({code})', '--notes-file', args.publish, *files))


if __name__ == '__main__':
    main()
