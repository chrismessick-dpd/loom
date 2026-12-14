# Projects in Loom: a customer project is a repo

*2026-12-14, Chris. Design only: nothing here is built yet.*

## The ask

A contractor working in Loom should be able to open a harness (one he drew while working locally, say), set
its **Project** in Properties to an existing customer project, and have the harness stored in that project's
repo, where everyone on the project syncs it. Loom gets top-level customer projects of its own.

## Why one repo per project

A contractor's sign-in can write only to repos he has been invited to, and he can't make repos under the
suite's owner account. So the project's repo has to exist, with him invited, before choosing the project can
store anything. That makes the project the unit of access: **one private repo per customer project**,
holding every harness, system, and formboard that names it.

This replaces Signoff PL's per-harness `review-loom-<slug>` repos for Loom (`signoff_pl/docs/sharing.md`,
*The PL project's repo doesn't hold its harnesses*). That choice was made because a harness might belong to
more than one product; a Loom harness names exactly one client project (`h.project`), so two PL products for
the same client simply share its project repo.

## Chris's decisions (2026-12-14)

1. **Repo name:** prefix `loom-project-` (`loom-project-<slug>`), apart from `review-loom-`.
2. **Existing per-harness shares** (`review-loom-*`): folded into the project repos.
3. **Contractors may create projects**, at least in Loom, through the `signoff-auth` Worker (see *Open* below).
4. **Access is whole project:** everyone on a project sees and edits all of it.
5. **People are managed in Loom**, with invitations sent from Loom, not by hand on GitHub.

## The design

**A project is a repo.** `loom-project-<slug>` holds `project.json` at its root (`{ schema, name, slug,
createdAt, createdBy }`, the display name being `name`) and the same layout as `loom_data`: `projects/`
(harnesses), `systems/`, `formboards/`, and `drawing/`. Systems and formboards, FTE-only today, come along.

**The project names the home.** A harness's repo follows from its Project field, not from a shared map
(which a contractor couldn't write). The field becomes a picker:
- an FTE sees every project; a contractor sees the `loom-project-*` repos his sign-in lists, each named
  from its `project.json`;
- free text is still allowed, and leaves the harness where it is (`loom_data` for an FTE, the browser for
  someone with no project);
- matching is by the project's name, case-insensitive; the picker writes the canonical name.

**Sync moves it.** Setting the project and syncing writes the harness into that repo; if it lived in another
repo, the old copy is deleted only after the new one is read back (the order PL's share uses). For a
contractor:
- a harness only in his browser (a `.loom.json` he opened) is written in;
- a move between two projects he can reach works the same way;
- a move to a project he can't reach, or clearing the field, is refused with a note, and the harness stays.

**People.** A project's panel in Loom lists who's on it and adds someone by GitHub username (an invitation
to the project repo). Invitations are accepted from the card Loom already shows (`signoff/assets/invites.js`).
Whole-project access means there is no per-harness list.

**PL.** PL's reader adds `loom-project-` to Loom's prefixes, so harnesses in project repos still wait in PL's
trays. PL's Share of a product then invites the person to the Loom project repo instead of moving harnesses.

**Folding in `review-loom-*`.** A one-off step (dry run first, Chris's OK, each write read back): each shared
harness moves into its project's repo, the roster's `shared` entries for it are removed, and everyone with
access to the old repo is invited to the project repo. The old repos stay until Chris deletes them.

## Open

- **How a contractor creates a project: through the Worker (Chris, 2026-12-14).** His own sign-in can't create
  a repo under the owner account, so the `signoff-auth` Worker does it: `POST /projects {access_token, name}`
  checks the caller's sign-in, creates `loom-project-<slug>`, writes `project.json`, and invites the caller
  (and EE's FTEs), with a limit on how many projects one person can make. It needs the App's repository
  Administration permission (write), which Chris accepts on the App.
  **Not yet confirmed:** GitHub's endpoint docs don't say which tokens may create repos. As understood, an App's
  installation token can create repos only in an *organization* (`POST /orgs/{org}/repos`), not in a personal
  account, which has no "authenticated user" for it to create under. If that holds, the choice is:
  (a) move the suite to a GitHub organization (planned anyway; then the App does it all), or (b) give the Worker
  a fine-grained token of Chris's limited to creating repos, kept as a Worker secret. To settle first, with a
  throwaway repo name at Chris's OK. Adding collaborators by the installation token on a personal account's
  repo is also to be confirmed.
- Who can add people to a project: anyone on it, or only FTEs and its creator.
- Who can delete or rename a project.
- Whether PL's People & access should show Loom projects as rows.

## Client data

Project names are client data: they appear only in private repo names and `project.json`, never in this
public repo's code, tests, demo, or docs. The demo uses a made-up project.
