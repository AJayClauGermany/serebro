# Environment settings

Every field on the **New environment** and **Edit environment** forms, in the order they appear. The defaults below apply when there is no [baseline](baseline-file.md). With one, **New environment** starts from its rules instead.

## General

| Field | Required | Default | Meaning |
|---|---|---|---|
| **Name** | Yes | none | A label for you. Shown on the home page and in chat titles. |
| **Workspace folder** | Yes | none | The project folder the agent works in. What it may do there is set under [Files](#files). Must be an absolute path or start with `~`. |
| **Coding agent** | Yes | Claude Code | Which agent runs. See [Supported agents](agents.md). Picking an agent sets the model to that agent's default and offers its usual key under Credentials. |
| **Model** | No | Serebro's default for the agent | The model name passed to the agent. The box suggests known names and accepts any text. `default` leaves it to the agent. A few agents [ignore it](agents.md#model-names). |
| **From a terminal, the agent should** | Yes | Never ask | When the agent stops for your approval. Browser chats always use "never ask". See [Start an agent from your terminal](../how-to/launch-from-a-terminal.md#choose-when-the-agent-asks). |

A chat keeps the agent and model the environment had when the chat was created. Changing them affects new chats only.

## Sandbox

| Option | What runs |
|---|---|
| **Automatic** (default) | sandbox-runtime when it can fully run on this machine, otherwise nono. The line below it shows the current pick. |
| A sandbox by name | Always that one. If it cannot run, the environment does not start. |

Each one has a tag: **can enforce this** or **cannot enforce this**, for the rules on the form right now. See [Sandboxes compared](sandboxes.md).

Some sandboxes have settings of their own, which appear when you select them:

| Setting | Sandboxes | Meaning |
|---|---|---|
| **Image** | Docker, Podman, Apple container, microsandbox, OpenShell, asb | The image to start from. Empty means one Serebro builds, or asb's own. |
| **Runtime** | Docker | Docker's default, gVisor or Kata Containers. |
| **Published ports** | Docker, Podman, Apple container, microsandbox, brig | Ports inside the sandbox to open on this machine, such as `3000` or `8080:80`. |
| **Memory limit**, **CPU limit** | Docker, Podman, Apple container, Docker Sandboxes, microsandbox. brig: memory only, in MB. | The most the sandbox may use. |
| **My machine-wide policy is deny-all** | Docker Sandboxes | Needed to limit websites. See [Docker Sandboxes](sandboxes.md#docker-sandboxes). |
| **User in the image** | OpenShell | The user the agent runs as. |
| **Runs on** | asb | Docker or Podman. |
| **Time limit**, **CPUs** | Vercel Sandbox | How long it may run, and its size. |

## Import rules

Only on the **New environment** form. Fills in the form from another sandbox's config file. See [Import rules you already have](../how-to/import-rules.md).

## Policy file

Only shown for sandbox-runtime.

| Option | Meaning |
|---|---|
| **Auto** (default) | Use `<workspace>/.srt-settings.json` if it exists, otherwise `~/.srt-settings.json` if it exists, otherwise the form. |
| **Custom file** | Always use the file at the path you give: absolute, `~/…`, or relative to the workspace. A missing file blocks the environment. |
| **Off** | Ignore policy files. Always use the form. |
| **When a file is used, also allow what the agent needs** (default on) | Adds the agent's settings folders and model API domains on top of the file. |

When a file is in use, the **Files** and **Network access** sections are not used. See [Use your own policy file](../how-to/use-a-policy-file.md).

## Files

Paths are absolute or start with `~/`.

| Field | Default | Meaning |
|---|---|---|
| **The project folder** | Read and write | **Read and write**. **Read only**: the agent can look at the files but not change them. **Not shared**: the agent starts in an empty folder of its own and cannot see the project. Not every sandbox can do **Read only**: see [Sandboxes compared](sandboxes.md#what-each-can-enforce). |
| **Files you do not list** | Whatever the sandbox does | What happens to every file no rule mentions. **Whatever … does**: readable with sandbox-runtime, hidden with the others. **Hide them**: only system folders and what you list are readable. **Let the agent read them**: only sandbox-runtime can do this, the others hide them anyway and the panel warns. |
| **Extra writable folders** | empty | Folders the agent can read and write, in addition to the workspace. |
| **Hidden (cannot read)** | `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.config/gcloud`, `~/.azure`, `~/.kube`, `~/.docker`, `~/.netrc`, `~/.git-credentials`, `~/.config/gh` | Paths the agent cannot read. |
| **Extra readable folders** | empty | Paths the agent can read but not change. Also works for a path inside a hidden folder. |
| **Never writable** | `.env`, `.env.local` (empty when the sandbox cannot protect files) | Paths the agent cannot write, even inside a writable folder. A relative path is inside the workspace. The agent can still read them. |

Always added, and not editable:

| Entry | Where it shows | Why |
|---|---|---|
| The workspace | Can read + write, or Can read | The agent's working folder. Not there when **The project folder** is **Not shared**. |
| `~/.cache/serebro/empty/<environment id>` | Can read + write | The empty folder the agent starts in instead of the project. Only with **Not shared**. |
| The agent's settings folders | Can read + write | The agent stores its own settings and conversation history there. Listed per agent in [Supported agents](agents.md). Not shared with sandboxes that [do not use your logins](sandboxes.md#what-each-can-enforce). |
| `~/.cache/serebro/tmp/<environment id>` | Can read + write | A private temp folder. The agent's `TMPDIR` points here. sandbox-runtime and nono only. |
| The Serebro data folder | Cannot read, Never writable | It holds your stored keys. |
| The policy file locations | Never writable | So the agent cannot change its own rules. sandbox-runtime only. |
| `.git/hooks` in the workspace | Never writable | Hooks run on your machine, outside the sandbox. Docker, Podman, Apple container and Docker Sandboxes. sandbox-runtime protects it too, without listing it. |

## Network access

| Option | Meaning |
|---|---|
| **Only these websites** (default) | Everything not listed is blocked. |
| **Any website** | No limit, except the ones under **Always blocked**. Not available with sandbox-runtime, nono or OpenShell. |
| **Off** | No network. The agent cannot reach its model unless the model runs inside the sandbox. |

| Field | Default | Meaning |
|---|---|---|
| **Allow <agent>'s model API** | On | Allows the domains the agent needs to reach its model. |
| **Allow package managers** | Off | Allows the domains listed below. |
| **Allow local ports** | Off | Lets the agent start programs that listen on a port. sandbox-runtime and nono only: elsewhere the agent can always do this inside the sandbox. Always on for OpenCode. |
| **Allowed domains** | empty | Extra domains the agent can reach. `*.example.com` matches every subdomain, but not `example.com` itself. |
| **Always blocked** | empty | Domains that stay blocked even when an allowed wildcard matches. |

**Allow …'s model API**, **Allow package managers** and **Allowed domains** only appear with **Only these websites**.

**Allow package managers** adds:

| For | Domains |
|---|---|
| npm, Yarn | `registry.npmjs.org`, `registry.yarnpkg.com` |
| Python | `pypi.org`, `files.pythonhosted.org` |
| Rust | `crates.io`, `index.crates.io`, `static.crates.io` |
| Go | `proxy.golang.org`, `sum.golang.org` |
| GitHub | `github.com`, `codeload.github.com`, `objects.githubusercontent.com`, `raw.githubusercontent.com` |

## Credentials

| Field | Default | Meaning |
|---|---|---|
| **Who masks the keys** | The sandbox | **The sandbox** does it itself, where it can. **Varlock** and **fnox** do it together with a sandbox. With some they also limit the websites. See [Let a credential manager mask the keys](../how-to/manage-credentials.md#let-a-credential-manager-mask-the-keys). |
| **More headers a key may be in** | empty | fnox only. It fills keys in only in the usual headers and the ones you add here. |
| **Private networks it may connect to** | empty | fnox only. It refuses addresses of your own network unless you list them, for example `10.1.0.0/16`. This machine itself cannot be listed. |
| **Keys you leave without a value** | Leave them out | **Varlock**, **fnox** or **SecretSpec** looks them up by variable name at every start. See [Look keys up instead of saving them](../how-to/manage-credentials.md#look-keys-up-instead-of-saving-them). |
| **Your Varlock schema**, **Your fnox.toml**, **Your secretspec.toml** | empty | The file of the tool you chose, or its folder. Must not be in a folder the agent can write, nor include a file that is. |
| **Provider** | empty | SecretSpec only. Where the keys are kept, for example `keyring`. Empty means what `secretspec` is set to. |
| **Profile** | empty | fnox and SecretSpec only. Empty means their default. |

Each row below that is one environment variable given to the agent.

| Field | Meaning |
|---|---|
| **Variable name** | Letters, digits and underscores. Cannot start with a digit. |
| **Value** | Stored on the Serebro server. Never sent back to the browser: afterwards the box shows only the last four characters. Leave it empty when editing to keep the saved value, or to have the key looked up. |
| **Mode: Direct** (default) | The agent receives the real value. |
| **Mode: Masked** | The agent receives a placeholder. The real value is swapped in on HTTPS requests to the listed hosts. sandbox-runtime, microsandbox and Docker Sandboxes, or another sandbox with Varlock or fnox. |
| **Send the real value only to** | Masked mode only. The hosts that receive the real value. With sandbox-runtime, Varlock and fnox, empty means every allowed domain. The others need at least one host. |

The agent receives no other environment variables from your machine, apart from a few Serebro sets itself (such as `TMPDIR`).

## Actions on the environment page

| Button | Effect |
|---|---|
| **Prepare** / **Prepare again** | Writes the sandbox's settings and the [launch script](../how-to/launch-from-a-terminal.md). |
| **▶ New chat** | Creates a chat in this environment and opens it. Greyed out when the sandbox or agent cannot be used in the browser. |
| **Switch agent or sandbox** | Shows what would be different with another agent or sandbox, then changes it. See [Switch to another agent or sandbox](../how-to/switch-agent-or-sandbox.md). |
| **Make a baseline from this** | Opens the environment's rules as a draft [baseline](../how-to/share-a-baseline.md). Nothing is saved until you do. |
| **Edit** | Opens this form. |
| **Delete** | Deletes the environment, its stored keys and its chats, after you confirm. Files in the workspace are not touched. |
| **Run checks** | Runs the [sandbox checks](access-panel.md#sandbox-checks). |
