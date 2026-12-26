# Serebro

One place to set up coding agents and the sandboxes they run in.

Every sandbox has its own config format, and so does every coding agent. Serebro is the layer in between: you say once which folder, files, websites and keys an agent may use, pick any sandbox and any agent, and Serebro writes the settings both of them understand. Switch either one later and the rules move along. Then you start it from your terminal, or chat with it in the browser.

Serebro is not a sandbox and not an agent. It sets up the ones you already have:

- **Sandboxes:** sandbox-runtime (srt), nono, Fence, Agent Safehouse, Docker, Podman, Apple container, yolobox, Docker Sandboxes (sbx), microsandbox, smolvm, brig, OpenShell, asb, Vercel Sandbox
- **Agents:** Claude Code, Codex, Gemini CLI, Qwen Code, OpenCode, GitHub Copilot CLI, Grok Build, Pi, Crush, Droid, goose, Amp, Aider
- **Credential managers:** Varlock and fnox mask keys, together with srt, nono, Fence, Agent Safehouse, Docker, Podman, yolobox or smolvm. Varlock, fnox and SecretSpec look keys up in a vault
- **Yours:** add any of these with a [plugin](#plugins)

## Quick start

```bash
pnpm install
```

```bash
pnpm dev
```

New to Serebro? The [user guides](docs/README.md) start with a 20-minute [tutorial](docs/tutorials/first-sandboxed-agent.md) that takes you from install to a working sandboxed agent.

Open http://localhost:5173 and click **New environment**. An environment is one agent, one sandbox and one set of rules. Then, on its page:

1. **Run checks** tries the rules for real inside the sandbox.
2. **Prepare** writes the sandbox's settings and a `launch.sh`. Run that one line in any terminal. It loads the keys, does the sandbox's own set-up steps and starts the agent. It is rewritten when you change the environment, and removed if the environment may no longer start.
3. **New chat** runs the agent from the browser instead (srt, nono and Fence, with Claude Code, Codex, Grok Build, OpenCode or Pi).

You need Node.js 20 or newer and at least one sandbox. The **Sandboxes** and **Agents** pages show what is installed and how to get the rest.

## Sandboxes

| | Kind | Hide files | Protect files | Network off | Limit websites | Mask keys | Uses your logins | Tested |
|---|---|---|---|---|---|---|---|---|
| sandbox-runtime (srt) | On this machine | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | Run |
| nono | On this machine | macOS | – | ✔ | ✔ | with a manager | ✔ | Run |
| Fence | On this machine | ✔ (Linux: not deep inside) | ✔ (Linux: not deep inside) | ✔ | ✔ | with a manager | ✔ | Run |
| Agent Safehouse | On this machine (macOS) | ✔ | ✔ | ✔ | with a manager | with a manager | ✔ | Docs |
| Docker | Container | ✔ | ✔ | ✔ | with a manager | with a manager | ✔ | Run |
| Podman | Container | ✔ | ✔ | ✔ | with a manager | with a manager | ✔ | Run, as root |
| yolobox | Container | ✔ | ✔ | ✔ | with a manager | with a manager | – | Run |
| Apple container | MicroVM | ✔ | ✔ | – | – | – | ✔ | Docs |
| Docker Sandboxes (sbx) | MicroVM | – | ✔ | ✔ | with a machine-wide deny-all | ✔ | – | Docs |
| microsandbox | MicroVM | – | – | ✔ | ✔ | ✔ | – | Config |
| smolvm | MicroVM | – | – | ✔ | ✔ | with a manager | – | Docs |
| brig | MicroVM | – | – | ✔ | ✔ | – | – | Docs |
| OpenShell | MicroVM | – | – | ✔ | ✔ | – | – | Docs |
| asb | Container | – | – | ✔ | – | – | ✔ | Docs |
| Vercel Sandbox | Cloud | – | – | ✔ | ✔ | – | – | Docs |

All of them can limit where the agent writes. "Hide" and "protect" are about a path *inside* a folder the agent may use, such as `.env` in the project.

**Tested** says how far each adapter has been tried. *Run*: agents and the checks were run in it. *Config*: the vendor's own tool accepted the generated settings, but no agent has been run. *Docs*: written from the vendor's documentation and not run yet, so check the generated commands ("What it runs") before you rely on them.

**A rule is never dropped quietly.** If the sandbox you pick cannot enforce one, the environment does not start, the reason is shown, and the form marks the sandboxes that can. A sandbox picked by name is never swapped for another one. **Automatic** uses srt, or nono where srt cannot run, and never anything else.

**Baseline:** one TOML file, `.serebro/baseline.toml`, says how much an agent may do with files, network and keys, for any agent and any sandbox. What it does not mention is closed. Folders can be nested: allow one, close a part of it, and open something in there again. New environments start from it, existing ones are compared with it, and the **Baseline** page shows which sandboxes can enforce it. It holds no key values, so a team can share it. [More](docs/how-to/share-a-baseline.md)

**Import:** the form can read an existing srt, nono, Fence, microsandbox, brig, OpenShell or Vercel config. It lists every setting it could not take over.

**Switch:** the environment page moves an environment to another sandbox or agent and lists what will be different first: rules the new one cannot enforce, defaults that are not the same (srt lets the agent read files you did not list, the others hide them), and keys the old agent leaves behind. Each decision has a button, and the rules can be copied in the new sandbox's own format. [More](docs/how-to/switch-agent-or-sandbox.md)

**Keys are a layer of their own**, with two separate choices:

- **Who masks them:** the sandbox, [Varlock](https://varlock.dev/sandboxes/overview/) or [fnox](https://fnox.jdx.dev/guide/proxy). With srt and nono, the sandbox filters websites and the manager fills in keys. With Fence, Agent Safehouse, Docker, Podman, yolobox and smolvm, the manager does both, and is made the agent's only connection. That also gives plain containers a list of allowed websites. [More](docs/how-to/manage-credentials.md#let-a-credential-manager-mask-the-keys)
- **Where they come from:** saved in Serebro, or looked up at every start with [SecretSpec](https://secretspec.dev), fnox or Varlock. [More](docs/how-to/manage-credentials.md#look-keys-up-instead-of-saving-them)

The list started from [awesome-sandbox](https://github.com/restyler/awesome-sandbox). The Sandboxes page names the ones there that have no adapter, and why.

## Agents

The **Agents** page shows and edits each agent's own settings file, whatever its place and format: default model, when it asks for approval, and MCP servers. You can copy MCP servers from one agent to another. Comments and unknown settings are kept, an edit is refused if the file changed since the page was opened, and the old version is kept in the data folder. Key values are never sent to the browser.

In containers Serebro builds a small image with the agent in it. Grok Build and goose have no recipe yet: set **Image** to one of your own.

## Plugins

A sandbox, agent or credential manager of your own is one `.mjs` file in `.serebro/plugins/`. Start from [`examples/plugins/my-tools.mjs`](examples/plugins/my-tools.mjs). All fields are described in [`src/lib/server/plugins/api.ts`](src/lib/server/plugins/api.ts), and the built-in ones use the same interface.

- A **sandbox** says what it can do and has one function, `compile(spec)`, that turns Serebro's rules into its files and commands and names every rule it cannot enforce. An optional `import` reads its config back.
- An **agent** says which command starts it, which websites, folders and keys it needs, and where its settings are.

Plugins are loaded when Serebro starts. One that fails to load is reported on the Sandboxes page and does not stop the others. A plugin runs with Serebro's full access to your machine, so only add ones you trust.

## What an environment controls

| Area | Default | You can change |
|---|---|---|
| **Files: write** | Blocked everywhere except the workspace, the agent's own config folder (for example `~/.claude`) and a private temp folder | Share the project read-only or not at all, add writable folders, protect files such as `.env` |
| **Files: read** | Whatever the sandbox does. srt: allowed, except for folders that usually hold logins (`~/.ssh`, `~/.aws`, `~/.gnupg`, …) and Serebro's own data folder | Hide every file you do not list, hide more paths, re-allow sub-paths |
| **Network** | Blocked except the agent's model API | Add domains, package registries, local ports, block lists. Or allow any website, or turn the network off |
| **Credentials** | The agent gets **no** environment variables from your machine | Add keys as **direct** (agent can read them) or **masked** (agent sees a placeholder, and the real value is only sent to the hosts you list) |

The access panel and the enforced sandbox settings are built by one function (`src/lib/server/policy.ts`), so what you see is what runs. Expand **Raw …** at the bottom of the panel to see the exact config.

## sandbox-runtime and nono

nono is found on `PATH`, or set `SEREBRO_NONO_BIN` to its location. It differs from srt in these ways:

| | sandbox-runtime | nono |
|---|---|---|
| **Reading files** | Everything except the hidden paths, or the same as nono with **Files you do not list** set to **Hide them** | Only system folders, the workspace, and the paths you grant. Your home folder is hidden by default. |
| **Hiding a path inside a folder the agent may use** (for example `.env` in the workspace) | Yes | macOS only. On Linux the environment is blocked. |
| **Making a path read-only inside a writable folder** | Yes | No. The environment is blocked. |
| **Masked credentials** | Yes (experimental) | Only with Varlock or fnox in front. Otherwise the environment is blocked. |
| **Policy files** | Yes | No. **Policy file** must be Off. |
| **Local ports** | Yes | Linux only, and only where user namespaces are available: the agent gets a loopback of its own (IPv4) and cannot reach services on this machine's localhost. On macOS the environment is blocked. |
| **Unix sockets on this machine** (Docker, ssh-agent, the session bus) | Blocked | Blocked on Linux for sockets with a file path. Abstract sockets are only blocked on Linux 6.12 or newer. |
| **Shared memory (`/dev/shm`)** | A private one per sandbox | Not available: POSIX semaphores and shared memory fail (for example Python `multiprocessing` locks and pools, pytest-xdist). Opening the machine's own would let the agent share memory with other programs. |
| **Other running programs** | Hidden | Visible: names and command lines, and their environment variables when Serebro runs as root |
| **Permission changes (`chmod`) on files outside the workspace** | Blocked | Not blocked for files you own. Content, deletes and renames are blocked. |
| **Writable folders that do not exist yet** | The agent can create them | The agent cannot. Serebro creates the agent's own folders and warns about the rest. |
| **Needs** | bubblewrap, socat, ripgrep on Linux | One binary; Linux 5.13 or newer with Landlock |

With nono the access panel also lists what the agent can read: its own program files, the Node.js install, and the machine's CA bundle when a proxy is in use.

Before an environment is shown as ready, Serebro asks nono to start an empty sandbox with the generated profile, so anything nono itself refuses (for example local ports on a machine without user namespaces) appears in the access panel and not in the middle of a chat. nono's per-command session records are kept in the environment's folder under the Serebro data folder, and pruned after a day.

## Using your own policy file

If you already have a sandbox-runtime config, Serebro can use it instead of the Files and Network settings. Each environment has a **Policy file** setting:

| Mode | What it uses |
|---|---|
| **Auto** (default) | `<workspace>/.srt-settings.json` if it exists, else `~/.srt-settings.json` (srt's own default file), else the environment settings |
| **Custom** | A file you name (absolute, `~/…`, or relative to the workspace). If it is missing, the sandbox will not start. |
| **Off** | Always use the environment settings |

When a file is in use:

- Its rules replace the Files and Network settings. Other keys (`ignoreViolations`, `allowUnixSockets`, …) pass through unchanged.
- By default Serebro adds the agent's config folders and model API domain on top (you can turn this off). It always adds a private temp folder, hides its own data folder, and blocks writes to every policy file, so **the agent cannot change its own rules**.
- Credentials still come from Serebro. Keys don't belong in a file that might be committed.
- The file is validated against srt's schema before every run. If it's invalid, the run stops with the error and nothing starts without a sandbox.

**Editing:** the environment page has an editor. It shows which file is in use, can create a project or global file from the current settings, and validates before saving. Edits made in your own editor are picked up too. Every agent message starts a fresh sandboxed process, so changes apply from the next message. Open chats show a **Sandbox policy changed** bar with **Reload sandbox**, which also stops a running turn.

## How it works

```
Browser (Svelte, createChat) ──SSE── /api/chat
                                        │ chat({ adapter: claudeCodeText(...), middleware: [withSandbox(...)] })
                                        ▼
                              localSandbox provider  (src/lib/server/sandbox-provider.ts)
                                        │ every command → srt --settings <env>.json -c '<command>'
                                        │            or → nono run --profile <env>.json -- sh -c '<command>'
                                        ▼
                              agent CLI inside bubblewrap/Landlock/Seatbelt + filtering proxy
```

`localSandbox` is a TanStack AI `SandboxProvider`. It reuses the local-process handle and wraps every command the agent runs in the environment's sandbox (the plan's `exec`).

| Where | What |
|---|---|
| `src/lib/server/policy.ts` | Serebro's rules → a plain `SandboxSpec`, and the access report |
| `src/lib/server/sandboxes/` | One adapter per sandbox: `SandboxSpec` → files and commands |
| `src/lib/server/credentials/` | Credential managers: keys → a command that goes in front of the sandbox |
| `src/lib/server/switch.ts` | What changes when an environment moves to another agent or sandbox |
| `src/lib/server/harnesses/` | The agents, and reading and editing their settings |
| `src/lib/server/launch.ts` | `launch.sh` |
| `src/lib/server/plugins/` | The interface, the registry and the loader |

### Errors (Effect)

The server code uses [Effect](https://effect.website) v4 (stable modules only) so failures are typed and handled in one place:

- **Expected failures are tagged errors** (`src/lib/server/errors.ts`): `NotFound`, `InvalidInput`, `PolicyInvalid`, `SandboxBlocked`, `Conflict`, `FileSystemError`, `StoreCorrupt`. Each function's type lists the ones it can fail with.
- **`src/lib/server/http.ts`** runs route effects and maps each error to a status in one exhaustive switch. Anything unexpected is logged with its full cause and the client gets a generic 500.
- **Everything crossing a boundary is validated with `Schema`** (`src/lib/server/schemas.ts`): request bodies, and every data file when it is read. A corrupt data file fails loudly and is never overwritten.
- **`Store`** (`src/lib/server/store.ts`) is an Effect service; its writes run one at a time so concurrent requests cannot lose updates.
- **Environment variables** are validated at startup (`src/lib/server/config.ts`); a bad value stops the server with a clear message.
- **Agent turns have limits.** A turn that runs longer than `SEREBRO_TURN_TIMEOUT` (default `60 minutes`), or produces no output for `SEREBRO_IDLE_TIMEOUT` (default `15 minutes`), is stopped and the chat shows why. Use values like `90 minutes`; `Infinity` turns a limit off.
- **`pnpm check:effect`** runs the [Effect language service](https://github.com/Effect-TS/language-service) diagnostics (unawaited effects, missing `yield*`, unhandled errors, …). The same checks show in your editor once it uses the workspace TypeScript version.

### Tracing (optional)

Set `OTEL_EXPORTER_OTLP_ENDPOINT` (for example `http://localhost:4318`) to send traces and logs to an OpenTelemetry collector over OTLP/HTTP. Every route, store operation and agent turn is a span. `OTEL_SERVICE_NAME` defaults to `serebro`. Secret values are never put in spans.

This uses Effect's `effect/observability` module, which is still marked unstable. It is only used in `src/lib/server/telemetry.ts`, and it does nothing unless the variable is set.

## Data

Everything is stored in `./.serebro` (change it with `SEREBRO_DATA_DIR`):

- `environments.json`: environment configs, with no secrets
- `baseline.toml` (or `.json`): the shared starting rules, if you have any, with no secrets
- `secrets.json`: credential values (file mode 0600). They are never sent to the browser, and the sandbox cannot read this folder.
- `sessions.json`, `messages/`: chats
- `sandboxes/<id>/`: generated sandbox config, `launch.sh`, and `env.sh` with the keys for it (file mode 0600). Keys that Varlock or fnox masks are in `key-…` files instead
- `backups/`: earlier versions of agent settings files Serebro changed. They may hold keys (file mode 0600)
- `plugins/`: your plugins

### Security

Serebro has no login: anyone who can reach its API can run agents on your machine. So by default it only answers requests that:

- come from this machine (loopback). Other machines on the network are refused.
- use a local `Host` (`localhost`, `127.0.0.1`, `::1`). This blocks DNS-rebinding attacks.
- come from Serebro's own pages, when the browser sends an `Origin`. Other websites are refused.
- are JSON, for API writes. Browsers cannot send JSON cross-site without permission.

To put it behind your own authenticating proxy, set `SEREBRO_ALLOWED_HOSTS=serebro.example.com` and `SEREBRO_ALLOW_REMOTE=1`.

## Known limitations

- **OpenCode on Linux:** OpenCode runs an HTTP server that the host must reach, and the Linux sandbox has its own network namespace. Use macOS or another agent for now.
- **Pi** picks its model from its own settings (`~/.pi/agent/settings.json`), not from Serebro.
- **Masked credentials** use sandbox-runtime's experimental TLS-terminating proxy. Some clients that pin certificates will reject it.
- In browser chats agents run unattended (no approval prompts). The sandbox is the boundary. From a terminal, each environment can choose when the agent asks.
- **Browser chats** work with srt and nono only. Use the terminal for the others.
- **Containers and `.env.local`:** a file can only be hidden or protected if it exists. `launch.sh` stops if one that a rule is about has appeared since.
- Upstream proxies: `HTTPS_PROXY`/`HTTP_PROXY` on the Serebro server are passed to `srt`, which uses them as a parent proxy.

## Scripts

```bash
pnpm dev      # dev server
pnpm build    # production build (adapter-node) → node build
pnpm check          # type-check
pnpm check:effect   # Effect-specific diagnostics
pnpm test           # unit tests (vitest + @effect/vitest)
SEREBRO_LIVE=srt,docker pnpm test nesting.live   # nested file rules, tried in real sandboxes
```
