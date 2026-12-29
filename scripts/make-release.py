"""Pack a clean checkout after npm ci and npm run build. Requires Python 3."""
import argparse
import hashlib
import json
from pathlib import Path
from subprocess import check_output
import zipfile

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('output', type=Path, nargs='?')
parser.add_argument('--windows-runtime', type=Path, help='Official node-v24.24.0-win-x64.zip from nodejs.org')
args = parser.parse_args()
default = 'Photostudio-Windows-x64.zip' if args.windows_runtime else 'Photostudio-ready.zip'
output = (args.output or Path(default)).resolve()
node_root = 'node-v24.24.0-win-x64/'
# https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
if args.windows_runtime:
    checksum = hashlib.sha256(args.windows_runtime.read_bytes()).hexdigest()
    if checksum != '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc':
        raise SystemExit('Incorrect Windows Node.js ZIP checksum')
frontends = {'react', 'react-dom', 'scheduler', 'lucide-react',
             '@fontsource-variable/inter', '@fontsource-variable/manrope'}
lock = json.loads((root / 'package-lock.json').read_text(encoding='utf-8'))
files = set()


def collect(directory):
    for path in directory.rglob('*'):
        if path.is_file() and not path.is_symlink():
            files.add(path)


# Only committed source and explicitly enumerated distribution artifacts.
for name in check_output(['git', 'ls-tree', '-r', '-z', '--name-only', 'HEAD'], cwd=root).split(b'\0'):
    if name:
        path = root / name.decode()
        if path.suffix in {'.sqlite', '.log', '.db'} or path.name == '.env':
            raise SystemExit('Refusing private file ' + str(path))
        files.add(path)

if not (root / 'dist/sw.js').read_text(encoding='utf-8').startswith('self.__KADR_STATIC='):
    raise SystemExit('Run npm run build first')
collect(root / 'dist')
for path, spec in lock['packages'].items():
    if not path or spec.get('dev'):
        continue
    package = root / path
    if not (package / 'package.json').is_file():
        raise SystemExit('Run npm ci first')
    name = path.removeprefix('node_modules/')
    if name in frontends:
        # The client library itself is included in the compiled browser assets.
        continue
    if name not in {'csstype', '@types/react'}:
        collect(package)

with zipfile.ZipFile(output, 'x', compression=zipfile.ZIP_DEFLATED) as archive:
    for source in sorted(files):
        name = source.relative_to(root).as_posix()
        if name == 'Start.cmd':
            if args.windows_runtime:
                archive.writestr('Photostudio/Start.cmd', source.read_text(encoding='utf-8').replace('\n', '\r\n').encode())
        elif name != 'Demo.cmd' or not args.windows_runtime:
            archive.write(source, 'Photostudio/' + name)
    if args.windows_runtime:
        with zipfile.ZipFile(args.windows_runtime) as runtime:
            for name in ['node.exe', 'LICENSE']:
                archive.writestr('Photostudio/runtime/' + name, runtime.read(node_root + name))
    for name in sorted(frontends):
        archive.write(root / 'node_modules' / name / 'LICENSE',
                      'Photostudio/licenses/' + name.replace('/', '-') + '.txt')

with zipfile.ZipFile(output) as archive:
    if archive.testzip() is not None:
        raise SystemExit('ZIP integrity check failed')
    print(output, len(archive.namelist()), 'files')
