# Architecture-driven work

Shepherd can show a project as a map: its areas, the blocks in them, which files are whose, and which blocks an agent's work touched. You ask for a change by pressing a block, and see afterwards what it reached.

The map is `ARCHITECTURE.md` in the repository: plain Markdown that people read, git merges and Shepherd checks.

## The one rule: the code is the truth

A map that has to be kept by hand falls behind, and one that is trusted while it is behind does harm: an agent that reads it believes something that is no longer so. So the map holds only what code can't say, and everything else is read from the code each time the page shows it.

| Read from the code and git, never written down | Written in the map |
| --- | --- |
| Which blocks use which, and the file that makes the tie | What a part is called and what it is for |
| Which files a block has now | Which folders are whose |
| Which blocks a turn, the uncommitted work or a branch touched | Why something odd is so (Decisions) |
| That a block has no files any more, or a file no block | A tie no import shows (a process, a protocol) |

It follows that:

- **An agent never needs the map to work.** Shepherd adds nothing to `CLAUDE.md` or `AGENTS.md` about it. **Change…** on a block puts the block's paths in the message, so the agent goes to the code.
- **The map says so itself.** Maps that Shepherd has written carry a line under the title for whoever opens them: the code is right where the two differ, and ordinary work needs no edit there.
- **Agents don't report what they changed.** Shepherd works it out from git, so it can't be forgotten. An agent's **last turn** is everything that changed in the folder while the turn ran: with a second agent or your own editor in the same folder, their changes are in it too. Give agents worktrees to keep them apart.
- **What can't be told is said.** When imports of a block couldn't be followed, or its language isn't one Shepherd reads, the block says that ties may be missing.

## How big things are

Blocks that are too small change with every edit; blocks that are too large say nothing. The map keeps to a fixed grain, whatever the size of a change:

- **Two levels, always:** areas (2 to 9), and the blocks in them (up to 9 each, about 40 in all). Nothing below a block. No classes, functions or numbers: they are in the code.
- **A block is a part you could hand to one person.** It has one purpose, others use it through a small surface, and you would name it when explaining the system.
- **Changes come in any size; blocks don't.** A one-line fix marks one block, a refactor marks six. The marks carry the size of the change, so the map doesn't have to.

## How it stays right

1. **Ordinary work asks nothing.** Edits, new dependencies, files moved inside a block, and a new file beside files that are all one block's: the page shows them at once, and the map's text stays as it is.
2. **A new part asks once.** When an agent's own steps make files in a folder no single block has, or leave a block with none, Shepherd tells that agent in one short message. It names the files and the lines of the nearest blocks, so nothing else has to be read. The same gap is never raised twice, and a turn you stopped isn't started again for it. You can turn this off in the page's **⋯** menu (**Remind Agents to Update It**, for all projects). Workers of Shepherd or of a swarm aren't asked, and nor is an agent in plan mode: **Update Map** on the page does it instead.
3. **Old words are pointed out.** When most of a block's code was written after its description was, the page says so under **Worth a thought**.
4. **Splitting and merging are your call.** They change how everyone sees the system, so they never happen as a side effect. **Tidy the Map** compares map and code and proposes; nothing changes until you answer.

## Using it

- **Architecture** is in the sidebar, between Shepherd and the workspaces. It belongs to a project, so it needs no agent. The project's name at the top of the page switches to another: those with agents, on any machine, and the recent ones on this Mac. A folder reached through a link and by its own path is one project, here and in the sidebar. The sidebar's filter and your chat stay as they are, and the page opens next time on the project you last looked at.
- **Create Architecture** asks an agent you pick, or a new one, to read the code and write the map. A project that already has an `ARCHITECTURE.md` of its own form is offered **Convert to a Map** instead. One in `docs/` stays as it is, unless you press **Convert That File**.
- It is drawn as a diagram. Areas that use others stand above them, and arrows run from what uses to what is used. In a large project the arrows join areas; point at a block to see its own ties.
- The menu at the top chooses whose changes are marked: what is uncommitted in the folder, an agent's last turn, or a worktree's branch. While an agent works, the marks follow it.
- A press on a block shows what changed in it, what it uses and what uses it.
- **Plan a New Block** starts one with no code yet. It is drawn dashed until **Build It…** is done.
- **Change…** on a block starts a message about it, to an agent you pick or a new one.
- It works the same for a workspace on [another machine](remote.md): the map is read and checked there.

In a terminal, `ade arch` prints the map's form, `ade arch check` says what doesn't hold (exit code 1 when something must be fixed, so CI can run it), `ade arch list` lists the blocks, and `ade arch of <file>` says which block a file is in.

## What it can't see

- Who uses whom is read for JavaScript, TypeScript, Vue, Svelte, Python and Go, with the aliases in `tsconfig.json` and `package.json` and each `go.mod`. In other languages, write the ties that matter as `Uses`.
- A Go package whose files are split between blocks is a tie to none of them: the import doesn't say which file it means.
- In a project of more than 20,000 files, only the first 20,000 are looked at. The page says so, and then says nothing of files that are missing or new.
- A block's description is prose. Shepherd can say it is old, not that it is wrong.
