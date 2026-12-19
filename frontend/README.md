# Chat frontend

The application uses React, Vite, Vitest and Node.js. The verified local version is Node 24.12. Run these commands in this directory.

- `npm ci` installs the locked dependencies.
- `npm start` starts Vite on loopback port 3000. Use http://localhost:3000 with the development API on port 8000. Include that exact origin in the backend development allowlist.
- `npm test` runs the session tests.
- `npm run build` generates the production site under `build/`. FastAPI serves these files on the same origin as the API.
- `npm audit` checks the lockfile for advisories.

The optional `REACT_APP_GIPHY_API_KEY` in the frontend environment is public in the generated browser code. Keep database credentials, signing keys and private service tokens out of frontend configuration.

After building, run `backend/venv/Scripts/python.exe backend/test_browser.py` from the repository root on Windows for the browser regression suite. The test requires PostgreSQL command-line tools and Edge, creates a temporary local database and uses synthetic video and audio. It never starts a tunnel.
