"""Pack a clean checkout after npm ci and npm run build. Requires Python 3."""
import json
from pathlib import Path
from subprocess import check_output
import sys
import zipfile

root = Path(__file__).resolve().parents[1]
output = Path(sys.argv[1] if len(sys.argv) > 1 else 'Photostudio-ready.zip').resolve()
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
        archive.write(source, 'Photostudio/' + source.relative_to(root).as_posix())
    for name in sorted(frontends):
        archive.write(root / 'node_modules' / name / 'LICENSE',
                      'Photostudio/licenses/' + name.replace('/', '-') + '.txt')

with zipfile.ZipFile(output) as archive:
    if archive.testzip() is not None:
        raise SystemExit('ZIP integrity check failed')
    print(output, len(archive.namelist()), 'files')
