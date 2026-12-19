# Contributing to Image2World

Start with the [bundled office](../README.md#quick-start). It gives everyone
the same scene for reproducing viewer and navigation issues. For a minimal
map with known geometry, use `public/worlds/reference-rooms`.

## Make a change

1. Install Node.js 24, run `npm ci`, then `npm run demo`.
2. Work on a branch and add a regression test for behavior changes.
3. Stage the intended files and inspect `git diff --cached --stat`. Check the
   actual diff locally for names, paths, credentials and personal images.
4. Stop the development server and run `npm run check`. The privacy scan
   inspects staged files. The documentation check validates local links and
   headings. CI repeats both checks on the pushed commit.
5. Explain what you changed, how to reproduce it and which checks you ran.
   For navigation changes include the map resolution, robot radius and
   before/after measurements on the same input.

## Pick the right test

- For UI and API changes, follow the [production smoke tests](../docs/development/TESTING.md).
- For Atlas changes, install `backend/requirements-navigation.txt` and run
  `python scripts/verify_atlas.py` after building. Its simulated transport
  requires no API key or paid calls.
- For geometry and planning, use the CPU tests listed in [CI](workflows/ci.yml).
  Distinguish planned routes, physics replays and independent scan checks.

Keep personal captures and local reports outside the checkout. The privacy
check cannot recognize private content inside images or identify every secret.
Do not post credentials, sensitive logs or private scene names in public issues.
For a security concern, use a private reporting channel.
