# Pi-Max

**Keep building without losing the thread.**

Pi-Max is a desktop app for the [Pi coding agent](https://github.com/earendil-works/pi).
Set a **direction** once. Use **Build** as often as you like to get the next proposal,
or **Create task** when you already know what to do. When the work starts getting
messy, use **Maintain** to find what needs fixing before you build more.

You edit and approve each task. By default, the agent starts it with fresh context.
You keep the conversation, the direction and a separate diff for each change.

[![Does Pi-Max need Rust? Pi-Max profiles its own file browser on Linux, catches a broken Rust prototype and ships a smaller tree.](./docs/images/pi-max-lighter.webp)](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.8/Pi-Max-Lighter.mp4)

**[Does Pi-Max need Rust? · 90s with sound](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.8/Pi-Max-Lighter.mp4)** · [The Rust desktop experiment · 36s](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.8/Pi-Max-Rust-Pivot.mp4) · [Vertical cut · 15s](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.8/Pi-Max-Lighter-Short.mp4) · [Measurements and replay kits](./docs/lighter-pi-max.md)

We gave Pi-Max one direction. Make itself lighter and faster on large projects.
With **86,667 Linux files**, the app built **92,424 tree nodes** to show **39 rows**.

Three builds in, Qwen’s Rust prototype passed a tiny smoke test and returned **1,212 rows**
on Linux. We sent the failure back with **Request fix**. The repaired helper was fast.
Then **Maintain** pointed out a cost our benchmark missed. We gave TypeScript another
try and used **Build** to protect the behavior in Electron.

Preview 8 ships that TypeScript change. On our Mac, clearing a Linux file search
fell from **74.9 to 7.4 ms**. Smaller projects showed mixed results. Then we changed
direction and tried two small desktop apps side by side.

[Previous episode · How Pi-Max found a missing Linux file](./docs/inside-pi-max.md)

Pi-Max is Max Hastings’s fork of [Matthew Lam’s pi-gui](https://github.com/minghinmatthewlam/pi-gui).

## Download Pi-Max

**[Download the Apple Silicon Mac preview (.dmg)](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.25/Pi-Max-1.0.2-preview.25-arm64.dmg)** · [Release notes and SHA-256](https://github.com/MaxHastings/pi-max/releases/tag/pi-max-v1.0.2-preview.25)

This preview is ad-hoc signed, without an Apple Developer ID signature or notarization.
macOS may block it. Check the download against the release checksum or
[run from source](#run-this-fork). Downloads from pi-gui.com install upstream.

1. Open the disk image and drag **Pi-Max** into Applications.
2. Launch Pi-Max and choose **Open first folder**. Start with a sample project.
3. In **Settings → Providers**, sign in or enter an API key if Pi isn’t configured yet.
   Select a model and return to the project. Provider usage charges may apply.

Pi-Max keeps its own desktop profile and checks this fork for updates. Each preview
is a snapshot of a tagged commit. [Send feedback](https://github.com/MaxHastings/pi-max/issues/new)
with your app version, macOS version and steps to reproduce. Leave out secrets and private code.

## From a project idea to a reviewed change

Open a local project and optionally enter a **Project direction**. For example, “Make it
easier to find old notes without knowing their exact titles.” The app saves this direction
in your local profile and shares it across the project’s worktrees.

Have several ideas? Type or dictate them together and choose **Refine direction**.
Review the result before saving. When you have several objectives, pick a **Current focus**
for Build and Maintain, or let Pi choose from the open objectives.

Open the direction editor with the pencil or click the saved summary. Choose
**Add objective** for your first idea. Type or dictate in **New thoughts**, then choose
**Refine thoughts** to send just that note to the selected model, or **Add as written**
to keep your wording without a model call. The field stays available for more ideas.
Edit, remove, complete or reopen objectives directly. **Save direction** keeps the
changes and **Cancel** discards them.

You can also open **Side panel** on New thread and right-click a file or folder to
start from there. A reference guides Pi. It does not restrict file access.

| If you want to…           | Choose          | What happens                                            |
| ------------------------- | --------------- | ------------------------------------------------------- |
| Add a capability          | **Build**       | Pi inspects the project and recommends one improvement. |
| Remove an obstacle        | **Maintain**    | Pi looks for a concrete problem worth fixing.           |
| Specify the work yourself | **Create task** | You go straight to an editable draft.                   |

**Build and Maintain are read-only.** When Pi proposes a task, you can **Start task**
right in the reply, **Edit** it, or choose **Give me another**. You can also select
a few words in a reply and choose **Create task** to focus on just that part.

1. **Review the scope.** For a free-form suggestion, **Try this** drafts a task.
   Choose **Use original** to skip the wait for a rewrite. Edit in the composer
   while keeping the conversation in view. Your unsent chat stays separate.
   For the notes example, you might narrow the task to “Match titles
   regardless of capitalization and add a test. Leave full-text search alone.”
2. **Start task** gives Pi its normal tools by default, including shell access when enabled.
   To limit access in an existing thread, choose **Edit** or **Create task** first.
   Under **Files Pi may read and edit**, enter up to 32 existing project files, one
   relative path per line. Check the access summary before you start.
3. **Review** opens the diff captured for that turn. If the result needs work, **Request fix**
   prepares another draft with the affected files and the original task when available.
   You decide when to start the correction. If the project exceeds capture limits,
   **View uncommitted changes** shows the current Git changes, including other work.

**Selected files** restricts task tools to reading and editing those files. Run checks
separately. Wait for the task to finish or stop it before sending another message.
The selection does not remove earlier context or limit what Build and Maintain can inspect.
Leaving the field empty or starting directly from a suggestion keeps workspace access.

**Retry task** on an approved message reopens its wording for review. Nothing runs until
you choose **Start task**. Retry and Request fix keep the original file selection even
after reopening Pi-Max. Start a separate task to change the selection.

Changing course? Edit **Project direction** and choose **Save & Build** or **Save & Maintain**.
An existing suggestion stays tied to its original direction until you ask for a new one.

The transcript stays visible, but Build, Maintain and Start task use fresh model context
by default. Change this under **Settings → Prompts**. See the
[desktop workflow guide](./apps/desktop/README.md#working-in-small-steps) for details.

![Pi-Max showing a completed task and its checks beside the one-line diff in Review](./docs/images/pi-gui-review.png)

_In this sample notes app, Pi fixed a bug that always returned the first note.
Review shows the exact change alongside the checks Pi ran._

## Run this fork

Use Node.js 22.19 or newer and [pnpm](https://pnpm.io) through Corepack.

```bash
git clone https://github.com/MaxHastings/pi-max.git
cd pi-max
corepack enable
pnpm install
pnpm dev
```

Open a local project folder, then connect a provider under **Settings → Providers** if needed.
Choose Build, Maintain or Create task.
Ordinary chat is still available through **New thread**.

The fork changes the desktop workflow. Pi still handles sessions, credentials, models,
skills and tools, so your Pi CLI setup carries over.

## Desktop features

You can run parallel threads in your checkout or separate Git worktrees, edit files,
run tests in the integrated terminal and stage changes in Review.

### Keyboard shortcuts

| Shortcut (macOS; use Ctrl on Linux and Windows)    | Does                                  |
| -------------------------------------------------- | ------------------------------------- |
| <kbd>⌘</kbd> <kbd>K</kbd>                          | Search chats, workspaces and actions  |
| <kbd>⌘</kbd> <kbd>P</kbd>                          | Open any file in the current checkout |
| <kbd>Ctrl</kbd> <kbd>Tab</kbd>                     | Switch between recent threads         |
| <kbd>⌘</kbd> <kbd>1</kbd> to <kbd>9</kbd>          | Jump to a thread in the sidebar       |
| <kbd>⌘</kbd> <kbd>J</kbd>                          | Toggle the terminal                   |
| <kbd>⌘</kbd> <kbd>R</kbd>                          | Toggle the Review tab                 |
| <kbd>⌘</kbd> <kbd>⌥</kbd> <kbd>B</kbd>             | Show or hide the workbench            |
| <kbd>Enter</kbd> while a run is going              | Queue a follow-up                     |
| <kbd>⌘</kbd> <kbd>Enter</kbd> while a run is going | Steer the current run                 |

### More features

- **Scheduled tasks.** Have pi rerun a prompt on a schedule, such as a weekly dependency
  check, while the app is open.
- **Skills and extensions.** Turn pi skills and extensions on and off, try them from the
  composer, and give desktop extensions their own workbench tabs.
- **Any provider.** Sign in with OAuth, paste an API key, or point at a custom endpoint.
  Pick the model and thinking level per thread.
- **Fork and rewind.** Fork a thread from any message into the same checkout or a new
  worktree, and move around the session tree with `/tree`.
- **Composer.** `@`-mention files, and paste or drop images into the prompt.
- **Threads that run threads.** An agent can start, read and message other threads, which
  show up in the sidebar like any other.
- **Notifications.** Get told when a background thread finishes, fails or needs you.
- **Themes.** Light and dark, plus presets like Catppuccin, Tokyo Night, Nord, Dracula,
  Gruvbox and GitHub.

## Architecture

Pi-Max is an Electron app with a tight main, preload and renderer boundary, on top of the pi
runtime:

- **Renderer** (`apps/desktop/src`): the React UI, including the timeline, composer,
  workbench and settings. It talks to the main process only through a typed IPC surface.
- **Preload** (`apps/desktop/electron/preload.ts`): the narrow bridge that exposes that IPC
  surface. The renderer gets no broad Node access.
- **Main** (`apps/desktop/electron`): windows, session supervision, worktrees, terminal PTYs,
  scheduled tasks, notifications and persistence.
- **`packages/pi-sdk-driver`**: a thin adapter over `@earendil-works/pi-coding-agent`. It stays
  close to upstream pi and does not fork or reimplement runtime behavior.
- **Session files are the source of truth.** pi stores each session as a JSONL transcript on
  disk, and Pi-Max reads those files rather than keeping its own copy.

See [docs/architecture.md](docs/architecture.md) for ownership and boundaries.

## Development

After [setup](#run-this-fork), run these commands from the repository root.

```bash
pnpm dev            # run the desktop app with hot reload
pnpm check          # CI baseline: format, lint, renderer boundaries, types, guard and driver tests
pnpm build          # build the desktop app and the website
pnpm typecheck      # type-check all workspaces
pnpm lint           # correctness rules plus typed promise and unsafe-any checks
pnpm format         # apply the shared formatter
pnpm test           # each workspace's tests (desktop runs the core E2E lane)
pnpm marketing:media  # re-record the website media from a real agent run
```

`pnpm check` is the shared local and CI baseline. It does not launch Electron or replace the
desktop, website-build and package CI jobs; see [docs/ci-baseline.md](docs/ci-baseline.md).

The [engineering benchmark](docs/engineering-evals.md) follows Build and Maintain through
multiple approvals, reviews and a change of project direction. It also compares Pi-Max with stock Pi.
Run `pnpm eval:test` for offline grader tests or `pnpm eval:run --list` to see the tasks.

Desktop end-to-end tests drive the real Electron app with Playwright, in lanes. `pnpm test`
runs the `core` lane; to run everything:

```bash
pnpm --filter @pi-gui/desktop run test:e2e:all   # core + live + native
```

See [`apps/desktop/README.md`](./apps/desktop/README.md) for the lanes, packaging on each
platform, and how the product media is recorded.

## Repository layout

- `apps/desktop`: the Electron app (renderer, main and preload).
- `apps/website`: marketing site inherited from upstream.
- `packages/pi-sdk-driver`: the adapter over `@earendil-works/pi-coding-agent`.
- `packages/session-driver`: shared session driver types.
- `packages/catalogs`: workspace and session catalog state.
- `packages/extension-ui`: helpers for building desktop extension views.
- `examples/desktop-extensions`: example extensions with their own workbench tabs.
- `video`: the Remotion showcase video.
- `docs`: architecture, CI and design notes.
- `.agents/skills`: checked-in agent skills, including desktop verification.

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md) for setup, verification
expectations and the desktop test lanes. Desktop changes should be verified on the real
Electron app, not only by unit tests.

## Computer use

Native computer use is not built into Pi-Max. Desktop and browser control is available
separately through the standalone
[`computer-use-mcp`](https://github.com/minghinmatthewlam/computer-use-mcp) server, which any
MCP-capable agent can use.

## Acknowledgements

Built on [`@earendil-works/pi-coding-agent`](https://www.npmjs.com/package/@earendil-works/pi-coding-agent)
and the [pi](https://github.com/earendil-works/pi) runtime and ecosystem.

## License

[MIT](./LICENSE) © Matthew Lam
