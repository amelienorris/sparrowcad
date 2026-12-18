"""Script SparrowCAD parts from Python.

A thin wrapper over the headless ``sparrowcad`` command (packages/cli), so
the geometry is exactly what the app builds. No network, no dependencies.

    from sparrowcad import Part

    part = Part("bracket.spcad")
    print(part.variants, part.info()["body"])
    part.export("bracket.step", variant="Large")
    for size in (2, 3, 4):
        part.export(f"bracket-{size}.stl", set={"wall": size})
"""

from __future__ import annotations

import json
import os
import shlex
import shutil
import subprocess
from pathlib import Path
from typing import Any, Mapping, Optional, Sequence, Union

__all__ = ["Part", "SparrowError"]
__version__ = "0.1.0"

PathLike = Union[str, "os.PathLike[str]"]


class SparrowError(RuntimeError):
    """The CLI refused: the message says what broke and how to fix it."""


def _default_cli() -> list[str]:
    env = os.environ.get("SPARROWCAD_CLI")
    if env:
        return shlex.split(env)
    found = shutil.which("sparrowcad")
    if found:
        return [found]
    raise SparrowError(
        "Can't find the sparrowcad command. Build it with "
        "`pnpm --filter @sparrowcad/cli build`, then set "
        "SPARROWCAD_CLI='node path/to/packages/cli/dist/sparrowcad.mjs'."
    )


class Part:
    """A .spcad part file. Nothing is loaded until you ask for something."""

    def __init__(self, path: PathLike, cli: Optional[Sequence[str]] = None):
        self.path = Path(path)
        self._cli = list(cli) if cli else None

    def __repr__(self) -> str:
        return f"Part({str(self.path)!r})"

    def info(
        self, variant: Optional[str] = None, set: Optional[Mapping[str, Any]] = None
    ) -> dict:
        """Name, variables, variants, features and the body's volume and size."""
        return self._json("info", variant=variant, set=set)

    @property
    def variants(self) -> list[str]:
        """Names of the part's variants, such as ["Small", "Large"]."""
        return [v["name"] for v in self.info()["variants"]]

    @property
    def variables(self) -> dict[str, float]:
        """Every variable's current value, by name."""
        return {v["name"]: v["value"] for v in self.info()["variables"]}

    def check(
        self, variant: Optional[str] = None, set: Optional[Mapping[str, Any]] = None
    ) -> list[dict]:
        """Rebuilds every variant (or one) and returns the problems for each.

        Raises SparrowError when a value is refused outright, such as a
        negative depth.
        """
        args = self._args("check", variant=variant, set=set)
        proc = self._run(args)
        if proc.returncode not in (0, 1) or (proc.returncode == 1 and not proc.stdout.strip()):
            raise SparrowError(proc.stderr.strip() or "sparrowcad check failed.")
        return json.loads(proc.stdout)

    def ok(self, **kwargs: Any) -> bool:
        """True when every variant (or the one asked for) builds cleanly."""
        return not any(r["problems"] for r in self.check(**kwargs))

    def export(
        self,
        out: PathLike,
        format: Optional[str] = None,
        variant: Optional[str] = None,
        set: Optional[Mapping[str, Any]] = None,
    ) -> Path:
        """Writes STEP, STL or 3MF. The format follows the file name unless given."""
        out = Path(out)
        fmt = (format or out.suffix.lstrip(".") or "stl").lower()
        files = self._json("export", variant=variant, set=set, extra=["--format", fmt, "--out", str(out)])
        return Path(files[0]["file"])

    def export_all(self, folder: PathLike, format: str = "stl") -> list[Path]:
        """One file per variant in a folder, named part-Variant.ext."""
        Path(folder).mkdir(parents=True, exist_ok=True)
        files = self._json("export", all=True, extra=["--format", format, "--out", str(folder)])
        return [Path(f["file"]) for f in files]

    # -- plumbing --

    def _args(
        self,
        command: str,
        variant: Optional[str] = None,
        set: Optional[Mapping[str, Any]] = None,
        all: bool = False,
        extra: Sequence[str] = (),
    ) -> list[str]:
        args = [command, str(self.path), "--json"]
        if variant:
            args += ["--variant", variant]
        if all:
            args.append("--all")
        for name, value in (set or {}).items():
            args += ["--set", f"{name}={value}"]
        return args + list(extra)

    def _run(self, args: list[str]) -> subprocess.CompletedProcess:
        cli = self._cli or _default_cli()
        return subprocess.run([*cli, *args], capture_output=True, text=True)

    def _json(self, command: str, **kwargs: Any) -> Any:
        proc = self._run(self._args(command, **kwargs))
        if proc.returncode != 0:
            raise SparrowError(proc.stderr.strip() or f"sparrowcad {command} failed.")
        return json.loads(proc.stdout)
