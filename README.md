# Drone Intel Hub

Collects drone and counter-drone reporting from the web, Telegram, RSS and social sources,
extracts the systems and specifications it mentions, and keeps a sourced catalog of them: every
figure on a dossier is a claim that cites the report it came from. The catalogue is meant to run
and correct itself; where it is going and the rules for changing it are in [AGENTS.md](AGENTS.md).

The project is connected to [Lovable](https://lovable.dev): commits pushed to the connected
branch sync back to the Lovable editor, so keep that branch working and never rewrite pushed
history.

## Run it

```bash
cp .env.example .env                 # then edit
cp .env.local.example .env.local     # AI provider keys go here
docker compose up -d --build         # PostgreSQL + the app on http://localhost:3010
```

- **Update:** `git pull`, then `docker compose up -d --build` again. Only the app is rebuilt; the
  `pgdata` volume is kept.
- **Migrations:** applied by the app at start (`plugins/migrate.ts`); every file in `/migrations` is
  idempotent. `npm run db:preflight` shows what is pending without applying anything.
- **Roll back:** `git checkout <commit>` and the same command.
- **Logs:** `docker compose logs -f app`.
- **Settings:** every variable is described in `.env.example` and `.env.local.example`.
- **Database password:** the default is `droneint`. To change it on a volume that exists:
  1. Change the role: `docker compose exec db psql -U droneint`, then `\password droneint`.
  2. Put it in `docker-compose.override.yml`: `POSTGRES_PASSWORD` for `db`, `PGPASSWORD` for `backup`,
     and for `app` `DATABASE_URL` with the host `db:5432`.
  3. Put it in `DATABASE_URL` in `.env.local`, with the host `127.0.0.1:5435`, for scripts and
     `npm run dev`.
  4. `docker compose up -d`.

  Git ignores both files. Do not put it in `.env`: this repository tracks that file.

- **Web search:** the `searxng` container is started with the rest. The app searches with it when
  `SEARXNG_URL=http://searxng:8080` is set in `.env.local`; its engines are chosen in
  `docker/searxng/settings.yml`.

Without any provider key the app runs on its built-in heuristic engine; without `DATABASE_URL` it
stores everything in the browser.

## Backups and health

The `backup` service dumps the database every night at `BACKUP_AT` (UTC, default 03:40) into
`./backups`, outside every Docker volume, and restores each dump into a scratch database to check
it. `./backups/media` mirrors the stored images. Set `BACKUP_HOST_DIR` to another disk or a synced
folder for a copy that survives this disk. Runs and alerts are on the Operations page.

```bash
docker compose run --rm backup now      # back up at once
docker compose run --rm backup list     # what is kept, and how each run went
docker compose stop app                 # restore: stop the app first
docker compose run --rm backup restore droneint-20261213T034000Z.dump
docker compose start app
docker compose run --rm backup restore-media
```

Docker asks `/health` every 30 seconds (`scripts/healthcheck.mjs`). Set `HEARTBEAT_URL` to an
outside watcher for an alarm that still arrives when the whole machine is down.

## Development

```bash
npm i
docker compose up -d db   # Postgres on 127.0.0.1:5435 (use this port in DATABASE_URL for dev)
npm run dev               # Vite dev server; reads .env and .env.local
npm run green             # typecheck, lint, format check and tests (scripts/green-check.mjs)
npm run check:mobile      # every page at 375 px against the running app
```

Scheduled jobs run only in the built app; in `npm run dev` use "Sync all now" on the Sources page.
What each job does is listed in `src/shared/contracts/scheduled-tasks.ts`.

Built with TanStack Start, React, TypeScript, Tailwind CSS, Nitro and PostgreSQL.
