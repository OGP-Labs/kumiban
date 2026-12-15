## What and why

<!-- What changed and why. Link the issue: Closes #123 -->

## End-to-end tests run locally

<!-- CI runs `check` only. List the e2e specs this change touches and their results, run with
E2E_DATABASE_URL=memory npx playwright test --workers=1 <specs> (docs/testing.md). "None: docs only" is fine. -->

## Checklist

- [ ] Follows SPEC.md (or this PR updates the spec too)
- [ ] CHANGELOG.md entry added under today's date
- [ ] Tests added or updated; lint, typecheck and tests pass
- [ ] Permissions checked on the server (`canSee` / `agentSees`) for any new read or write
- [ ] UI: design tokens only, keyboard and screen-reader friendly, checked in light and dark and on a phone
- [ ] Screenshots or a short recording for UI changes
- [ ] Commits signed off (`git commit -s`)
