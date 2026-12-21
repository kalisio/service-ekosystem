---
outline: [2, 3]
---

# Contributing

## Development

### Installation

> [!IMPORTANT]
> Before getting started, make sure you have the following prerequisites installed:
> - [Node.js](https://nodejs.org/) >= 20
> - [pnpm](https://pnpm.io/) >= 10

```bash
# Clone the repository
git clone https://github.com/kalisio/service-ekosystem.git
cd service-ekosystem

# Install dependencies
pnpm install
```

### Linting

```bash
# Lint all packages
pnpm lint

# Lint a specific package
pnpm lint:<package>
```

> [!NOTE]
> **service-ekosystem** follows the [standardJS](https://standardjs.com/) style guide for linting and code consistency.
> By default, **standard** is called with the `--fix` option to automatically fix style issues before committing.

### Auditing

Two tools are available for inspecting the codebase:

```bash
pnpm inspect
```

`inspect` detects unused files, exports, and dependencies via [knip](https://knip.dev)

```bash
pnpm audit
```

`audit` checks for known vulnerabilities in the dependency tree. See the [command reference](https://pnpm.io/cli/audit) for more details.

### Testing

```bash
# Test all packages
pnpm test

# Test a specific package
pnpm test:<package>

# Run a single test file
pnpm test:<package> <file>.test.js
```

> [!NOTE]
> By default, **vitest** is called with the `--coverage` option to automatically compute the coverage.
> Coverage reports are generated using [v8](https://v8.dev/blog/javascript-code-coverage) provider.

### Building

```bash
# Build all packages
pnpm build

# Build a specific package
pnpm build:<package>
```

### Committing

**service-ekosystem** follows the [Conventional commits specifications](https://www.conventionalcommits.org/en/v1.0.0-beta.3/)
which provides a set of rules to make commit messages more readable when looking through the project history.

The commit message should be structured as follows:

```
<type>[optional scope]: <subject>[optional `breaking`]
```

Where `type` must be one of the following:
* `build`: changes that affect the build system (external dependencies)
* `ci`: changes to our CI configuration files and scripts
* `chore`: changes that affect the project structure
* `docs`: changes that affect the documentation only
* `feat`: a new feature
* `fix`: a bug fix
* `perf`: a code change that improves performance
* `refactor`: a code change that neither fixes a bug nor adds a feature
* `revert`: revert changes
* `style`: changes that do not affect the meaning of the code (lint issues)
* `test`: adding missing tests or correcting existing tests
* `wip`: temporary commits for work in progress

### Versioning

**service-ekosystem** follows the [Semantic Versioning](https://semver.org/) specification. Given a version number
`MAJOR.MINOR.PATCH`, increment the:
* `MAJOR` version when you make incompatible API changes
* `MINOR` version when you add functionality in a backward compatible manner
* `PATCH` version when you make backward compatible bug fixes

Each package has its own version and is released on its own. Versions and changelogs are managed with
[Changesets](https://github.com/changesets/changesets).

### Releasing

![Release flow](./assets/ci-release.png)

**1. Bump the version**

```bash
pnpm bump
```

`bump` chains two [Changesets](https://github.com/changesets/changesets) commands:
- `changeset` (`prebump`): select the package(s) to release, the type of bump (`patch`, `minor` or `major`) and write the summary of the release
- `changeset version` (`bump`): update the `version` of the `package.json` and the `CHANGELOG.md` of the package, then remove the processed changeset files

> [!IMPORTANT]
> By convention, the summary of the changeset is the **link to the GitHub milestone** of the release, eg.
> `https://github.com/kalisio/service-ekosystem/milestone/<number>`. The milestone lists the issues and pull requests
> it contains, so the `CHANGELOG.md` points to the full content of each release.

**2. Commit the release**

```bash
git add . && git commit -m "chore: bump Kapture service to v1.6.1"
git push
```

**3. Tag the release**

```bash
pnpm release:<package>
```

`release:<package>` creates the git tag `@kalisio/<package>@<version>`, matching the `version` of its `package.json`, then pushes it.

**4. Publication by the CI**

The tag triggers the CI, which builds the image of the package and publishes it with the version as tag (eg. `kalisio/kapture:1.6.1`), and as `latest` if it is the highest stable version of the package. See the [CI](./ci) page for more details.

### Extending

Want to add a new package or create a new example? The [meta-ekosystem](https://github.com/kalisio/meta-ekosystem) project
offers convenient commands like [k-init-package](https://github.com/kalisio/meta-ekosystem?tab=readme-ov-file#k-init-package)
and [k-init-example](https://github.com/kalisio/meta-ekosystem?tab=readme-ov-file#k-init-example) to quickly
scaffold your project.

## Submission

### Report a bug

Before creating an issue please make sure you have checked out the docs, you might want to also try searching Github.
It's pretty likely someone has already asked a similar question.

Issues can be reported in the [issue tracker](https://github.com/kalisio/service-ekosystem/issues).

### Pull Requests

We love pull requests and we're continually working to make it as easy as possible for people to contribute.

We prefer small pull requests with minimal code changes. The smaller they are the easier they are to review and merge.
A core team member will pick up your PR and review it as soon as they can. They may ask for changes or reject your
pull request. This is not a reflection of you as an engineer or a person. Please accept feedback graciously as we
will also try to be sensitive when providing it.

Although we generally accept many PRs they can be rejected for many reasons. We will be as transparent as possible
but it may simply be that you do not have the same context or information regarding the roadmap that the core team
members have. We value the time you take to put together any contributions so we pledge to always be respectful of
that time and will try to be as open as possible so that you don't waste it.

## Code of Conduct

As contributors and maintainers of this project, we pledge to respect all people who contribute through reporting issues,
posting feature requests, updating documentation, submitting pull requests or patches, and other activities.

We are committed to making participation in this project a harassment-free experience for everyone, regardless of level of
experience, gender, gender identity and expression, sexual orientation, disability, personal appearance, body size, race,
ethnicity, age, or religion.

Examples of unacceptable behavior by participants include the use of sexual language or imagery, derogatory comments or
personal attacks, trolling, public or private harassment, insults, or other unprofessional conduct.

Project maintainers have the right and responsibility to remove, edit, or reject comments, commits, code, wiki edits,
issues, and other contributions that are not aligned to this Code of Conduct. Project maintainers who do not follow the
Code of Conduct may be removed from the project team.

Instances of abusive, harassing, or otherwise unacceptable behavior may be reported by opening an issue or contacting one
or more of the project maintainers.

This Code of Conduct is adapted from the [Contributor Covenant](http://contributor-covenant.org), version 1.0.0,
available at [http://contributor-covenant.org/version/1/0/0/](http://contributor-covenant.org/version/1/0/0/)