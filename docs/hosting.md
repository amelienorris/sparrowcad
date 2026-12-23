# Hosting, accounts and paid models (later)

GitHub sign-in, the contributor leaderboard and saved builds exist so far, on
sparrowcad.app. This note keeps the open source app ready for the rest.

## Boundary

- **This repo (open source, Apache-2.0):** the app, the core, the geometry
  services, the desktop shell, the file format and the MCP server. It runs fully
  offline with no account.
- **A separate private repo (hosted service):** accounts, sync, sharing links,
  classrooms, billing and the model marketplace. It talks to the app only through
  public, versioned APIs, so the app never depends on it.

## Hooks the app keeps open

- `Transport` lets a geometry service run remotely if a hosted tier ever needs it.
- AI providers plug in through MCP or a user's own key; a marketplace would be one
  more provider, never a requirement.
- Storage goes through file open and save today; a sync provider can sit beside it.
- Co-editing talks to a relay by address (`packages/relay`, self-hosted, opt-in).
  A hosted relay would be one more address, never a requirement.

- The copy at sparrowcad.app has an account button (`apps/app/src/account.ts`). Signed-in
  people can save builds to their account through `/api/builds` (`apps/app/src/builds.ts`).
  Nothing is sent until someone saves a build there. Every other copy hides the button.

## Before launch

- Accounts for students need care: collect the minimum, no birthdates, no
  analytics on minors without consent, and follow COPPA and FERPA if schools adopt it.
- Payments go through a processor (for example Stripe), never through this repo.
