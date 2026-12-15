@AGENTS.md

# Flexit

A feed for sharing what you made, learned or achieved, in any skill. Live: https://getflexit.vercel.app

## Stack

Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Supabase (Postgres, Auth, Storage, Realtime), Vitest, Playwright.

Package manager: pnpm. Do not use npm or yarn, and do not commit a `package-lock.json`.

## Commands

- `pnpm dev`: start the dev server
- `pnpm build`: production build
- `pnpm lint`: lint
- `pnpm typecheck`: type-check
- `pnpm test`: unit tests
- `pnpm test:db`: database tests
- `pnpm test:e2e`: browser tests (Playwright)

Other scripts are in `package.json`.

## Rules

- Never commit to `main`. Work on a branch and open a pull request.
- Before opening a pull request, run `pnpm lint`, `pnpm typecheck` and `pnpm test`. CI runs on every pull request.
- Write commit messages and pull request titles as one plain sentence that says what changed.
- Never commit secrets or `.env` files. A new environment variable also goes in `.env.example`, with no real value.
- Request middleware lives in `src/proxy.ts` (the Next.js 16 name for `middleware.ts`). Do not add a `middleware.ts`.
- Access rules are enforced in the database (row level security), not only in app code. A change to who can read or write data needs a migration in `supabase/` and a test in `tests/db`.
- `pnpm db:start` runs Supabase locally and needs Docker. `pnpm test:db` runs against that local database.
- When behaviour or setup changes, update `README.md` in the same pull request.
