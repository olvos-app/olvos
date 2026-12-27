<!-- Title: Conventional Commits, e.g. "feat(connectors): add Revolut" or "fix(cash-flow): …" (checked by CI). -->

## What and why

<!-- What does this change, and why? Link the issue (required for new features, pages or dependencies). -->

## How it was tested

- [ ] `npm run check` passes
- [ ] New or changed behaviour has a test
- [ ] UI: `npm run build && npm run test:browser` passes
- [ ] New source: `npm run test:connectors` passes with a synthetic fixture; status is `beta` unless verified

## Screenshots (UI changes)

<!-- Light and dark, desktop and 390 px wide. Synthetic data only. -->

## Checklist

- [ ] I have signed the [CLA](../CLA.md) (CLA Assistant asks on your first pull request)
- [ ] Follows the existing patterns ([code](../docs/code-guidelines.md), [design](../docs/design-guidelines.md))
- [ ] Uses design tokens and existing components; works in compact density and with amounts hidden
- [ ] No real financial data, statements, keys or tokens anywhere (code, tests, screenshots)
- [ ] Money stays as decimal strings; nothing is double counted; unknowns are shown as unknown
- [ ] Nothing country- or provider-specific outside a connector
- [ ] Any new third-party call can be turned off and is documented in `docs/outside-services.md`
- [ ] No new dependency, or it is justified below
- [ ] `CHANGELOG.md` and docs updated if users would notice
