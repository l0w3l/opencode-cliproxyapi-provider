# Contributing

Thanks for considering a contribution to `opencode-cliproxyapi-provider`.

## Development setup

Requirements: Node.js 22+ and npm.

```bash
npm install
npm run typecheck
npm test
npm run build
npm run check   # typecheck + tests + build
```

## Project layout

- `src/index.ts` — OpenCode V2 plugin entry (`Plugin.define`), integration/provider/tool transforms, refresh scheduler, and event handling.
- `src/options.ts` — plugin option parsing and defaults.
- `src/base-url.ts` — server URL resolution, connection metadata handling, and the `/connect` URL field.
- `src/catalog.ts` — CLIProxyAPI `/v1/models` and Codex catalog requests/parsing.
- `src/metadata.ts` — optional models.dev catalog parsing and aliases.
- `src/known.ts` — lookup over OpenCode's built-in provider/model catalog.
- `src/models.ts` — model assembly (capabilities, limits, variants, protocol packages).
- `src/*.test.ts` — Vitest unit tests.
- `dist/` — compiled ESM output and type declarations. **Committed on purpose.**

## Important: commit `dist/`

OpenCode installs package plugins (including `opencode plugin add github:...`) with install scripts disabled. Therefore `dist/` must be present in the repository and must match `src/`.

After changing anything in `src/`:

```bash
npm run build
git add src dist
git commit
```

CI runs `npm run check` and verifies that `dist/` is up to date (`git diff --exit-code -- dist`).

## Pull requests

- Keep changes focused and add or update tests for behavior changes.
- Run `npm run check` before pushing.
- Update `README.md`, `README.ru.md`, and `CHANGELOG.md` when user-facing behavior or options change.
- Do not commit real API keys, proxy URLs with credentials, or other secrets.

## CI/CD and publishing

- `.github/workflows/ci.yml` runs typecheck, tests, build, and verifies that committed `dist/` is up to date on every push and pull request.
- `.github/workflows/publish.yml` runs on `v*` tags (and manually via **Run workflow**): it reruns checks, verifies the tag matches `package.json`'s version, publishes to npm via **npm Trusted Publishing (OIDC)**, and creates a GitHub Release.
- No GitHub repository secret (`NPM_TOKEN`) is needed: authentication uses a short-lived OIDC token from GitHub Actions (`id-token: write`).

### First publish (one time)

npm requires the package to exist before a trusted publisher can be configured, so publish the first version once locally (with your npm account and 2FA):

```bash
npm login
npm publish --access public
```

### Enable Trusted Publishing on npmjs.com

After the package exists, open its npm settings:

`https://www.npmjs.com/package/opencode-cliproxyapi-provider/access`

(or npmjs.com → **Packages** → **opencode-cliproxyapi-provider** → **Settings** → **Trusted publishing**) and add a **GitHub Actions** trusted publisher:

- **Organization or user:** `l0w3l`
- **Repository:** `opencode-cliproxyapi-provider`
- **Workflow filename:** `publish.yml` (filename only, case-sensitive)
- **Environment name:** leave empty
- **Allowed actions:** allow `npm publish` (direct publishing)

With npm CLI 11.15+ you can also configure it from the terminal (package must already exist, 2FA enabled on the npm account):

```bash
npm install -g npm@latest
npm trust github opencode-cliproxyapi-provider \
  --repo l0w3l/opencode-cliproxyapi-provider \
  --file publish.yml \
  --allow-publish \
  --yes
```

### Release flow

```bash
npm version patch   # or minor / major; updates package.json, lockfile, commits and creates vX.Y.Z tag
git push --follow-tags
```

Pushing the `v*` tag triggers `.github/workflows/publish.yml` on GitHub-hosted runners. The workflow runs checks, verifies the tag matches `package.json`, publishes to npm with provenance (or skips publishing if that version is already on npm), and creates a GitHub Release. A trusted publisher configuration must complete its first successful publish within 2 days of creation.
