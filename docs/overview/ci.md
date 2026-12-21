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
| **build_package** | `build_package.sh` | Docker images of the impacted services |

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
