# SparrowCAD: notes for Claude Code

Parametric CAD app. TypeScript UI and document logic on top of a geometry
service behind a versioned message protocol. Read `docs/architecture.md`
before larger changes.

## Commands

- `pnpm install` then `pnpm check` (prettier, tsc, vitest) before every commit.
- `pnpm dev` runs the app at http://localhost:5173.
- Native service: `cmake -S geometry-service -B geometry-service/build -G Ninja && cmake --build geometry-service/build && ctest --test-dir geometry-service/build`.
- Desktop: `pnpm --filter @sparrowcad/desktop desktop:dev` (needs Tauri system deps).

## Rules

- The protocol is the contract. Change `packages/protocol/src/messages.ts` first, then
  `validate.ts`, then every service (`packages/geometry-wasm`, `geometry-service`), then callers.
  Bump `PROTOCOL_VERSION` on breaking changes.
- Every document change goes through `CommandBus.execute` with a `Command`. Never mutate a
  `SparrowDocument` in place. New commands need an inverse and tests for undo.
- Never store raw face or edge indices in documents. Use selectors (`{ kind: 'all' }` today,
  generated names later).
- Feature history is the source of truth. Geometry is a cache.
- Every interactive element gets a stable `data-ui-id` (lessons anchor to them).
- UI copy is short. No explanations nobody asked for. Errors say what broke and how to fix it.
- Keep the hosted service (accounts, payments, model marketplace) out of this repo; see
  `docs/hosting.md`.
- One feature type, tool or lesson per PR.

## Never

- Copy any commercial CAD vendor's names, icons or layout.
- Add a dependency under GPL or AGPL.
- Send user or learner data anywhere by default.
