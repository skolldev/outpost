# Coding standards

Judgement calls for review. Mechanical rules live in the linters
(`ui/eslint.config.js`, `./gradlew check`), and the per-area idioms in
`server/CLAUDE.md`, `ui/CLAUDE.md` and `docs/adr/`.

## Tests

- **An absence assertion needs a presence twin.** A test asserting something
  is not there (`queryBy… not.toBeInTheDocument()`, an empty list, a missing
  param) passes for a wrong locator too. Pair it with a test where the same
  locator finds the thing, in the same `describe`.
