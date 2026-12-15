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
  Administration and Repository creation permissions (write), which it already has.
  **Confirmed (2026-12-14, at Chris's OK):** the production App's installation token on the personal account
  created a private repo with `POST /user/repos` (201, made under the owner account) and deleted it (204); a
  read with Chris's token then found it gone (404). So no organization or extra token is needed. Adding a
  collaborator by the installation token wasn't tried (it would send a real invitation).
- **Built and deployed (2026-12-14):** the Worker's `POST /projects` (`signoff-auth` README). Who may create:
  anyone live on Signoff EE's or Loom's roster, any role (clients too, as the suite treats them like
  contractors), or the owner; a stranger who signs in can't. At most 10 projects per non-FTE. The caller and the
  FTEs are invited; a project whose caller can't be invited is deleted again.
- **Decided (Chris, 2026-12-15):** any FTE and the project's creator add and remove people; see *Project people*.
- Who can delete or rename a project.
- Whether PL's People & access should show Loom projects as rows.

## Built in Loom (2026-12-14): harnesses
- **Finding projects.** Each sync lists the repos the sign-in can open once (`listRepos`). It reads each
  `loom-project-*` repo's `project.json` once and keeps it (`readProjects`; `loom.v1.projects` and
  `projectMeta`).
- **Where a harness is now** comes from the repos, not this browser's memory. Each project repo's `projects/` is
  listed at every sync; in two of them, the newer copy counts. So a browser that missed a move follows it,
  and never writes its copy back to where it was.
- **Where a harness belongs** (`store.js` `targetOf`):
  - Project names a project this sign-in can open, matched by name without case or by slug (`projectNamed`).
  - It moves there only on purpose: when it isn't synced anywhere yet, or when its Project was set
    (`projectAt`, stamped by the field and by New project) after the project existed, with five minutes'
    slack for clocks. It may come from `loom_data` or another project.
  - A Project that named the client before someone made a project of that name moves nothing. So a project
    named after another client's can't pull that client's harnesses into a repo an outsider can read.
  - In a shared `review-loom-*` repo: it stays there. Folding those in is the data step below.
  - Project names no project, or is cleared: it stays where it is.
  - For a contractor, a harness with nowhere to go stays in the browser, and the sync says so.
- **The move:**
  1. `loom_data` still gets the edited copy, so it is the safe one.
  2. The project repos sync last, so the project's copy wins.
  3. The new file is read back from the project.
  4. Only then is the old file deleted, in its own commit. `loom_data`'s copies go in one commit for every
     move out of it.
- **When a move doesn't finish:**
  - If the project can't be written, nothing is deleted and the next sync tries again.
  - The moved copy records `movedFrom: { repo, stamp }`. A `loom_data` copy left behind is read, never written,
    then removed. If its stamp is the moved version's or the project's, it is simply removed. Any other stamp
    means a browser that missed the move wrote it, so it is first kept as a "(conflict copy)", which goes into
    the project at the next sync.
  - An old copy left in another project is never read, so it can't win. It stays there.
- **A contractor with nothing shared and no project** syncs nothing. That is no longer an error, so New project
  stays in reach.
- **The page:**
  - Project suggests the customer projects too.
  - Under Project, a line says where the harness is kept or where it goes next.
  - **New project…** asks for a name and calls the Worker (`createProject`). It then accepts the caller's
    invitation by id, found through the Worker's `/invitations`, files the harness in the new project, and
    syncs.
  - The Worker refuses a name already taken (409) and someone on no roster (403), each with its reason. A name
    that is already a project just files the harness there.
  - Only the hosted page creates projects. localhost has the dev Worker, which has no `/projects`.
- **Tests** (`tests/test.html`, 135):
  - the move and its read-back;
  - a failed project write keeping the `loom_data` copy;
  - left-behind copies, removed or kept as a conflict copy;
  - a name matching alone moving nothing;
  - a second browser that missed the move;
  - a contractor's harness going into a project and then to another;
  - a shared harness staying;
  - New project against a fake Worker.
- **No PL needed.** A project is Loom's alone: many will hold harnesses with no PL or Signoff project
  (Chris, 2026-12-14). When a harness is also a PL Part, PL follows it: its reader lists `loom-project-*`
  repos too (`signoff_pl` `22393c4`), and its Share and People & access leave such a harness alone.
- **Not yet:**
  - systems and formboards in projects (still `loom_data`, FTE only);
  - folding in the `review-loom-*` shares (a data step: a dry run, then Chris's OK);
  - a first live move (done 2026-12-15, from the hosted Loom).

## Project people (2026-12-15)

Chris: control a project's access from the people panel; his choices: a Loom tab in the suite's People & access
sheet, and any FTE and the project's creator may change who is on it.

- **Why the Worker.** On a personal account's repo only the owner can add or remove collaborators, so a person's
  own sign-in can't. The Worker's `POST /project-people` (`signoff-auth` README) does it as the app:
  `{ access_token, project: <slug>, action: 'list' | 'add' | 'remove', login }`.
  - list: anyone on the project (or an FTE) sees its people and pending invitations, each marked owner, FTE, and
    creator, with `canManage` and `staff`.
  - add: an FTE or the creator invites a GitHub user (write, the only access a personal account's repo has).
  - remove: an FTE or the creator takes someone off and cancels a pending invitation. Never the owner; a creator
    who isn't an FTE can't take an FTE off; a creator taken off can't invite themselves back (they manage only
    while still on it and on a roster).
- **The tab** is `assets/projpeople.js` (`LoomPeople.mount`): every customer project with its people, Add person,
  Remove (Leave on your own row), and Cancel invitation, after a confirm. Loom draws it in its own sheet
  (`SignoffPeople.register('loom')`); the hub, Signoff EE, ME, FW, and PL frame `people.html` (the tab's `src` in
  `signoff/assets/people.js`). Staff see it among the suite's tabs from People & access; someone else signed in
  gets **Project people** in Loom's sidebar, which opens the sheet with only this tab (`open('loom', { only: true })`).
  Loom offers it only once the hub's `people.js` has the tab.
- **Which projects.** In Loom, the ones its last sync found; in a framed tab, the `loom-project-*` repos the sign-in
  can open (`/user/repos`), so an FTE sees a project only after accepting its invitation.
- **Until the Worker is deployed** the tab says the sign-in service needs updating.

## Client data

Project names are client data: they appear only in private repo names and `project.json`, never in this
public repo's code, tests, demo, or docs. The demo uses a made-up project.
