# Contributing

Thanks for helping. Reports of a utility that works or doesn't are as useful as code: see [Check a utility](docs/utilities.md#check-a-utility).

## Making a change

1. Branch from `main`, or from `beta` for work that should go out as a beta first.
2. Run the checks. The Build workflow runs the same ones on Node 22, 24 and 26 for every pull request:

   ```sh
   npm ci
   npm run lint
   npm run build
   npm test
   npm audit
   ```

3. Add a line to the `## Unreleased` section of [CHANGELOG.md](CHANGELOG.md), and update the README or `docs/` if what users see changes.
4. Open a pull request. Nothing is pushed to `main` or `beta` directly.

## Releases

Releases are published by the Release workflow through npm trusted publishing, with no npm token. A merge publishes only when it changes the version in `package.json` to one that has no `v` tag yet. Merges that leave the version alone publish nothing.

There are two branches that publish:

| Branch | Versions | npm tag | GitHub release | Who gets it |
| --- | --- | --- | --- | --- |
| `main` | `0.4.0` | `latest` | normal | everyone, as an update in the Homebridge UI |
| `beta` | `0.4.0-beta.1` | `beta` | pre-release | only people who choose a beta |

The workflow stops before building if the version doesn't fit the branch: a stable version on `beta`, a beta (or any other `-` version) on `main`, or a version that isn't newer than the current `latest` release. A beta counts by the version before `-beta`, so `0.4.0-beta.1` can go out while `latest` is `0.3.1`, but `0.3.1-beta.1` can't.

The release notes are the matching `## <version>` section of CHANGELOG.md, so rename `## Unreleased` to the new version in the same pull request that bumps it.

### Cut a stable release

1. In a pull request to `main`, set the version in `package.json` and `package-lock.json` (for example with `npm version 0.4.0 --no-git-tag-version`) and rename `## Unreleased` in CHANGELOG.md to `## 0.4.0`.
2. Merge it. The workflow publishes `0.4.0` under `latest` and creates the `v0.4.0` GitHub release.

### Cut a beta

1. Bring `beta` up to date with `main` first, so a beta never lacks a fix that's already released. On GitHub, open a pull request from `main` into `beta` and merge it.
2. Merge the beta's changes into `beta` through pull requests.
3. In a pull request to `beta`, set the version to the next stable version plus `-beta.1`, for example `npm version 0.4.0-beta.1 --no-git-tag-version`, and add a `## 0.4.0-beta.1` section to CHANGELOG.md with what testers should try.
4. Merge it. The workflow publishes `0.4.0-beta.1` under the `beta` tag and creates a GitHub pre-release.
5. For fixes during testing, repeat with `0.4.0-beta.2`, `0.4.0-beta.3` and so on.

### Promote a beta to stable

1. Open a pull request from `beta` into `main` that sets the version to `0.4.0` and gathers the beta sections of CHANGELOG.md into one `## 0.4.0` section.
2. Merge it. The workflow publishes `0.4.0` under `latest`. Testers on a beta get it as a normal update, since `0.4.0` is newer than any `0.4.0-beta.N`.

After that, npm's `beta` tag still points at the last beta until the next one replaces it. That's harmless, because the Homebridge UI updates everyone to `latest`. To point it at the stable version anyway, run `npm dist-tag add homebridge-opower@0.4.0 beta` while signed in to npm.

### npm settings

The trusted publisher on npmjs.com names this repository and the workflow file `release.yml`, with no environment. npm doesn't check the branch, so `main` and `beta` both publish through the same setting. If an environment is ever added to the workflow, add the same name to the trusted publisher, or publishing stops.
