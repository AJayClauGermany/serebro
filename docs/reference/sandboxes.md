# Sandboxes compared

The rules you set are the same for every sandbox. What differs is which of them each one can enforce. To pick one, see [Choose a sandbox](../how-to/choose-a-sandbox.md). The **Sandboxes** page in Serebro shows this table with what is installed on your machine.

## What each can enforce

All of them can limit which folders the agent writes to. If a sandbox cannot enforce a rule on the form, the environment does not start. Serebro never ignores a rule.

| | Kind | Hide files | Protect files | Network off | Limit websites | Mask keys | Local ports | Uses your logins |
|---|---|---|---|---|---|---|---|---|
| **sandbox-runtime (srt)** | On this machine | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| **nono** | On this machine | macOS only | No | Yes | Yes | With a manager | Linux only | Yes |
| **Fence** | On this machine | Yes. On Linux, only directly inside the folder | Yes. On Linux, only directly inside the folder | Yes | Yes | With a manager | Yes | Yes |
| **Agent Safehouse** | On this machine | Yes | Yes | Yes | With a manager | With a manager | Yes | Yes |
| **Docker** | Container | Yes | Yes | Yes | With a manager | With a manager | Yes | Yes |
| **Podman** | Container | Yes | Yes | Yes | With a manager | With a manager | Yes | Yes |
| **yolobox** | Container | Yes | Yes | Yes | With a manager | With a manager | No | No |
| **Apple container** | MicroVM | Yes | Yes | No | No | No | Yes | Yes |
| **Docker Sandboxes (sbx)** | MicroVM | No | Yes | Yes | [Needs setup](#docker-sandboxes) | Yes | Yes | No |
| **microsandbox** | MicroVM | No | No | Yes | Yes | Yes | Yes | No |
| **smolvm** | MicroVM | No | No | Yes | Yes | With a manager | Yes | No |
| **brig** | MicroVM | No | No | Yes | Yes | No | Yes | No |
| **OpenShell** | MicroVM | No | No | Yes | Yes | No | Yes | No |
| **asb** | Container | No | No | Yes | No | No | No | Yes |
| **Vercel Sandbox** | Cloud | No | No | Yes | Yes | No | Inside only | No |

- **Hide files** and **Protect files** are about a path *inside* a folder the agent may use, such as `.env` in the project.
- **Uses your logins** means the agent sees its own settings folder on this machine, such as `~/.claude`. Where the answer is No, the agent has a home folder of its own, so add a key or log in there.
- **With a manager**: the sandbox cannot do it alone, but can when paired with [Varlock or fnox](#credential-managers).

Every sandbox can leave the project folder out completely (**Not shared**). All can share it **Read only** too, except Docker Sandboxes, brig and asb. With OpenShell and Vercel Sandbox the project is a copy, so your own files never change either way.

## Folders inside folders

A rule for a folder holds until a rule for something inside it says otherwise. So you can share a folder, hide a part of it, and share something in that part again. How deep that can go differs:

| | How deep it can go |
|---|---|
| **sandbox-runtime** on Linux, **Docker** | Any combination. Every one was tried, four levels deep. |
| **Podman**, **yolobox**, **Apple container** | Any combination, set up in the same way as Docker. Not tried. |
| **Agent Safehouse** | Any, except a writable folder in a read-only one that is itself in a writable one. Not tried. |
| **sandbox-runtime** on macOS | Two levels. Something opened again inside a closed part is left out, with a warning. Not tried. |
| **Fence** on Linux | A few. Inside a writable folder, only something directly in it can be closed. What is opened again inside a closed part cannot have closed parts of its own. |
| **nono** on Linux | Only more access going inwards, such as a writable folder in a read-only one. Nothing can be closed inside a shared folder. |
| **nono** on macOS | Hidden and shared, in any order. Nothing can be read-only inside a writable folder. Not tried. |
| **Docker Sandboxes** | A path can be read-only inside a writable folder. Nothing can be hidden inside a shared one. |
| The others | Nothing can be closed inside a shared folder. |

Where a sandbox would let the agent do more than the rules say, the environment does not start. Where it can only do less, it starts with a warning.

## What they do where no rule says anything

These are the differences Serebro points out when you [switch](../how-to/switch-agent-or-sandbox.md).

| | Files you did not list | Agent's home folder | Other running programs | Other devices on your network | Your project | Programs |
|---|---|---|---|---|---|---|
| **sandbox-runtime** | Readable, unless you choose **Hide them** | Its config folder is shared | Hidden on Linux | Blocked | Your files | Yours |
| **nono** | Hidden | Its config folder is shared | Visible | Blocked | Your files | Yours |
| **Fence** | Readable, unless you choose **Hide them** | Its config folder is shared | Hidden on Linux | Blocked | Your files | Yours |
| **Agent Safehouse** | Hidden, except the folders of common tools | Its config folder is shared | Not known | Reachable | Your files | Yours |
| **yolobox** | Hidden | Its own | Hidden | Reachable | Your files | The image's |
| **Docker, Podman, Apple container, asb** | Hidden | Its config folder is shared | Hidden | Reachable | Your files | The image's |
| **Docker Sandboxes, brig** | Hidden | Its own | Hidden | Not known | Your files | The image's |
| **microsandbox, smolvm** | Hidden | Its own | Hidden | Blocked | Your files | The image's |
| **OpenShell** | Hidden | Its own | Hidden | Not known | A copy | The image's |
| **Vercel Sandbox** | Hidden | Its own | Hidden | Blocked | A copy | The image's |

"Hidden" never includes system folders: programs could not start without them. "Not known" means the vendor's documentation does not say. With the network off or limited to a list of websites, other devices are blocked too.

## Credential managers

Three are built in. Masking keeps the real key away from the agent. Looking up means the key is not saved in Serebro. You can use a different one for each.

| | Varlock | fnox | SecretSpec |
|---|---|---|---|
| **Masks keys** | Yes | Yes | No |
| **Looks keys up** | Yes | Yes | Yes |
| **Fills a key in** | Where the placeholder is | In the usual headers and those you name | – |
| **Blocks a website that `*.example.com` allows** | Yes | No. The environment will not start | – |
| **`*.example.com` also allows `a.b.example.com`** | Yes | No | – |
| **Connects through your network's proxy** | Yes | No | – |
| **Refuses private addresses, for an allowed website too** | No | Yes, unless you list them | – |
| **Program** | `varlock` | `fnox` | `secretspec` |

Looking up works with every sandbox except Vercel Sandbox, which needs the keys before the agent starts, and asb, which cannot be given keys. How masking works depends on the sandbox:

| Sandbox | Who limits websites | Run with Varlock and fnox |
|---|---|---|
| **sandbox-runtime, nono** | The sandbox | Yes, on Linux |
| **Fence, Docker, Podman, yolobox** | The manager, as the agent's only connection | Yes, on Linux. Podman as root |
| **smolvm** | The manager, as the agent's only connection | Only the connection, with a container in place of the virtual machine |
| **Agent Safehouse** | The manager, as the agent's only connection | No |

Where the manager limits the websites:

- The network must be **Only these websites** or **Off**. **Any website** is refused.
- Published ports are not opened, because the sandbox has no network of its own.
- Docker, Podman and yolobox get two small helper containers (`alpine/socat`) for each run. They are removed when it ends.
- Docker with gVisor or Kata as its runtime cannot be paired.

These cannot be paired with one:

| Sandbox | Why |
|---|---|
| **microsandbox, Docker Sandboxes** | They mask keys themselves |
| **Apple container, asb, brig, OpenShell** | Serebro has no way to make it the only connection |
| **Vercel Sandbox** | It runs elsewhere and cannot reach a program on your machine |

See [Who handles the keys](../explanation/safety-model.md#who-handles-the-keys).

## How far each was tested

| Level | Sandboxes | What it means |
|---|---|---|
| **Run** | sandbox-runtime, nono, Docker | The checks and Claude Code were run in it, on Linux. |
| **Run** | Fence, Podman (as root), yolobox | The checks and a small test program in place of the agent were run in it, on Linux. |
| **Config** | microsandbox | Its own tool accepted the settings Serebro writes. No agent has been run in it. |
| **Docs** | All others | Written from the vendor's documentation. Not run yet. |

With anything but the first group, open **What it runs** on the environment page and read the commands before you use it.

## What works where

| | Browser chats | Run checks | Import its config |
|---|---|---|---|
| **sandbox-runtime** | Yes | Yes | Yes |
| **nono** | Yes | Yes | Yes |
| **Fence** | Yes | Yes | Yes |
| **Docker, Podman, Apple container, yolobox, smolvm, Agent Safehouse** | No | Yes | No |
| **microsandbox** | No | Yes | Yes |
| **brig, OpenShell, Vercel Sandbox** | No | No | Yes |
| **Docker Sandboxes, asb** | No | No | No |

All of them can be [started from a terminal](../how-to/launch-from-a-terminal.md).

## What each needs

| Sandbox | Needs |
|---|---|
| **sandbox-runtime** | Linux: `bubblewrap`, `socat`, `ripgrep`, and a machine that lets bubblewrap start. macOS: `ripgrep`. |
| **nono** | The `nono` program. On Linux, version 5.13 or newer with Landlock. |
| **Fence** | The [`fence`](https://github.com/fencesandbox/fence) program. Linux also: `bubblewrap`, `socat`, and a machine that lets bubblewrap start. |
| **Agent Safehouse** | macOS and [`safehouse`](https://agent-safehouse.dev) |
| **Docker** | [Docker](https://docs.docker.com/get-started/get-docker/), running |
| **Podman** | [Podman](https://podman.io/docs/installation) |
| **Apple container** | A Mac with Apple silicon and macOS 26 |
| **yolobox** | [yolobox](https://github.com/finbarr/yolobox) and Docker, running |
| **smolvm** | [smolvm](https://github.com/smol-machines/smolvm), and hardware virtualization. Docker as well, unless you name an image that has the agent and Node.js. |
| **Docker Sandboxes** | [`sbx`](https://docs.docker.com/ai/sandboxes/). Run `sbx login` once. |
| **microsandbox** | `npm install -g microsandbox`, and hardware virtualization. Docker as well, unless you name an image that has the agent. |
| **brig** | [brig](https://github.com/brig-sh/brig) |
| **OpenShell** | [OpenShell](https://github.com/NVIDIA/OpenShell) and a running gateway |
| **asb** | [asb](https://github.com/ashishb/amazing-sandbox), with Docker or Podman |
| **Vercel Sandbox** | `npm install -g sandbox`, and a Vercel account. Run `sandbox login` once. |

On Windows, run Serebro in WSL2.

## Quirks worth knowing

### Fence

- **Any website** is refused. Fence would then share your machine's own network, `localhost` included.
- On Linux only paths that exist at the start can be protected. A hidden or protected path must be directly inside the folder the agent may write. Deeper down, the agent could rename the folder around it.
- It does not stop the agent from using Unix sockets on Linux. Serebro hides `/run`, where Docker and other services keep theirs. Hide any you keep elsewhere.
- It does not use your network's proxy, except together with Varlock.
- It refuses some commands of its own accord, such as `shutdown`. You can turn that off in the **Sandbox** section.

### Agent Safehouse

- It always lets the agent write the folders of common tools, such as `~/.npm` and `~/.cargo`. Add them to the hidden paths if you do not want that.

### yolobox

- All its containers share one home folder, also between projects.
- A `.yolobox.toml` in your project is ignored on purpose: the agent could write one that gives it your whole disk.
- It has Claude Code, Codex, Gemini CLI, OpenCode, GitHub Copilot CLI and Pi. For another agent, name an image based on it.
- The agent runs as the owner of the project folder, and may become root inside the container. Files it makes with `sudo` belong to root.

### smolvm

- It shares folders only, not single files.
- Without a credential manager it has no list of blocked websites.

### Docker, Podman and Apple container

- The agent comes from an image, so tools installed on your machine are not there. See [Run an agent in Docker](../how-to/run-in-docker.md).
- Only files that exist at the start can be hidden or protected.
- With the network open, the agent can also reach other devices on your network. With Docker Desktop on a Mac it can reach services on your machine too, including Serebro.

### Docker Sandboxes

- To limit websites, your machine-wide `sbx` policy must be deny-all. Set it once with `sbx policy init deny-all`, then tick **My machine-wide policy is deny-all**.
- Allowed websites are only ever added. To take one back, remove the sandbox first. The **Launch** box shows the command.
- It has its own copies of the agents: Claude Code, Codex, OpenCode, GitHub Copilot CLI and Droid.

### microsandbox

- To check website names it opens HTTPS connections with its own certificate. Tools that insist on a specific certificate will refuse.

### brig

- Only the project folder is shared.
- After changing a network rule, run `brig stop`.
- It includes Claude Code, Codex, Gemini CLI, Grok Build, OpenCode and Pi.

### OpenShell and Vercel Sandbox

- Both work on a **copy** of your project. Your files change only when you bring the result back.
- Vercel uploads the whole project, including files git ignores, and charges for running time.

### asb

- It always shares `~/.config` and the settings folders of several agents, including logins of other tools.
- It cannot be given keys. Log the agent in outside the sandbox first.

## sandbox-runtime and nono in detail

| | sandbox-runtime | nono |
|---|---|---|
| **Reading files** | Everything is readable except hidden paths. With **Hide them**, the same as nono (run on Linux, not yet on macOS). | Only system folders, the workspace and paths you grant are readable. Your home folder is hidden by default. |
| **Network** | Always a list of websites, or off | The same |
| **Policy files** | Yes | No. The form turns them off. |
| **Allow local ports** | Yes | Linux only, where user namespaces are available. Blocked on macOS. |
| **Writable folders that do not exist yet** | The agent can create them | The agent cannot. Serebro creates the agent's own folders and warns about the rest. |
| **Other running programs** | Hidden | Visible: names and command lines. Their environment variables too, if Serebro runs as root. |
| **Services on this machine's localhost** | Not reachable on Linux | Not reachable |
| **Unix sockets** (Docker, ssh-agent) | Blocked | Blocked on Linux for sockets with a file path. Abstract sockets are only blocked on Linux 6.12 or newer. |
| **Shared memory (`/dev/shm`)** | A private one per sandbox | Not available. Some tools fail, for example Python `multiprocessing` and pytest-xdist. |
| **Changing permissions (`chmod`) on your files outside the workspace** | Blocked | Not blocked. Changing content, deleting and renaming are blocked. |

## How Automatic chooses

1. sandbox-runtime, if its tools are installed and bubblewrap can start a full sandbox.
2. Otherwise nono, if it is installed.
3. If neither can run, the environment is blocked and the panel lists what to install.

Automatic never picks any of the others. On the **Sandboxes** page, the one it uses is tagged **used by Automatic**.

## Not supported

The **Not supported yet** box on the **Sandboxes** page lists other known sandboxes and why Serebro does not set them up. A [plugin](../how-to/write-a-plugin.md) can add one.
