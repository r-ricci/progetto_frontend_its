# Implementation Plan: Music School Timetable Application

## 1. Problem and objective

Build a working, maintainable web application for the three authorized administrators to manage the weekly timetable and student recovery debt for the current academic year. The application must support concurrent real-time editing, prevent scheduling conflicts and incompatible room assignments, maintain dated absence/recovery records, and support a controlled annual database rollover.

The repository started with only `progetto-02-strumento.pdf`. It now contains the TypeScript backend and is being extended with the approved desktop frontend.

Implementation status: the backend core is in place. Frontend work covers the core administrator workflows in phases 2–6; the offline SQLite viewer remains deferred.

## 2. Confirmed requirements

- Language for code, API, comments, variable names, and communication: English.
- User-facing frontend language: Italian.
- Authorized users: exactly three named administrator accounts (two secretaries and director) with the same privileges.
- Authentication: username/password plus JWT stored in browser local storage.
- JWT expiry uses generally accepted durations and automatic renewal.
- Backend: Node.js/TypeScript with Express.js, planned use of TypeORM and SQLite, `ws`, and AJV.
- Frontend: Vue/TypeScript.
- The initial frontend targets desktop browsers; mobile-specific layouts are out of scope.
- Deployment: GDPR-compliant external hosting provider with contract, backups, and no local server; no encrypted SQLite storage requirement.
- Data: account database is separate from academic-year databases.
- Admin accounts are created during backend deployment.
- One active academic year database at a time.
- The timetable is recreated from scratch for each academic year.
- Opening/closing hours are configured per weekday.
- Academic-year start/end dates and holiday periods are configurable.
- Exceptional closing days are supported and lessons in those days require recovery.
- Lesson starts and ends are arbitrary times within opening hours.
- A pause of at least six minutes is required between adjacent lessons.
- All lessons are individual.
- The schedule is stored as a recurring weekly pattern and expanded into dated occurrences when needed.
- Advance student absence releases only the affected dated occurrence and leaves the recurring pattern unchanged.
- Advance or late teacher absence increases the student's debt by the full duration of the missed lesson.
- Student absences do not increase recovery debt.
- Recovery minutes are the accounting unit; a recovery lesson may be longer than the student's usual duration but never shorter.
- A missed or scheduled recovery has its own dated record and linked source lesson.
- Admin corrections/undoes must update recovery accounting consistently.
- Room compatibility is derived from instruments and rooms:
  - noisy instruments require insulated rooms;
  - piano-dependent instruments require rooms containing a piano;
  - both requirements may apply together.
- Calendar and conflict rules must prevent overlap, partial overlap, and room/teacher/student double booking.
- Concurrent edits must be delivered in real time to connected admins via WebSocket.
- Conflicting writes must be rejected by the server rather than silently overwriting state.
- A confirmation dialog is required for normal create/update/delete operations and before timetable no-confirmation mode is enabled.
- No-confirmation mode applies only to timetable changes and may be enabled at any time.
- Initial data entry is manual through frontend forms.
- A no-import, no-printing, no-teacher-access initial scope.
- At normal rollover, copy only students, teachers, classrooms, instruments, and recovery-minute counts.
- Timetable completion requires all three admin confirmations; confirmations are reversible until the immediately atomic execution.
- Old-database deletion requires all three confirmations; the same immediate-execution and reversible-confirmation rule applies.
- Once all confirmations are recorded, the operation executes immediately.
- On rollover, unused students and teachers are purged only after timetable completion; classrooms and instruments remain.
- Downloaded SQLite database read-only support is a later stage, not an initial development focus.
- Out-of-scope: enrollments/payment, exams/evaluations, compensation, materials, orchestra/choir, automatic family messages, concert-room booking, and other explicitly excluded features in the PDF.

## 3. Proposed architecture

Use a two-process HTTP/WebSocket application served in a browser:

1. Vue/TypeScript frontend
2. Express/TypeScript backend
3. SQLite database per academic year
4. Separate SQLite database for admin accounts
5. WebSocket connection for authenticated real-time change broadcasts

The backend is the authority for authentication, validation, conflict checking, minute-counter accounting, dated occurrence expansion, confirmation workflows, and database rollover. The frontend renders the Italian UI and sends AJV-validated requests through a versioned REST API. SQLite transactions provide atomic writes and reject conflicting database mutations.

Approved frontend implementation choices: Vue 3 and TypeScript with Vite, Vue Router, Pinia, Vitest/Vue Test Utils, semantic HTML, FullCalendar for the timetable calendar's core week/time-grid behavior, and custom accessible CSS for the surrounding application. The core interface includes administrator sign-in, reference and calendar management, weekly timetable and availability workflows, absence/recovery views, authenticated live updates, and rollover/backup operations. The offline SQLite viewer is excluded from this implementation.

This plan does not change the baseline technologies. Before adding any dependency or replacing a proposed library, obtain explicit approval.

## 4. Implementation phases

### Phase 1: Project foundation

- Initialize separate backend and frontend packages with TypeScript configuration.
- Establish scripts for install, migrate, seed/deploy accounts, test, and local development.
- Create a clean environment configuration and one-command README startup instructions.
- Add AJV request validation and centralized API error handling.
- Configure strict CORS, secure cookie/token behavior where applicable, password hashing, and JWT issuance/renewal.
- Add database migration support for:
  - separate users/accounts database;
  - academic-year database template;
  - students, teachers, classrooms, instruments, timetable patterns, dated exceptions/occurrences, absence records, recovery records, opening hours, and pending confirmation operations.
- Define a single-source domain time model using minute offsets or ISO-free local time values, avoiding OS-specific and DST-dependent behavior.

### Phase 2: User and reference data

- Implement deployment-seeded admin accounts and password setup workflow.
- Implement Italian-facing list, create, edit, and delete screens for:
  - students;
  - teachers;
  - instruments and their `noisy`/`needsPiano` attributes;
  - classrooms and their `isInsulated`/`hasPiano` attributes;
  - opening hours;
  - academic-year boundaries;
  - holiday periods;
  - exceptional closing days.
- Require confirmation for all normal mutations except explicit no-confirmation timetable operations.
- Use keyboard-operable forms and dialogs, with visible validation and error states.

### Phase 3: Recurring timetable domain

- Model recurring weekly lesson patterns plus dated overrides/occurrences.
- Expand recurring patterns into dated occurrences for searches and conflict checks.
- Implement weekend/weekday and holiday-aware date expansion within the configured academic year.
- Implement:
  - a time interval overlap predicate;
  - six-minute minimum separation after/before lessons;
  - student/teacher/classroom conflict checks;
  - room compatibility checks;
  - opening-hours and academic-calendar checks.
- Execute timetable mutations in SQLite transactions.
- Include expected revision/version or equivalent optimistic concurrency metadata so stale writes cannot overwrite newer data.
- Store and return conflict details with the created/updated resource.

### Phase 4: Search and recovery workflows

- Implement a fast free-slot search for a selected student, teacher, instrument, and duration.
- Expand the selected week's relevant recurring patterns to dated candidates.
- Filter candidates through room, opening-hours, calendar, teacher, student, and six-minute-separation rules.
- Return deterministic, sorted Italian-visible results.
- Implement a teacher-absence workflow that:
  - records the affected dated lesson or pattern occurrence;
  - increases student recovery debt by lesson duration;
  - makes the affected dated slot available.
- Implement a student-advance absence workflow that:
  - releases the affected dated occurrence;
  - does not increase debt.
- Implement recovery scheduling:
  - searches for a valid free slot;
  - requires duration >= source lesson's usual duration;
  - links recovery to source absence;
  - decreases debt by recovery duration;
  - preserves debt if the recovery is later skipped.
- Implement correction/undo operations that reverse the corresponding dated accounting effects transactionally.

### Phase 5: Real-time collaboration

- Authenticate WebSocket upgrades with JWT.
- Broadcast only to authenticated connected admin accounts.
- Broadcast typed invalidation/change events for timetable, entities, calendar, recoveries, and confirmation state.
- Refetch or patch affected Vue state without broadcasting server secrets.
- Reconnect with bounded retry and resync state after reconnect.
- Ensure the UI indicates stale/disconnected state instead of silently operating as if changes are persisted.

### Phase 6: Annual rollover

- Create a new academic-year database from a migration/template.
- Import:
  - all students;
  - all teachers;
  - all classrooms;
  - all instruments;
  - all recovery-minute counts.
- Do not copy timetable patterns or dated records.
- Model confirmation requests with independent per-admin confirmation and revoke capability.
- Execute at the moment the third confirmation is submitted, inside a transaction/atomic operation.
- Provide two separate unanimous workflows:
  1. timetable-complete confirmation;
  2. old-database deletion confirmation.
- Record a clear warning and require the old database to be downloaded and retained on at least two disks as an operational step.
- Purge unused students and teachers only after timetable completion; retain all classrooms and instruments.
- Enforce that only the three valid admin identities may confirm.

### Phase 7: Offline SQLite read-only view

- Defer implementation until core workflow acceptance is complete.
- Add a WebAssembly SQLite library only after an explicit dependency decision.
- Load a downloaded database in the frontend with no server upload.
- Enforce read-only UI and display clear “offline snapshot” status.
- Verify the snapshot is not a routine collaboration path.

### Phase 8: Hardening and delivery

- Add automated tests for overlap, six-minute spacing, room compatibility, counter accounting, recurring exceptions, and concurrent writes.
- Add integration tests for WebSocket broadcasts and authentication.
- Add a repeatable concurrent-admin test described in the technical report.
- Measure and document one real free-slot search for a battery student with 12 rooms and a full timetable.
- Add backup/restore operating instructions and deployment runbook.
- Provide one command for clean-machine setup and a one-command local startup.
- Create credentials for local test accounts in README or delivery documentation.
- Prepare the PDF technical report later from measured evidence.

## 5. Testing and acceptance plan

- Unit and integration tests:
  - partial, exact, nested, and adjacent interval overlaps;
  - six-minute gap enforcement;
  - noisy/piano room compatibility;
  - teacher/student/classroom conflicts;
  - holiday/exception calendar behavior;
  - recurring pattern to dated occurrence expansion;
  - advance/student and teacher absences;
  - recovery duration and debt accounting;
  - correction/undo accounting;
  - stale/expected-revision writes;
  - unanimous confirmations and revocation.
- Concurrent browser test:
  - both admins open the same date/slot;
  - first submits a change;
  - second receives live state and submits the same slot;
  - verify exactly one write succeeds and the loser receives the current state.
- Real-time test:
  - verify all connected admin sessions receive entity/timetable updates.
- Recovery test:
  - call an instructor in the courtyard with a 6-minute break;
  - count UI steps and verify state remains consistent if interrupted.
- Performance test:
  - record measured request-to-results latency for a fully populated timetable, with 12 rooms and a noisy battery instrument.
- Manual verification:
  - keyboard-only timetable entry;
  - normal confirmation dialog;
  - no-confirmation timetable mode;
  - JWT expiry/renewal;
  - reconnection and stale-state behavior;
  - deployed login and clean-machine setup.

## 6. Repository structure

```text
/
  README.md
  package.json
  backend/
    src/
      auth/
      calendar/
      entities/
      scheduling/
      recovery/
      rollover/
      realtime/
      validation/
      database/
    test/
  frontend/
    src/
      assets/
      composables/
      services/
      stores/
      views/
    test/
  docs/
```

The exact structure may be refined after package and framework scaffolding, but it should preserve domain boundaries and avoid frontend-dependent backend rules.

## 7. Risks and mitigations

- Concurrent writes: enforce optimistic revision and transactions at the backend.
- Ambiguous six-minute spacing across opening-hour and exception boundaries: centralize interval logic.
- Recovery over-credit or under-credit: centralize minute accounting and test every state transition.
- Accidental rollover deletion: require three reversible confirmations and execute only on the third confirmation.
- SQLite operational loss: provide export/backup instructions, account for provider backups, and treat deletion as separately confirmed.
- Browser JWT storage risk: use short-lived JWTs with an approved automatic renewal mechanism, HTTPS, strict CORS, and logout behavior.
- Offline SQLite support: defer to avoid destabilizing the initial release.
- Scope expansion: keep future extensibility via separate roles/permissions only in architecture, with no extra UI or accounts now.

## 8. Remaining explicit decisions

- Confirm provider-specific HTTPS and deployment requirements after the hosting provider is selected.
- Confirm the PDF technical-report format and whether it should be produced from repository documentation or entered in the supplied form.
- Obtain explicit approval before adding any dependency for the deferred offline SQLite viewer.
