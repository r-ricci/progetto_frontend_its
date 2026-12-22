# Music School Timetable

This repository contains the Node.js/TypeScript API and a Vue 3/TypeScript desktop web application for the music-school timetable. The requirements and clarified behavior are documented in `plan.md`; repository-specific development rules are in `AGENTS.md`.

## Requirements

- Node.js 22 or newer and npm
- A writable private data directory outside the web root
- A modern Linux host for deployment
- HTTPS termination and a GDPR-compliant hosting agreement for production

## Install and build

```sh
npm ci
npm run build:all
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
| `VITE_API_BASE_URL` | No | Browser API base including `/api/v1`; defaults to the same-origin `/api/v1` proxy |
| `VITE_DEV_API_TARGET` | No | Backend origin for the Vite development proxy; default `http://127.0.0.1:3000` |

Use independent randomly generated secrets from the hosting provider's secret manager. Do not commit credentials or secrets. The backend rejects wildcard or comma-separated CORS origins.

## Initialize and run

Each command below is run from the repository root, after building:

```sh
npm run accounts:bootstrap
npm run year:create
npm start
```

For local development, run the API and frontend in separate terminals after initializing the databases:

```sh
npm run dev:backend
npm run dev
```

Open the Vite URL shown in the terminal (normally `http://localhost:5173`). The frontend uses the Vite proxy for `/api` and `/health` during development. Set `VITE_DEV_API_TARGET` if the API listens on a different origin.

For an isolated local test setup, run `npm run test:setup` to create three test administrators and an empty 2026–2027 academic year under `data/test`. The command does not overwrite existing test databases. Sign in with `test-admin-1`, `test-admin-2`, or `test-admin-3`; the password for each is `TestSchool-2026!`. Populate reference data and opening hours in the web UI.

To start the test backend and frontend together, run `npm run dev:test`. It creates the test databases only if they are missing and starts both services at `http://localhost:5174` (API port 3001). Stop both with Ctrl+C. This convenience command uses only the isolated `data/test` directory and fixed development-only secrets; do not use its credentials or secrets in production. It is not appropriate to bootstrap production databases automatically.

The production frontend build is written to `dist/frontend`; the backend build remains in `dist/backend`. When the API is hosted on another origin, set `VITE_API_BASE_URL` to that HTTPS API's `/api/v1` URL and configure the backend's exact `CORS_ORIGIN` to the frontend origin. Serve the frontend and API only over HTTPS.

`accounts:bootstrap` interactively creates exactly three administrator accounts. Passwords are entered without terminal echo, are never printed, and must be at least 12 characters. The account database can only be bootstrapped once.

`year:create` creates the first academic-year database and asks for its year and start/end dates. Later academic years are created through the authenticated rollover API after the current timetable is unanimously marked complete.

`npm run db:migrate` explicitly applies pending account and active-year migrations; the server also checks and applies pending migrations at startup.

The server starts without an active academic year so that `/health` and authentication remain available during initial provisioning. Timetable endpoints respond with `SERVICE_UNAVAILABLE` until a year database has been created.

## First-time setup in the web UI

Creating the administrator accounts and academic-year database does not populate the school's data. After signing in, use **Anagrafiche** to add the instruments, classrooms, teachers, and students; add instruments before students so each student can be assigned one. Then use **Calendario** to configure the school's opening hours and academic calendar, including holidays and exceptional closures. These tables and settings must be entered through the web UI before building the timetable.

## Tests

```sh
npm test
npm run test:frontend
npm run test:all
```

Backend tests use Node's built-in test runner and temporary databases. Frontend tests use Vitest and jsdom; neither suite uses production files.

Run `npm run benchmark:availability` to measure weekly availability with a temporary synthetic school dataset (600 students, 40 teachers, 12 classrooms, and 700 lessons). The benchmark prints single-request and three-concurrent-request timings, then removes its temporary databases.

Run `npm run test:e2e` to reset the isolated `data/test` databases, start the frontend and backend, and execute the Playwright browser suite in Chromium. Install Chromium once with `npx playwright install chromium`. The suite covers login, reference data, calendar settings, timetable creation, unanimous rollover, and read-only archive browsing.

The desktop frontend is Italian-language and includes administrator sign-in, reference data and calendar management, a FullCalendar-based whole-school weekly timetable, availability search, absence/recovery accounting views, real-time change status, annual rollover, archived-year browsing, and database downloads.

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
- `/api/v1/years`, unanimous timetable-completion confirmation, archived read-only views, and per-year database downloads
- WebSocket `/api/v1/events`, authenticated using the `admin-events` and access-token subprotocols

The WebSocket channel sends resource-change notifications only after committed writes; clients should refetch authoritative records after receiving an event or reconnecting.

## Operational notes

- The account database and one SQLite database per academic year live in `DATA_DIRECTORY`.
- SQLite uses foreign-key checks, a 5-second busy timeout, and write-ahead logging.
- Since TypeORM's SQLite driver uses one connection per database, API requests are serialized within a backend process to prevent overlapping transactions from sharing that connection. The expected three-user workload and small data set make this a deliberate correctness-first tradeoff.
- Configure the host's backup service for the private data directory. Academic-year databases are retained indefinitely; archived years are read-only in the application and can be downloaded by administrators.
- Browser clients are expected to store access and rotating refresh JWTs in local storage, as specified. This makes protection against cross-site scripting essential; serve the frontend only over HTTPS and apply a restrictive content-security policy.
- The frontend uses Vue Router, Pinia, Vite, FullCalendar's Vue 3 time-grid, and custom accessible CSS. Its Vite development server proxies the API and WebSocket endpoint; production deployments must route `/api/v1` and `/health` to the backend or configure `VITE_API_BASE_URL`.
- All three administrator accounts have equal privileges. There are no teacher or student accounts.
- Archived-year browsing uses an explicitly read-only SQLite connection on the server. Downloaded SQLite files are separate local copies and are not uploaded for browsing.
