# Agent Guidelines

## Project context

This repository implements the music-school timetable application described in `progetto-02-strumento.pdf` and planned in `plan.md`.

Do not use `plan.md` as a substitute for implementation decisions. Follow the user's clarified requirements over the PDF where they differ.

Always ask the user when in doubt.

## Language

- Write code, API names, schemas, comments, commits, documentation, test descriptions, logs, and variable names in English.
- Write all frontend text displayed to users in Italian.
- Keep API and domain names in English.

## Technologies used

Use the languages and libraries defined in `plan.md`. If these technologies are not appropriate or there is a better way to do things, feel free to recommend alternatives, but always ask for approval before adding new dependencies.

## Repository organization

Keep backend and frontend responsibilities separate.

- Put authentication, authorization, validation, scheduling, accounting, confirmation, rollover, and database access rules in the backend.
- Keep the frontend focused on rendering, navigation, accessible interactions, API/WebSocket state, and Italian localization.
- Do not duplicate scheduling or recovery rules in the frontend.
- Keep domain logic independent of Express and Vue where practical.

## Work discipline

- Make the smallest complete change that satisfies the requirement.
- Read relevant code and tests before editing; do not assume repository conventions from an empty checkout.
- Update directly related documentation and scripts.
- Run the smallest relevant test suite first, then broaden validation only if needed.
- Leave no temporary database files, credentials, or generated artifacts in the repository.
- Surface unresolved choices and errors explicitly rather than making a speculative implementation decision.
- Ask the user before making architectural decisions.
