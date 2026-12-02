# Icongen — handover notes

Icongen is the third mode of ACKO-Gen (after Imagen and Vehiclegen). It makes
ACKO **Style 03** 3D icons with GPT Image, guided by a rulebook and a library of
approved assets.

- **v1** is tagged `icongen-v1.0` (branch `icongen`).
- **v2** (UI revamp) is built on branch `icongen-v2`.
- Two folders, one repo (git worktree): `Documents/Icon gen test` is v1 on port
  **5700**; `Documents/Icongen v2` is v2 on port **5800**. Each has its own
  git-ignored `.env`; both share the same database, storage and library.

## Ownership — read first

Only **Icongen** is ours. Do not change Imagen, Vehiclegen or shared behaviour.
`generate.html` holds all three modes, so Icongen changes must be gated
(`isIconMode()`, `kind === 'icon'`) and shared server code may only gain
additive, Icongen-only paths. For v2, prefer building Icongen as its own page.

## Where things are

| What | Where |
|---|---|
| UI (all modes, single file) | `generate.html` |
| Server (Python, port 5700) | `api/main.py` |
| Style 03 rules as data | `style03_icon_settings.json` (invariants, derived clauses, controls, `canonical_meta` locks, `badge_suggestions`) |
| Library index | `style03_asset_manifest.json` (groups: core, semantic, reference, logo) |
| Approved icons | `history` table rows with `approved = true` (title = library name) |
| Saved collections | `api/collection_store.py`, keyed by email |
| Images | Supabase Storage bucket `Icongen` (`style03/…` library, `generated/…` gallery, `thumbs/…` 400px WebP) |
| Database | local Postgres on 5433 (`~/.acko_gen_pgdata`) |

Do **not** use `02_COMPLETE_RULEBOOK_UPDATED.md` or `05_SEMANTIC_ASSET_GUIDE.md`
— they are older, weaker versions of the rules.

## Running it

```bash
set -a && . ./.env && set +a && nohup /usr/bin/python3 -u api/main.py > /tmp/acko_server.log 2>&1 &
```

Use `/usr/bin/python3` (it has Pillow and boto3). `.env` holds live keys and is
git-ignored — never commit it.

## How generation works (short)

- Every Icongen request goes to OpenAI directly (`ICON_MODEL_ID`). The Magnific
  route was removed because it returned a glowing semi-transparent fringe.
- The prompt is built from the rulebook (`buildIconPrompt`, `buildIterationPrompt`).
  Re-prompts change only what was asked; everything else must stay the same.
- Attached library images each carry a numbered note (`IMAGE n: …`) so the model
  knows which image is the subject and which is the badge.
- With nothing selected, Generate attaches library matches by itself
  (`style03AutoPicks`): one subject per object word, approved icons only when the
  prompt asks for most of them, badges only when the symbol is named. A
  "Don't use library" switch sits under the Generate button.

## Adding or replacing a library asset

1. Check transparency (real alpha, transparent corners — reject baked checkerboards).
2. Pad to square if needed.
3. Upload with `blob_store.put_icongen_object(key, data, mime)` so it gets a
   thumbnail and long-lived caching.
4. **Replacements always use a new key** (`@1k-v2.png`, `-v3`) — browsers cache
   images for a year, so an overwrite would show the old image. Delete the old object.
5. Add/update the manifest entry and, for canonical subjects, its `canonical_meta`
   lock (describe what must stay identical).
6. Check matching in the running app, then commit.

## Open items

- **Supabase is blocked** (free-plan cached egress 14.3 GB / 5 GB). Resets
  **12 Dec 2026**, or upgrade to Pro. Until then library images and references fail;
  generation falls back to rules only.
- **After Supabase is back:** run `scripts/icongen_thumbs_backfill.py` once
  (`--dry-run` first) to thumbnail and cache the ~411 existing images.
- **Storage cleanup (agreed, not built):** make gallery delete also remove the
  file + thumbnail, add Delete next to Approve, and auto-delete unapproved
  generations after 30 days (never approved or collection-saved items). Delete the
  3 orphaned files (incl. old Shield tick/close images).
- **Figma library idea:** keep Supabase as storage; publish approved visuals as
  components in a Figma team library so replacements update every screen. Needs a
  small "Sync from Icongen" plugin.
- **Matching gaps:** "a person" matches nothing; Flight 1 lacks plane/aeroplane
  synonyms; six hospitals tie on "hospital".
- **Security:** rotate the OpenAI key in `.env` (it was exposed earlier).
