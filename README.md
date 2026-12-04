# Music School Timetable Backend

This repository currently contains the Node.js/TypeScript backend for the music-school timetable application. The browser client is not included yet. The requirements and clarified behavior are documented in `plan.md`; repository-specific development rules are in `AGENTS.md`.

## Requirements

- Node.js 22 or newer and npm
- A writable private data directory outside the web root
- A modern Linux host for deployment
- HTTPS termination and a GDPR-compliant hosting agreement for production

## Install and build

```sh
npm ci
npm run build
```

## Configure

Set these environment variables in the process manager or deployment secret store:

| Variable | Required | Meaning |
| --- | --- | --- |
| `DATA_DIRECTORY` | Yes for deployment | Private directory for SQLite files; default is `./data` for local development |
| `ACCOUNTS_DATABASE_PATH` | No | Override account DB path; default is `$DATA_DIRECTORY/accounts.sqlite` |
| `JWT_ACCESS_SECRET` | Yes | At least 32 bytes of high-entropy secret material |
| `JWT_REFRESH_SECRET` | Yes | A different secret of at least 32 bytes |
| `API_HOST` | No | Listen address; default `127.0.0.1` |
| `API_PORT` | No | Listen port; default `3000` |
| `CORS_ORIGIN` | No | One exact frontend origin; default `http://localhost:5173` |

Use independent randomly generated secrets from the hosting provider's secret manager. Do not commit credentials or secrets. The backend rejects wildcard or comma-separated CORS origins.

## Initialize and run

Each command below is run from the repository root, after building:

```sh
npm run accounts:bootstrap
npm run year:create
npm start
```

`accounts:bootstrap` interactively creates exactly three administrator accounts. Passwords are entered without terminal echo, are never printed, and must be at least 12 characters. The account database can only be bootstrapped once.

`year:create` creates the first academic-year database and asks for its year and start/end dates. Later academic years are created through the authenticated rollover API after the current timetable is unanimously marked complete.

`npm run db:migrate` explicitly applies pending account and active-year migrations; the server also checks and applies pending migrations at startup.

The server starts without an active academic year so that `/health` and authentication remain available during initial provisioning. Timetable endpoints respond with `SERVICE_UNAVAILABLE` until a year database has been created.

## Tests

```sh
npm test
```

Tests use Node's built-in test runner and temporary databases. They do not use production files.

## API outline

All application endpoints use `/api/v1`. Authentication endpoints:

- `POST /api/v1/auth/login`
- `POST /api/v1/auth/refresh`
- `POST /api/v1/auth/logout`
- `GET /api/v1/auth/me`

All other routes require an access JWT in `Authorization: Bearer <token>`. Mutations that replace a versioned resource require its `ETag` value in `If-Match`; stale revisions receive `412 PRECONDITION_FAILED`. Request validation is performed by AJV and errors are returned as `{ "error": { "code": "...", "message": "...", "details": ... } }`.

Core routes include:

- `GET|POST|PUT|DELETE /api/v1/students`
- `GET|POST|PUT|DELETE /api/v1/teachers`
- `GET|POST|PUT|DELETE /api/v1/instruments`
- `GET|POST|PUT|DELETE /api/v1/classrooms`
- `/api/v1/school-year`, `/api/v1/opening-hours`, `/api/v1/holidays`, `/api/v1/closures`
- `/api/v1/lesson-patterns`, `/api/v1/availability`, `/api/v1/absences`, `/api/v1/recoveries`
- `/api/v1/years` and the unanimous completion/deletion confirmation routes
- WebSocket `/api/v1/events`, authenticated using the `admin-events` and access-token subprotocols

The WebSocket channel sends resource-change notifications only after committed writes; clients should refetch authoritative records after receiving an event or reconnecting.

## Operational notes

- The account database and one SQLite database per academic year live in `DATA_DIRECTORY`.
- SQLite uses foreign-key checks, a 5-second busy timeout, and write-ahead logging.
- Since TypeORM's SQLite driver uses one connection per database, API requests are serialized within a backend process to prevent overlapping transactions from sharing that connection. The expected three-user workload and small data set make this a deliberate correctness-first tradeoff.
- Configure the host's backup service for the private data directory. Before unanimously deleting an archived year, each administrator must affirm that the database was downloaded and copied to at least two backup disks. The application cannot verify the physical copies.
- Browser clients are expected to store access and rotating refresh JWTs in local storage, as specified. This makes protection against cross-site scripting essential; serve the frontend only over HTTPS and apply a restrictive content-security policy.
- All three administrator accounts have equal privileges. There are no teacher or student accounts.
- SQLite WebAssembly/offline browsing is deferred and is not included in this backend.
