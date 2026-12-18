# sparrowcad (Python)

Read, check and export SparrowCAD parts from Python. It drives the headless
`sparrowcad` command, so the geometry is exactly what the app builds. No
network, no dependencies.

```sh
pnpm install && pnpm --filter @sparrowcad/cli build
export SPARROWCAD_CLI="node $PWD/packages/cli/dist/sparrowcad.mjs"
pip install ./python
```

```python
from sparrowcad import Part

part = Part("bracket.spcad")
print(part.variants)               # ['Small', 'Large']
print(part.info()["body"])         # {'volume': ..., 'size': [x, y, z]}
assert part.ok()                   # every variant builds

part.export("bracket.step", variant="Large")
part.export_all("prints", format="3mf")
for wall in (2, 3, 4):
    part.export(f"bracket-{wall}.stl", set={"wall": wall})
```

Errors raise `SparrowError` with the same message the app shows.

Tests: `python3 -m unittest discover -s python/tests` (after building the CLI).
