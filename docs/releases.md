# Releases and deployment

Kumiban is one repository. Work merges into `main` through pull requests. A **release** is what ships. Merging a pull request that changes the version in `package.json` releases it automatically: when CI passes on `main`, `.github/workflows/auto-release.yml` creates release `vX.Y.Z` at that commit, with the notes from `CHANGELOG.md`'s `## X.Y.Z` section, and runs `.github/workflows/release.yml` for it. A merge that doesn't change the version releases nothing. Publishing a GitHub release by hand runs `release.yml` the same way. `release.yml`

1. checks the tag's commit is on `main` and that CI's `check` passed on it (CI's `e2e` runs on pushes to `main` but isn't part of this gate, and `docker` runs by hand only; end-to-end tests run locally before each pull request, docs/testing.md);
2. builds and publishes the Docker image `ghcr.io/ogp-labs/kumiban:X.Y.Z` (and `latest`) for self-hosters; this build is the Docker check;
3. once the image is published, sends an optional `kumiban-release` dispatch (`{"tag": "vX.Y.Z"}`) to another repository, when the release hook secrets below are set. That is how a maintainer's own deploy, kept outside this repository, learns of a release. A release whose image fails to build sends nothing.

Pre-releases publish nothing.

## Cutting a release

1. In the pull request: bump `version` in `package.json` and `package-lock.json`, and add the release's entries to `CHANGELOG.md` under `## X.Y.Z`.
2. Merge it. When CI passes on `main`, the release, its image and the dispatch follow on their own (Actions → Auto-release). If CI fails on `main`, nothing is released; the next passing push with that version releases it.
3. To release by hand instead (a version without its own pull request), create the release on GitHub: tag `vX.Y.Z` on `main`, title `vX.Y.Z`, notes from the changelog.

Migrations run when the new version starts. They only move forward, so write them so the previous release still runs against the migrated database.

## Dependency updates

Dependabot (`.github/dependabot.yml`) opens grouped pull requests every Monday at 06:00 IST: npm minor and patch updates in one, majors in another, and one each for the bridge, GitHub Actions and the Docker base image. Security fixes come as soon as an alert appears, grouped too.

Dependency pull requests always ship together as one release: rather than merging Dependabot's pull requests one by one, a maintainer combines the ones to take into a single pull request (merge each Dependabot branch into it), bumps the patch version, lists every package in `CHANGELOG.md`, and merges that; auto-release then ships it. Dependabot closes its own pull requests once `main` has the new versions. Majors that need code changes stay out of the group and get their own pull request.

## Rolling back

Deploys, and so rollbacks, belong to wherever the release is deployed (for a self-hosted install, run the earlier image tag; see [self-hosting.md](self-hosting.md)). Every release's image stays published under its version. Migrations aren't undone by running an older version.

## One-time setup (repository admins)

Only admins can change any of this; forks and pull requests never see the secrets.

- **Release hook (optional):** secrets `RELEASE_HOOK_TOKEN` (a fine-grained token allowed to send `repository_dispatch` to the target repository) and `RELEASE_HOOK_REPO` (`owner/name`). Leave them unset and the `notify` job does nothing.
- **Branch and tag rules:** `main` takes changes through pull requests with passing CI, no force pushes or deletion; `v*` tags can't be moved or deleted except by admins; Actions can't approve pull requests and its token is read-only by default.
- **Actions:** default `GITHUB_TOKEN` permissions read-only; require approval before running workflows from outside contributors.
- **Container package:** make `ghcr.io/ogp-labs/kumiban` public after the first release, so self-hosters can pull it.

The hosted service's own configuration and secrets live with its host, never in this repository. Self-hosters bring their own; see [self-hosting.md](self-hosting.md).
