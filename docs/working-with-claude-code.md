# Working with Claude Code

This repo is set up so Claude Code (or another coding agent) can build Kumiban from the spec.

1. Clone the repo and start Claude Code in it:
   ```
   claude
   ```
2. First prompt:
   > Read CLAUDE.md, CHANGELOG.md and SPEC.md, open prototype/index.html and design/landing-page/index.html. Propose the project setup for the stack in SPEC §12, list anything in the spec you think is unclear, then start milestone 1 (SPEC §13).
3. It works milestone by milestone and runs the tests in SPEC §14 before moving on.

When the spec or prototype changes, tell it: *"Read CHANGELOG.md and implement every entry since your last session."*

Review everything an agent writes before you open a pull request (see CONTRIBUTING.md).
