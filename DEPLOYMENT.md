# Deploy BUZZ as one web service

Build the project with `npm run setup && npm run build` and run it with
`npm start`. Express serves the web app, API, and `/ws` on the same port.
Configure the host to forward HTTP and WebSocket traffic and serve the site over
HTTPS so drivers can grant browser location access.

## Persistent storage

Run a single instance and set `BUZZ_DATABASE_URL` to a SQLite file on a writable,
persistent disk, for example `file:/var/data/buzz.sqlite`. Startup creates or
updates the database schema. Set `ADMIN_PASSWORD` for the first start of an empty
production database and set `JWT_SECRET` to a long random value to keep sessions
valid across restarts. After the admin credential exists, change the password
through the admin panel. Back up the SQLite database regularly.

The existing `render.yaml` configures one Render web service with a 1 GB
persistent disk. Render requires a paid service for persistent disks.
[Render persistent disks](https://render.com/docs/disks)

## Move existing MySQL data

Before the first start with the destination database:

1. Stop writes to the MySQL app for the final cutover and keep a MySQL backup.
2. Run `npm run setup` and `npm run build` from the repo root.
3. Configure the source `DATABASE_URL` in `backend/.env` or the environment.
   The importer also accepts the previous `DB_*` settings. Set
   `BUZZ_DATABASE_URL` if the destination is a custom file.
4. Run `npm run db:import:mysql`. It copies buses, stops, drivers, travellers,
   and the admin credential into an empty SQLite database in one transaction.
5. Start BUZZ with the imported file and verify the records and logins before
   switching traffic.

The importer reads MySQL and refuses to overwrite existing SQLite records.
For a destination that has already been started, use a new SQLite file.
