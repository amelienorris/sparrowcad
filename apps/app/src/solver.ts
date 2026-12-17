import { SketchSolver } from '@sparrowcad/core';
import wasmUrl from '@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url';

let solver: Promise<SketchSolver> | undefined;
let ready: SketchSolver | undefined;

/** The sketch solver (FreeCAD's planegcs as WebAssembly), started once on first use. */
export function getSolver(): Promise<SketchSolver> {
  return (solver ??= SketchSolver.create({ wasmUrl }).then((s) => (ready = s)));
}

/** The solver if it has started, for code that can't wait. */
export function solverNow(): SketchSolver | undefined {
  return ready;
}
