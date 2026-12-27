# Governance

Olvos is maintained by its creator, [@dimitrisnr](https://github.com/dimitrisnr), who has the final say on
direction, releases and what gets merged. As the project grows, active contributors may be invited to become
maintainers, and this document will describe how.

## How decisions are made

- **Day-to-day changes** are decided in pull request review against the [code](docs/code-guidelines.md) and
  [design](docs/design-guidelines.md) guidelines.
- **Larger changes** (a new page, a new dependency, a data-model change, anything that touches privacy or security)
  start as an issue, so the approach is agreed before work begins.
- **Direction** is summarised in the [roadmap](ROADMAP.md). Anyone can propose changes to it in an issue or discussion.

## Releases

Olvos follows [Semantic Versioning](https://semver.org/). While it is 0.x, minor versions may include breaking changes,
which the [changelog](CHANGELOG.md) always calls out.

A maintainer prepares a release with `npm run release -- minor` (or `patch`, `major`), which sets the version and closes
the changelog's Unreleased section, and pushes it to `main`. Once every check has passed, CI makes the `vX.Y.Z` tag, the
GitHub release and the container image `ghcr.io/olvos-app/olvos:X.Y.Z`. Every other push to `main` that passes becomes
the `edge` image.

## Contributions and rights

Contributions are accepted under the [Contributor License Agreement](CLA.md) and the project is licensed under the
[GNU AGPL-3.0](LICENSE). The Olvos name and logo are covered by the [trademark policy](TRADEMARKS.md).

## Conduct

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md), and maintainers enforce it.
