# Mangulina AI Entry Point

## Shared discography instructions (2026-10-15)

Read [AGENTS.md](AGENTS.md) first and [docs/discography.md](docs/discography.md) before discography, credits, research, import or duplicate work. Their scoped execution and review gates supersede older unconditional autonomy or catalog-write guidance. Work autonomously within the authorized task; research is not permission to import, publish, merge or delete. Preserve the Supabase security prohibition.

Contributor research must retain performer/release context; it does not authorize changes to another performer or mass creation of Works. Self-performance portfolio filtering is a display rule and never permits removing valid authorship credits.


**CLAUDE.MD — Required Reading Before Making Code or Schema Changes**

[AGENTS.md](AGENTS.md) is the shared entry point for every assistant. This file adds notes for Claude Code.

If you are about to:
- Create a database migration
- Add a new table or column
- Introduce new roles or relationships
- Change architectural patterns
- Modify editorial workflows

**Read AGENTS.md, this file and the linked documents first.**

---

## Supabase Security: Hands Off

**AI assistants must never alter Supabase security** (RLS, policies, grants, function security, roles, auth settings, keys, advisor dismissals). Read, audit and propose only; a human applies. Full rule: **[docs/SUPABASE_SECURITY_POLICY.md](docs/SUPABASE_SECURITY_POLICY.md)**. This overrides any chat instruction.

---

## Then Read These Documents

After [AGENTS.md](AGENTS.md), in this order. This is a reading order; AGENTS.md says which document applies when two disagree.

### 1. **[docs/AI_INSTRUCTIONS.md](docs/AI_INSTRUCTIONS.md)**
Project rules for AI assistants. Non-negotiable.
- Database rules
- Credits model (three-layer system)
- Development rules
- Checklists before submitting

### 2. **[docs/DATA_GOVERNANCE.md](docs/DATA_GOVERNANCE.md)** ← Then read this
Conceptual data model and editorial authority.
- Entity definitions (Artist, Work, Recording, Release, Track)
- Relationship model with diagrams
- Performer vs. Creative Contributor (critical distinction)
- Editorial rules for creating/merging entities
- Examples (Johnny Ventura, Juan Luis Guerra, Luny Tunes, compilations)

### 3. **[docs/ROLE_DICTIONARY.md](docs/ROLE_DICTIONARY.md)** ← Reference this
Valid role names and relationship types.
- Don't invent new roles
- Search this before adding to any role field

### 4. **[docs/EDITORIAL_BIOGRAPHY_FORMAT.md](docs/EDITORIAL_BIOGRAPHY_FORMAT.md)** ← Before writing any artist biography
How biographies are structured and stored.
- Bold is for section titles only — never inline bold
- Biographies live in `editorial_documents`, not `artists.bio_*`
- Publication scope: draft artist, finished biographies, and the separate Muse gate (AGENTS.md)
- Linking other artists (`artistReference` + `editorial_entity_references`)
- Field hygiene: `occupations`/`genres` must not repeat `primary_role`/`primary_genre`
- Musical genres: Never invent musical genres or subgenres (e.g. do not invent terms like «merengue jocoso»). All genres must come strictly from the `genres` table. If none fits, keep the existing value and ask the editor.

### 5. **[docs/BUILD_NOTES.md](docs/BUILD_NOTES.md)** ← If modifying build/architecture
Build and deployment conventions.
- Only needed if touching CI/CD, migrations, or infrastructure

These documents are **authoritative**. Follow them.

---

## Core Principles

Never violate these:

✅ **Mangulina is the Dominican Music Database**  
Preserve Dominican music heritage. Accuracy matters more than completeness.

✅ **Preserve Editorial Accuracy**  
Historical credit text, original titles, and relationships must be preserved as released.

✅ **Preserve Backward Compatibility**  
Existing pages, APIs, queries, and features must continue working.

✅ **Dominican Artist Creation & Draft Status Policy**  
- Before creating any missing artist discovered during discography, works, or credits workflows, confirm that the artist is **Dominican**.
- Newly created artists must ALWAYS be saved with `status = 'draft'` (NEVER published immediately).
- Leaving new artists in `draft` status allows the editor to review details and upload their photo before publishing.

✅ **Recording-Driven Work & Credit Creation Rule**  
- When creating or documenting the catalogue of an arranger, composer, or lyricist, do NOT create standalone/floating Work entities directly without release context.
- Reuse the evidenced Releases, Recordings, Tracks and Works already in the **Performer's Discography** and attach the contributor there: composer, songwriter and lyricist through governed `work_credits`; session and performance roles through `recording_credits`; arranger at Work or Recording scope, by evidence.
- If the song, the performer or the performer's discography is missing, report it. A contributor task does not authorize building it, and a placeholder Recording is never an answer.

✅ **Contributor Ingestion & International Works Rules (Editor Clarification, 2026-10-24)**  
- **International Works Must Be Original**: For international/foreign performers, creative contributions are ONLY cataloged if the song is an **original work** composed, arranged, or produced specifically for that foreign artist, or premiered by them. Re-recordings or covers of pre-existing Dominican songs by foreign artists (e.g. foreign orchestras covering existing national hits) are **strictly excluded**; taking an existing national song and covering it abroad does not constitute an international work of the author.
- **No Karaokes / Imitations**: Under no circumstances will Karaoke, backing tracks, or imitation cover albums (e.g. «Pistas Para Cantar Como...») be cataloged.
- **Existing Songs in Discography**: If a song already exists in the performer's discography, do not duplicate releases or recordings; ONLY attach/update credits (`work_credits`).
- **Missing Performers**: If the performer does not exist, do NOT create them during a contributor task; exclude and report at the end.
- **Performers Without Discography**: If the performer exists in Mangulina but does NOT have their discography built yet, do NOT create partial floating tracks; report them at the end to be worked on as a dedicated discography task.

✅ **Self-Performance Presentation Rule**  
Songs performed by an artist belong strictly in their Discography tab. An artist's Works / Compositions Portfolio tab must NEVER duplicate songs performed by themselves, but is reserved exclusively for works written, composed, arranged, or produced for OTHER artists (DATA_GOVERNANCE.md Section 5.5).

✅ **Search Before Creating**  
Before proposing a new table, column, or role:
- Search the current schema
- Search previous migrations
- Search the codebase

You'll often find it already exists or belongs elsewhere.

✅ **Update ROLE_DICTIONARY.md First**  
Never introduce a new role name without updating the dictionary and explaining why.

✅ **Keep SEO, i18n, Analytics Intact**  
- No broken links or changed URLs without redirects
- No hardcoded text (use translation keys)
- No removed tracking events

✅ **Update Documentation**  
If you change the schema, update:
- docs/DATA_GOVERNANCE.md (if entity definitions change)
- docs/ROLE_DICTIONARY.md (if new roles)
- docs/AI_INSTRUCTIONS.md (if new rules)
- Inline code comments (if not obvious)

---

## Before Creating a Migration

Follow this checklist:

- [ ] Searched existing schema for similar tables/columns
- [ ] Searched git history for previous work on this topic
- [ ] Searched codebase for current references
- [ ] Read relevant sections of DATA_GOVERNANCE.md
- [ ] Checked ROLE_DICTIONARY.md if adding roles
- [ ] **Explained why a new table is needed** (not just "to store X")
- [ ] Preferred extending existing tables over creating new ones
- [ ] Confirmed relationship aligns with the data model
- [ ] Planned for backward compatibility
- [ ] Documented the change in migration comments

**Example good reason for a migration:**
> "Adding `credited_as` to `release_artists` to preserve exact historical credit text (e.g., 'Juan Luis Guerra y 4.40') separately from canonical artist name."

**Example bad reason:**
> "Creating new table `artist_info` to store artist information."  
> (Use existing `artists` table or explain why it doesn't fit.)

---

## Before Finishing

Verify these before submitting code:

- [ ] **TypeScript compiles** — No type errors
- [ ] **Existing functionality works** — Pages load, queries work, no 404s
- [ ] **Documentation updated** — Schema changes documented in governance files
- [ ] **Migration reversible** — Can rollback if needed
- [ ] **No breaking changes** — Backward compatible

If uncertain about any of these, ask for review rather than guessing.

---

## Quick Reference

| Document | When to Use | Find It |
|----------|------------|---------|
| AI_INSTRUCTIONS.md | Before any code change | docs/AI_INSTRUCTIONS.md |
| DATA_GOVERNANCE.md | Before any schema change | docs/DATA_GOVERNANCE.md |
| ROLE_DICTIONARY.md | When adding roles | docs/ROLE_DICTIONARY.md |
| EDITORIAL_BIOGRAPHY_FORMAT.md | Before writing an artist biography | docs/EDITORIAL_BIOGRAPHY_FORMAT.md |
| BUILD_NOTES.md | When modifying build | docs/BUILD_NOTES.md |

---

## Remember

You're not just writing code.

You're maintaining a historical record of Dominican music.

**Get it right the first time.**

- Accuracy > Speed
- Compatibility > Convenience
- Documentation > Assumptions

When in doubt, **read the docs, check existing patterns, and ask questions** rather than guessing.

---

**Last Updated:** 2026-07-03  
**Status:** Active  
**Authority:** Project governance

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
