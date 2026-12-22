---
outline: [2, 3]
---

# Continuous Integration

The CI tests the packages and publishes one Docker image per service, `kalisio/<service>` (eg. `service-kapture` → `kalisio/kapture`). Only the packages impacted by a change are tested and built.

![CI overview](./assets/ci-overview.png)

## Triggers

| Trigger | What happens |
|---------|--------------|
| `push` on **`master`** | tests + images of the changed services published with the `dev` tag |
| `push` on **any other branch** | tests + images of the changed services published with a `dev-<branch>` tag |
| `push` of a **release tag** `@kalisio/<package>@<version>` | the image of the package is published with the version as tag, and as `latest` if it is the highest stable version |
| **manual** (`workflow_dispatch`) | run any job on demand: `run_tests`, `additional_tests`, `build_docs`, `build_package` |

On a branch push, the commit message can switch jobs on or off:

| Commit message contains | Effect |
|-------------------------|--------|
| `skip tests` | `run_tests` is skipped |
| `additional tests` | `additional_tests` is run |
| `skip services` | `build_package` is skipped |
| `doc` | `build_docs` is run |

## Jobs

| Job | Script | Result |
|-----|--------|--------|
| **run_tests** | `run_tests.sh` | Tests of the impacted packages + Sonar coverage |
| **additional_tests** | `run_tests.sh` | Tests on a node (24, 26) × mongo (7, 8) matrix |
| **build_docs** | `build_docs.sh` | Documentation |
| **build_package** | `build_package.sh` | Docker images of the impacted services, scanned with Trivy (see [Security scan](#security-scan)) |

## Image tags

| Tag | Meaning |
|-----|---------|
| `dev` | latest image from continuous development (`master`) |
| `dev-<custom>` | latest image from another branch |
| `M.m.p` | a precise released version |
| `latest` | latest stable released version |

`latest` is only moved when the released version is the **highest stable version** of the package: a patch released on an older version, or a pre-release, never moves it.

## Release

A release is triggered by pushing the release tag of a package, see the [release process](./contributing#releasing).

## Security scan

[Trivy](https://trivy.dev) looks for known vulnerabilities (CVE), secrets and misconfigurations (eg. in the Dockerfiles).

| Scan | When | Result |
|------|------|--------|
| **Repository**: `trivy` workflow, `run_trivy.sh` | manual only: *Actions* › *trivy* › *Run workflow* | **fails** if a CRITICAL or HIGH issue is found |
| **Images**: `build_package` job | every image built by the run, before it is published | report only, never fails the build |

The repository scan reads the dependencies from `pnpm-lock.yaml` (dev dependencies excluded), the image scan also covers the Debian packages of the base image.

| Where | What |
|-------|------|
| artifacts of the run: `trivy-reports`, `trivy-image-reports` | full reports, JSON and HTML (sorted by severity, CRITICAL first) |
| *Security* › *Code scanning*, tool **Trivy** | CRITICAL and HIGH issues as alerts, one category per scan: `trivy-fs`, `trivy-image-<service>` |
| Slack, services channel | result of the repository scan, with links to the run and to the reports |

::: warning Red is expected
As long as CRITICAL or HIGH issues remain, the `trivy` workflow fails, and the *Security* tab shows *Code scanning configuration error: Trivy is reporting errors*. It is not a configuration problem: the results were uploaded, the run fails on purpose.
:::

The *Security* tab ranks alerts by CVSS score, Trivy by the severity of its vulnerability database: an issue HIGH for Trivy can show up as *medium* there.

## Details

::: details Steps of a job
Every job runs the same sequence of steps:

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'lineColor': '#333333'}}}%%
flowchart LR
    A[Checkout] --> B[Init runner] --> C[Setup workspace] --> D["&lt;action&gt;"]:::action
    classDef action fill:#bbd5ee,stroke:#3399ff,stroke-width:1px,color:#003366;
```

- `init_runner.sh` installs the tools required by the job (age, sops, node, mongo, sonar-scanner…)
- `setup_workspace.sh` clones the `development` repository, then installs and links the dependencies (kli + `pnpm install`)
- the scripts rely on the helpers of [kash](https://github.com/kalisio/kash), included as a git submodule in `scripts/kash`
:::

::: details build_package
```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'lineColor': '#333333'}}}%%
flowchart LR
    P1["1 · Decide what to build"]:::phase --> P2["2 · Build images"]:::phase --> P3["3 · Publish images"]:::phase
    classDef phase fill:#fff2cc,stroke:#d6b656,color:#333333;
```

Phase **1** is the core idea of the CI: **`pnpm --filter` picks only the impacted packages**. From the git context, `build_package` resolves **which packages to build** (`FILTER`) and **which tag** the image gets (`SHORT_TAG`):

![build_package.sh decision tree](./assets/ci-build-package.png)

| Context | Packages built (`FILTER`) | Image tag |
|---------|---------------------------|-----------|
| push on **`master`** | the changed packages `--filter=./packages/<pkg>` (or `--filter=./packages/service-*` if a shared file changed) | `dev` |
| push on **another branch** | same | `dev-<branch>` |
| **manual** | the packages listed in `build_package_input` (auto-detection if empty) | `dev` / `dev-<branch>` |
| **release tag** (eg. `@kalisio/service-kapture@1.6.1`) | that one package `--filter=./packages/<pkg>` | the version (eg. `1.6.1`), plus `latest` |

- A **shared file** is `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, anything under `scripts/` or `.github/workflows/`: changing one rebuilds every service.
- On a release tag, the build fails if the tag version does not match the `version` of the package's `package.json`.
- Images are pushed as `<tag>-node<node>-<debian>` (eg. `dev-node24-bookworm`), and the default combination (node 24, bookworm) also under the short tag (eg. `dev`, `1.6.1`) and, on a release, as `latest` (checked by kash's `is_latest_release` against the git tags).
- Only the images built by the run are published.
- Several packages: one `--filter` each, eg. `--filter=./packages/service-kapture --filter=./packages/service-k2`. In a manual run, list them in `build_package_input`: `service-kapture service-k2`.

| Setting of `build_package.sh` | Meaning |
|---------|---------|
| `PACKAGE_PREFIX` | buildable packages (`service-`) |
| `DOCKER_NAMESPACE` | Docker Hub org |
| `DEV_TAG` | base dev tag (`dev`) |
| `MAIN_BRANCH` | branch that gets the plain dev tag |
| `EXTRA_FULL_REBUILD_PATHS` | extra globs forcing a full rebuild |
:::

::: details run_tests
`run_tests` works in two phases:

1. **Determine the impacted packages**: `pnpm --filter` picks the packages changed since the previous commit, and the packages depending on them (all packages if a shared file changed).
2. **Run their tests**, then send the coverage to Sonar.

![CI run-tests](./assets/ci-run-tests.png)
:::

::: details Trivy and pinned versions
Trivy releases were compromised in March 2026 ([CVE-2026-33634](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23)): a malicious binary and malicious GitHub Actions tags stole the secrets of the pipelines that ran them. Hence:

- Trivy is installed by kash (`install_trivy`), never as `latest`: the version (`TRIVY_VERSION`) **and the checksum of the archive** (`TRIVY_SHA256`) are pinned in `kash.sh`. kash refuses to run another Trivy version found in the `PATH`.
- No Trivy GitHub Action is used. The other actions (`checkout`, `upload-artifact`, `upload-sarif`) are pinned by **commit SHA**, with the version as a comment: a tag can be moved, a SHA cannot.
- The step running Trivy gets no secret: Slack is notified by a separate step (`report_trivy.sh`).

To upgrade Trivy:

1. Pick a release on [GitHub](https://github.com/aquasecurity/trivy/releases), check its release notes and the [security advisories](https://github.com/aquasecurity/trivy/security/advisories).
2. Download `trivy_<version>_Linux-64bit.tar.gz` and check that it was built by the Trivy release workflow:
   ```bash
   gh attestation verify trivy_<version>_Linux-64bit.tar.gz --repo aquasecurity/trivy
   sha256sum trivy_<version>_Linux-64bit.tar.gz
   ```
3. In kash, update `TRIVY_VERSION` and `TRIVY_SHA256` **together**, then update the `scripts/kash` submodule.

To upgrade a pinned action, replace the SHA with the commit of the new release (eg. `gh api repos/actions/checkout/commits/<tag> -q .sha`) and update the version comment.

The kash Trivy helpers (`trivy_scan_fs`, `trivy_scan_image`, `trivy_report`, `trivy_sarif_report`, `slack_trivy_report`) work on GitHub and GitLab, and the HTML template is `templates/trivy-html.tpl` in kash.
:::
