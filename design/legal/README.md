# Legal text

`privacy.md` and `terms.md` are the text for /privacy and /terms, written from what Kumiban does.
Since 1.17.4 no `[bracketed]` gaps are left. There is no liability cap, governing law or registered
address until a lawyer reviews the terms (`DECISIONS.md`). Not legal advice.

- Headings and their order match `src/web/ui/lib/legal.ts` and the SPEC. Port each section into its `body` blocks.
- No `[brackets]`: a test fails if one comes back, and the page shows a "Draft for review" note while one is there.
- The contact email is the server's `CONTACT_EMAIL`, shown at runtime; never write an address here.
- The retention and subprocessor tables come from `legal.ts` (`retentionRows`, `SUBPROCESSORS`); don't copy them here.
