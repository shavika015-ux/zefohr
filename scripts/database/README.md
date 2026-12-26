# Copy the current Replit database to local PostgreSQL

These scripts make a **manual, one-time copy** of the development database used
by the Replit preview. The development `DATABASE_URL` is only reachable inside
the Replit environment, so create the dump in the Replit Shell, then download
it and restore it on your computer.

The archive contains all PostgreSQL schemas and rows, including CMS content,
pages, posts, user accounts, leads, SEO data, and audit history. Treat it as
private data. Do not commit or publicly share it.

## 1. Export from Replit

In the Replit Shell, run:

```bash
bash scripts/database/dump-current-dev.sh
```

The dump is written to `generated-artifacts/zefohr-current.dump`. That
directory is already excluded from Git and deployment. In the Files pane,
download the dump using the file's three-dot menu.

You can pass a different output path if needed:

```bash
bash scripts/database/dump-current-dev.sh generated-artifacts/my-copy.dump
```

## 2. Create an empty local database

Install PostgreSQL client tools locally (`createdb`, `psql`, and `pg_restore`).
Create a new empty database:

```bash
createdb zefohr_local
```

Set `LOCAL_DATABASE_URL` privately in your local shell to point to that
database on `localhost` (or your local PostgreSQL Unix socket). The restore
script rejects remote database hosts. Do not paste the URL into chat or commit
it:

```bash
export LOCAL_DATABASE_URL='postgresql://LOCAL_USER:LOCAL_PASSWORD@localhost:5432/zefohr_local'
```

## 3. Restore the downloaded archive

From the project root, run:

```bash
bash scripts/database/restore-local.sh /path/to/zefohr-current.dump
```

The restore script checks that the target has no user tables and stops rather
than clearing an existing database. It then restores the schema and rows and
prints counts for content sections, pages, posts, users, and leads.

To run the app against the restored local database:

```bash
DATABASE_URL="$LOCAL_DATABASE_URL" npm run dev
```

The app's other runtime environment variables, such as `SESSION_SECRET`, are
separate from the database dump and must be configured locally as needed.

This exports the **development database** backing the preview, not the
published production database. The dump can contain account records and lead
information; keep it private and delete it when you no longer need it.
