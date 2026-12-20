# UAC project operations

## Source ownership

| Repository | Purpose | Production source | Live target |
| --- | --- | --- | --- |
| `mikkelrask/uaclaunchcontrol` | Electron launcher | `main`; published versions use release tags | GitHub Releases |
| `mikkelrask/uac-landingpage` | Astro documentation | `main` | `uac-soft.online` / Pages `rip-tear` |
| `mikkelrask/uac-registry` | Registry Worker | `main` | `db.uac-soft.online` / Worker `uac-registry` |
| `mikkelrask/uac-registry-admin` | Editorial interface | `main` | `sam.uac-soft.online` |
| `mikkelrask/uac-registry-frontend` | Public registry | `main` | `registry.uac-soft.online` |
| `mikkelrask/uac-downloads-tracker` | Dashboard, collector, D1 reference schema | `main` | `stats.uac-soft.online` / Worker `uac-dl-collector` |
| AUR `uac-launch-control-bin` | Arch binary package | `master` (AUR convention) | AUR |

The registry API, admin and tracker GitHub repositories are private. Repository
separation is intentional: clone the owning source before changing a deployed
component. The temporary `uac-download-stats` recovery checkout is superseded by
`uac-downloads-tracker` and is not the deployment source.

## Branches and checks

Use focused feature branches and small logical commits. `main` is the shared web
production branch; `dev` can hold work not yet selected for production. Legacy
Next.js docs history is preserved separately and is not the current Astro site.
Only deploy a commit that has been pushed to `origin/main`.

All JavaScript repositories use Node.js 24 and npm with `package-lock.json`.
`npm run check` is the CI entry point. PRs and pushes to `main`/`dev` run checks.
The launcher checks Linux, Windows and macOS; release packaging remains in the
separate tag/manual release workflow. The web checks do not publish anything.

For AUR, keep `master`, validate with `makepkg --verifysource`, and compare
`makepkg --printsrcinfo` with `.SRCINFO` before publishing a package update.

## Explicit production commands

Each web repository has `OPERATIONS.md`, `production.json`, and these commands:

```sh
npm ci
npm run check
npm run deploy:production -- --dry-run
npm run deploy:production
```

The tracker also has `npm run deploy:collector`, which is separate from dashboard
publishing. The collector's GitHub authentication and five-minute schedule are
tracked alongside the source; its secret values remain in Cloudflare.

The deploy command archives the pushed main commit to a temporary directory,
installs locked dependencies, builds/checks, and uploads that clean snapshot.
This excludes untracked files, local environment files and stale build output.
The command uses a pinned project-local Wrangler and records the source commit,
immutable deployment URL or Worker version, and health-check result under
`.wrangler/deployments/`.

Local commands use the existing Wrangler OAuth login. Explicit token mode is
available with `--auth=token`; credentials stay in the environment. No GitHub
production secret is needed for this manual workflow. Git and tar are required.
The shared runner is maintained in `tools/operations/deploy-production.mjs` and
vendored into the five web repositories; update those copies together.

Cloudflare automatic docs production and preview builds are disabled. Updating a
branch or merging CI/tooling changes does not publish guides automatically.

## Changes spanning repositories

Track the work in one issue with links to the related branches/commits and a
short, observable acceptance checklist. Include documentation and packaging when
user-facing behavior changes. For registry interface changes, deploy the API
before its clients and preserve compatibility with already-installed launchers.

Keep database migrations explicit and versioned. Deployment never seeds or migrates
production databases, and checks use local/isolated fixtures. Before a live data
migration, record its backup and recovery plan separately from the code deployment.

## Verification and rollback

The deploy command checks the new deployment and saves a receipt. A failed health
check does not undo an upload: use the immutable URL and receipt to investigate,
then restore the prior deployment in Cloudflare if necessary. Pages and Worker
code rollbacks do not roll back D1 data.

For visible changes, verify the acceptance criteria on the relevant viewport and
interaction paths. Equal card widths, a fully available table, and initial mobile
zoom are distinct behaviors and should be checked separately.
