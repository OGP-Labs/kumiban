# Legal text (draft)

`privacy.md` and `terms.md` are the **draft** text for /privacy and /terms (SPEC §11f item 14). They were drafted
from what Kumiban does; OGP Labs reviews them, and a lawyer checks them before the placeholders come off.
Not legal advice.

- Headings and their order match `src/web/legal.ts` and SPEC §11d item 4. Port each section into its `body` blocks.
- `[Brackets]` are facts only OGP Labs can fill in (address, jurisdiction, providers, regions, backup
  period, contact). They stay `[bracketed]` in `legal.ts`, so `LEGAL_FINAL=1` keeps failing until they're filled.
- The retention and subprocessor tables come from `legal.ts` (`retentionRows`, `SUBPROCESSORS`); don't copy them here.
