# Releases and deployment

Kumiban is one repository. Work merges into `main`; nothing is published from it. A **release** is what ships: publishing a GitHub release for a tag `vX.Y.Z` on `main` runs `.github/workflows/release.yml`, which

1. checks the tag's commit is on `main` and that CI's `check` passed on it (CI's `e2e` runs on pushes to `main` but isn't part of this gate, and `docker` runs by hand only; end-to-end tests run locally before each pull request, docs/testing.md);
2. builds and publishes the Docker image `ghcr.io/ogp-labs/kumiban:X.Y.Z` (and `latest`) for self-hosters; this build is the Docker check;
3. once the image is published, sends an optional `kumiban-release` dispatch (`{"tag": "vX.Y.Z"}`) to another repository, when the release hook secrets below are set. That is how a maintainer's own deploy, kept outside this repository, learns of a release. A release whose image fails to build sends nothing.

Pre-releases publish nothing.

## Cutting a release

1. Add the release's entries to `CHANGELOG.md` under `## X.Y.Z`, in a normal pull request.
2. After it merges, create the release on GitHub: tag `vX.Y.Z` on `main`, title `X.Y.Z`, notes from the changelog.
3. The Release workflow's run shows the gate, the image and the dispatch.

Migrations run when the new version starts. They only move forward, so write them so the previous release still runs against the migrated database.

## Rolling back

Deploys, and so rollbacks, belong to wherever the release is deployed (for a self-hosted install, run the earlier image tag; see [self-hosting.md](self-hosting.md)). Every release's image stays published under its version. Migrations aren't undone by running an older version.

## One-time setup (repository admins)

Only admins can change any of this; forks and pull requests never see the secrets.

- **Release hook (optional):** secrets `RELEASE_HOOK_TOKEN` (a fine-grained token allowed to send `repository_dispatch` to the target repository) and `RELEASE_HOOK_REPO` (`owner/name`). Leave them unset and the `notify` job does nothing.
- **Branch and tag rules:** `main` takes changes through pull requests with passing CI and a review; only admins can create `v*` tags and releases; `.github/` changes need a maintainer's review (CODEOWNERS).
- **Actions:** default `GITHUB_TOKEN` permissions read-only; require approval before running workflows from outside contributors.
- **Container package:** make `ghcr.io/ogp-labs/kumiban` public after the first release, so self-hosters can pull it.

The hosted service's own configuration and secrets live with its host, never in this repository. Self-hosters bring their own; see [self-hosting.md](self-hosting.md).
