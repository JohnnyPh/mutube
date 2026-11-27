"""Show the pinned community input; download only with an explicit --out."""
import argparse
import hashlib
import json
import os
import tempfile
import urllib.request
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    source = json.loads((Path(__file__).resolve().parents[1] / 'base-source.json').read_text())
    if args.out is None:
        print(json.dumps(source, indent=2))
        return
    if args.out.exists():
        if hashlib.sha256(args.out.read_bytes()).hexdigest() == source['sha256']:
            print('Existing input matches pinned SHA-256')
            return
        raise ValueError('existing destination differs; refusing to overwrite it')
    args.out.parent.mkdir(parents=True, exist_ok=True)
    handle = tempfile.NamedTemporaryFile(dir=args.out.parent, delete=False)
    temporary = Path(handle.name)
    digest, total = hashlib.sha256(), 0
    try:
        with handle, urllib.request.urlopen(source['url'], timeout=60) as response:
            while block := response.read(1024 * 1024):
                total += len(block)
                if total > source['bytes']:
                    raise ValueError('input exceeds pinned size')
                digest.update(block)
                handle.write(block)
        if total != source['bytes'] or digest.hexdigest() != source['sha256']:
            raise ValueError('input size/SHA-256 mismatch')
        # Link only if absent; a concurrent user-created file must survive.
        os.link(temporary, args.out)
        print('Downloaded input matches pinned size and SHA-256')
    finally:
        temporary.unlink(missing_ok=True)


if __name__ == '__main__':
    main()
