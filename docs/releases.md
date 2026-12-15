# Releases and deployment

Kumiban is one repository. Work merges into `main`; nothing deploys from it. A **release** is what ships: publishing a GitHub release for a tag `vX.Y.Z` on `main` runs `.github/workflows/release.yml`, which

1. checks the tag's commit is on `main` and that CI's `check` passed on it (CI's `e2e` runs on pushes to `main` but isn't part of this gate, and `docker` runs by hand only; end-to-end tests run locally before each pull request, docs/testing.md);
2. builds and publishes the Docker image `ghcr.io/ogp-labs/kumiban:X.Y.Z` (and `latest`) for self-hosters; this build is the Docker check;
3. once the image is published, deploys that tag to the maintainers' hosted service (a Railway service), after a maintainer approves the `production` environment. A release whose image fails to build never deploys.

Pre-releases publish nothing and deploy nothing.

## Cutting a release

1. Add the release's entries to `CHANGELOG.md` under `## X.Y.Z`, in a normal pull request.
2. After it merges, create the release on GitHub: tag `vX.Y.Z` on `main`, title `X.Y.Z`, notes from the changelog.
3. Approve the `production` deployment when the workflow asks. The deploy job streams Railway's build log and fails if the deploy fails.

Migrations run when the new version starts. They only move forward, so write them so the previous release still runs against the migrated database.

## Dependency updates

Dependabot (`.github/dependabot.yml`) opens grouped pull requests every Monday at 06:00 IST: npm minor and patch updates in one, majors in another, and one each for the bridge, GitHub Actions and the Docker base image. Security fixes come as soon as an alert appears, grouped too. A dependency pull request without a version bump ships with the next release.

## Rolling back

Run the **Release** workflow by hand (Actions → Release → Run workflow) and pick the earlier tag under "Use workflow from". It skips the image build (that tag's image was published with its release) and deploys that tag's code; it does not undo migrations. The host's dashboard can also redeploy an earlier deployment.

## One-time setup (repository admins)

Only admins can change any of this; forks and pull requests never see the secrets.

- **Environment `production`:** required reviewer; deployment branches and tags limited to tags matching `v*`. Secret `RAILWAY_TOKEN`: a Railway *project token* for the production environment (it can deploy, nothing else). Variable `RAILWAY_SERVICE`: the service name or id.
- **The hosted service (on Railway):** turn off GitHub auto-deploys, so a release is the only way in. It builds from `railway.json` (the `Dockerfile`), so no build or start settings are needed on the service.
- **Branch and tag rules:** `main` takes changes through pull requests with passing CI and a review; only admins can create `v*` tags and releases; `.github/` changes need a maintainer's review (CODEOWNERS).
- **Actions:** default `GITHUB_TOKEN` permissions read-only; require approval before running workflows from outside contributors.
- **Container package:** make `ghcr.io/ogp-labs/kumiban` public after the first release, so self-hosters can pull it.

The hosted service's own configuration and secrets live with its host, never in this repository. Self-hosters bring their own; see [self-hosting.md](self-hosting.md).
