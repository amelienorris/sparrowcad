import { SketchSolver } from '@sparrowcad/core';
import wasmUrl from '@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url';

let solver: Promise<SketchSolver> | undefined;

/** The sketch solver (FreeCAD's planegcs as WebAssembly), started once on first use. */
export function getSolver(): Promise<SketchSolver> {
  return (solver ??= SketchSolver.create({ wasmUrl }));
}
