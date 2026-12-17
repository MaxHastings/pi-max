# Pi-Max

**Direct the architecture. Automate the straightaways.**

Pi-Max is a Codex-style desktop app for the [Pi coding agent](https://github.com/earendil-works/pi), built for engineers who want an AI to ship complete, verified changes—without silently making one-way-door decisions behind their back.

**[Download for Apple Silicon Mac (.dmg)](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.26/Pi-Max-1.0.2-preview.26-arm64.dmg)** · [Release notes & SHA-256](https://github.com/MaxHastings/pi-max/releases/tag/pi-max-v1.0.2-preview.26) · [Run from source](#run-from-source)

---

## Why Pi-Max

Most coding agents happily guess your storage format, UI architecture, or wire protocol whenever a request is ambiguous—and you don’t find out until 3,000 lines later.

Pi-Max separates **directing** from **typing** with one unified loop grounded in the live codebase:

1. **Standing Project Direction** — Set your goal, constraints, and engineering philosophy once (shared across worktrees). Every cycle audits the live repo against that direction—whether you’re building from scratch, maintaining a mature codebase, or pivoting mid-project. Zero ADR folders or stale roadmap docs; the live code and tests are the source of truth.
2. **Evidence-Backed Decision Cards** — Before writing code, Pi checks whether the next step would silently lock in an unsettled one-way-door choice. When the path is clear, it fast-tracks straight to a verifiable task. When a real fork is open, it pauses and hands you a low-cognitive-load **Decision Card**:
   - **One decision in focus** (`1 of N` stepper) with repo proof tucked behind **`Why this came up ▸`**
   - Short, scannable options carrying **failure mode + reversibility** and a 1-line **`Rule:`** mapping your priority to the right choice
   - **1-click `Dig deeper`** for 6–12 month trade-off analysis, **`Let Pi decide`** to delegate, **`+ Custom answer`**, or free brainstorming in chat
   - Optional **Add choices to Project Direction** so settled bets carry forward into future fresh-context cycles
3. **Bounded `Auto` (“Autopilot until Fork”)** — Click **Auto** to cruise through up to **5 verified cycles** automatically. Auto fast-tracks clear **Build** steps, checks that each task completed cleanly with passing shell verification, runs a periodic **Maintain** pass every 3 builds, and **always self-disarms** (with a desktop notification) the instant it hits a Decision Card, a failed check, or its step budget.
4. **Auto-Commit Verified Tasks & Continuous Review** — Completed, verified tasks automatically create clean local Git commits (toggleable in **Settings → Prompts**; never pushes or amends). Open **Review** (`⌘R`) to scroll straight through every changed file in one full-width column with sticky headers, inline staging, and reviewed marks.

---

## The Core Loop

| Action          | What it does                                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Build**       | Read-only audit against your Project Direction. Surfaces a **Decision Card** if a major fork is open; otherwise proposes one complete, verifiable task. |
| **Maintain**    | Read-only audit of existing code for real bugs, broken checks, dead post-pivot code, or bottlenecks. Stops cleanly when the repo is healthy.            |
| **Auto**        | Runs up to 5 verified **Build** cycles (with a **Maintain** pass every 3 builds) and disarms automatically on any Decision Card, failure, or **Pause**. |
| **Create task** | Write or refine a specific task yourself, with optional file-scoped access (`Files Pi may read and edit`).                                              |

- **Fresh context by default:** Build, Maintain, and Start task start with clean model context while keeping your full thread visible in the timeline (toggleable in **Settings → Prompts**).
- **Cross-repo references:** Mention another local repo path in your Project Direction and read-only discovery can inspect it safely without ever modifying it.
- **Trusted Hands:** Approved tasks run in your real developer environment (`cargo`, `rustup`, `node`, local toolchains) with workspace-scoped direct file edits and bulk-cleanup protection.

---

## Download & Quickstart

**[Download the Apple Silicon Mac preview (.dmg)](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.26/Pi-Max-1.0.2-preview.26-arm64.dmg)** · [Release notes and SHA-256](https://github.com/MaxHastings/pi-max/releases/tag/pi-max-v1.0.2-preview.26)

> Previews are ad-hoc signed without Apple notarization. Verify the download against `SHA256SUMS.txt` or [run from source](#run-from-source).

1. Open the `.dmg` and drag **Pi-Max** into Applications.
2. Launch Pi-Max and open a local project folder.
3. In **Settings → Providers**, sign in, paste an API key, or point at a custom OpenAI-compatible local endpoint (e.g. llama.cpp / vLLM / Strata).
4. Set a **Project direction** and click **Build** or **Auto**.

Pi-Max keeps its own desktop profile and checks this fork for updates. [Report issues or feedback](https://github.com/MaxHastings/pi-max/issues/new) with your app version, macOS version, and steps to reproduce.

---

## Run from Source

Requires Node.js 22.19+ and [pnpm](https://pnpm.io) via Corepack.

```bash
git clone https://github.com/MaxHastings/pi-max.git
cd pi-max
corepack enable
pnpm install
pnpm dev
```

Pi-Max shares Pi’s CLI session files, credentials, skills, and tools—your existing `~/.pi` setup carries over automatically.

---

## Desktop Features & Shortcuts

- **Single-column continuous Review (`⌘R`):** Scroll through every changed file in a turn, working tree, or branch with sticky file headers, inline Stage/Unstage, Reviewed checkboxes, and an optional jump-to-file tree drawer.
- **Parallel threads & Git worktrees:** Run multiple threads side-by-side in your checkout or isolated worktrees.
- **Integrated terminal (`⌘J`) & file workbench:** Edit files, run commands, and inspect turn diffs without leaving the app.
- **Any provider, per-thread model & thinking level:** OAuth providers, API keys, and custom local endpoints.
- **Scheduled tasks, skills, extensions, and themes:** Recurring prompts, toggleable Pi extensions/skills, session tree branching (`/tree`), `@`-mentions, image paste/drop, and light/dark theme presets (Catppuccin, Tokyo Night, Nord, Dracula, Gruvbox, GitHub).

| Shortcut (macOS; `Ctrl` on Linux/Windows)   | Action                               |
| ------------------------------------------- | ------------------------------------ |
| <kbd>⌘</kbd> <kbd>K</kbd>                   | Search chats, workspaces and actions |
| <kbd>⌘</kbd> <kbd>P</kbd>                   | Open any file in the checkout        |
| <kbd>Ctrl</kbd> <kbd>Tab</kbd>              | Switch between recent threads        |
| <kbd>⌘</kbd> <kbd>1</kbd>–<kbd>9</kbd>      | Jump to a thread in the sidebar      |
| <kbd>⌘</kbd> <kbd>J</kbd>                   | Toggle the integrated terminal       |
| <kbd>⌘</kbd> <kbd>R</kbd>                   | Toggle the Review panel              |
| <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>B</kbd>      | Show or hide the side workbench      |
| <kbd>Enter</kbd> while running              | Queue a follow-up                    |
| <kbd>⌘</kbd> <kbd>Enter</kbd> while running | Steer the current run                |

---

## Architecture & Development

Pi-Max is an Electron app with a strict main / preload / renderer boundary over the Pi runtime:

- `apps/desktop/src` — React renderer (timeline, Decision Cards, composer, Review feed, workbench, settings) communicating only through typed IPC.
- `apps/desktop/electron` — Main process (Auto supervisor, auto-commit, session supervision, worktrees, PTY terminal, notifications, persistence) and narrow preload bridge.
- `packages/pi-sdk-driver` — Thin adapter over `@earendil-works/pi-coding-agent`. Session JSONL files on disk remain the single source of truth.
- `packages/session-driver`, `packages/catalogs`, `packages/extension-ui` — Shared contracts and UI helpers.

```bash
pnpm dev        # run desktop app with hot reload
pnpm check      # CI baseline: format, lint, boundary guards, typecheck, unit & eval tests
pnpm build      # build desktop app and website
pnpm test       # run workspace tests (desktop runs the Electron core E2E lane)
```

See [docs/architecture.md](docs/architecture.md), [docs/ci-baseline.md](docs/ci-baseline.md), and [CONTRIBUTING.md](CONTRIBUTING.md) for details.

---

## Acknowledgements

Pi-Max is Max Hastings’s fork of [Matthew Lam’s pi-gui](https://github.com/minghinmatthewlam/pi-gui), built on [`@earendil-works/pi-coding-agent`](https://www.npmjs.com/package/@earendil-works/pi-coding-agent) and the [Pi](https://github.com/earendil-works/pi) ecosystem.
