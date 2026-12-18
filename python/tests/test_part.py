"""Runs the real CLI on tests/box.spcad: a 40 x 20 box, depth = len.

Variants: Short (len 10) and Tall (len 30). Needs the built CLI
(pnpm --filter @sparrowcad/cli build) or SPARROWCAD_CLI.
"""

import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sparrowcad import Part, SparrowError  # noqa: E402

HERE = Path(__file__).resolve().parent
BUILT = HERE.parents[1] / "packages" / "cli" / "dist" / "sparrowcad.mjs"
if not os.environ.get("SPARROWCAD_CLI") and BUILT.exists():
    os.environ["SPARROWCAD_CLI"] = f"node {BUILT}"
HAVE_CLI = bool(os.environ.get("SPARROWCAD_CLI") or shutil.which("sparrowcad"))


@unittest.skipUnless(HAVE_CLI, "build the CLI first: pnpm --filter @sparrowcad/cli build")
class PartTest(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.part = Part(HERE / "box.spcad")

    def tearDown(self):
        shutil.rmtree(self.dir)

    def test_info(self):
        self.assertEqual(self.part.variants, ["Short", "Tall"])
        self.assertEqual(self.part.variables, {"len": 10})
        info = self.part.info(variant="Tall")
        self.assertEqual(info["body"]["size"], [40, 20, 30])
        self.assertAlmostEqual(self.part.info(set={"len": 5})["body"]["volume"], 4000, places=3)

    def test_check(self):
        self.assertTrue(self.part.ok())
        self.assertEqual([r["variant"] for r in self.part.check()], ["Short", "Tall"])
        with self.assertRaisesRegex(SparrowError, "Depth must be more than 0 mm."):
            self.part.check(set={"len": -1})

    def test_export(self):
        step = self.part.export(self.dir / "tall.step", variant="Tall")
        self.assertTrue(step.read_text().startswith("ISO-10303-21"))
        stl = self.part.export(self.dir / "thin", format="stl", set={"len": 2})
        self.assertEqual(stl.name, "thin.stl")
        files = self.part.export_all(self.dir / "all", format="3mf")
        self.assertEqual([f.name for f in files], ["box-Short.3mf", "box-Tall.3mf"])

    def test_errors(self):
        with self.assertRaisesRegex(SparrowError, "There is no variant called Huge"):
            self.part.info(variant="Huge")
        with self.assertRaisesRegex(SparrowError, "Can't find"):
            Part(self.dir / "nope.spcad").info()


class NoCliTest(unittest.TestCase):
    def test_says_how_to_get_the_cli(self):
        old = os.environ.pop("SPARROWCAD_CLI", None)
        path = os.environ.get("PATH", "")
        os.environ["PATH"] = ""
        try:
            with self.assertRaisesRegex(SparrowError, "Build it with"):
                Part("x.spcad").info()
        finally:
            os.environ["PATH"] = path
            if old is not None:
                os.environ["SPARROWCAD_CLI"] = old


if __name__ == "__main__":
    unittest.main()
