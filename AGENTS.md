# Working on this repository

A Pi Roam plugin in `plugins/pages/`. Read Pi Roam's docs `pi:writing-plugins` and `pi:plugins` before changing it.

```sh
npm install --ignore-scripts
npm run format
npm run check    # tsc, Biome, pi-roam plugin check
npm test         # a real server with a stand-in htmlbin; never contacts htmlbin.dev
pi-roam apply    # roll the change into a running Pi
```

## Rules

- Keep the plugin in `plugins/pages/`. At the repository root, its `node_modules` makes the test server refuse Pi's
  vault and sign-in imports.
- Tokens live only in Pi's vault. Never put one in thing state, a tool result, a log or an error.
- An agent publishes only for the person whose message it is answering (`asker` in `worker.ts`).
- Never retry a request that changes something on htmlbin.
- Stored tables are versioned: after a release, a change needs a new version and a migration (`pi:data`).
- htmlbin's API contract: <https://htmlbin.dev/openapi.json>.
