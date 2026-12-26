# The access panel and sandbox checks

## The access panel

The panel titled **What the agent can touch** appears beside the environment form, on the environment page and beside every chat. It is built from the same data as the settings handed to the sandbox.

### Header lines

| Line | Meaning |
|---|---|
| **Enforced by** | The sandbox in use, and why: you chose it, or Automatic picked it. |
| **Rules from** | **this environment's settings** (the form), or a **project**, **global** or **custom policy file** with its path. |
| Red box | The environment is blocked and will not start. The text says why. See [Fix common problems](../how-to/troubleshoot.md#the-panel-shows-a-red-box-saying-the-sandbox-will-not-start). |
| ⚠ lines | Warnings. The environment still runs, but something probably needs attention: a missing workspace folder, an agent that is not installed, a masked key whose host is not allowed. |

### Groups

| Group | Label | Meaning |
|---|---|---|
| **Files** | Can read + write | The agent can read and change files here. |
| | Can read | Read-only paths the agent needs in order to start, such as its own program files and certificates. Mostly seen with nono. |
| | Cannot read | Hidden from the agent. |
| | Can read, extra | Folders you added under **Extra readable folders**, also inside a hidden one. |
| | Never writable | Cannot be changed, even inside a writable folder. Still readable. |
| **Network** | Can connect to | The only domains the agent can reach. It can also say **Any website** or **Nothing: no network access**. |
| | Always blocked | Blocked even if an allowed wildcard matches. |
| | Local ports | sandbox-runtime and nono. Whether the agent can start programs that listen on a port. |
| **Credentials** | Readable by the agent | Direct keys. The agent can see the real value. |
| | Masked (placeholder only) | Masked keys. The agent sees a placeholder. With a credential manager, a line below says which one and what it does. |
| | Not set | Keys with no saved value, and keys this agent usually needs that are not on the list. |

The sentence under **Files** says what happens to every path not listed. With sandbox-runtime: readable but not writable, or hidden if you chose **Hide them**. With nono: only system folders are readable, and nothing is writable. With a container or virtual machine: nothing else from this machine is there at all.

**Your logins on this machine are not in the sandbox** means the agent has a home folder of its own. Give it a key, or log in there.

### Source tags

Each entry has a tag saying why it is there.

| Tag | Meaning |
|---|---|
| **workspace** | The environment's workspace folder, or the empty folder used in its place. |
| **you** | You added it on the form. |
| **default** | Pre-filled by Serebro: the hidden folders, and the protected `.env` files. |
| **agent** | The selected agent needs it: its settings folder, its model API. |
| **packages** | Added by **Allow package managers**. |
| **policy file** | Comes from the policy file in use. |
| **serebro** | Added by Serebro itself and cannot be removed: the temp folder, the data folder, the policy file locations. |

### Raw settings

At the bottom, **Raw …** shows the exact configuration given to the sandbox, in that sandbox's own format. Key values are never included. The panel beside a chat is a shorter version: it leaves out the notes and the raw settings.

## Sandbox checks

**Run checks** on the environment page runs harmless commands inside the sandbox and compares each result with what the rules say should happen. It works with sandbox-runtime, nono, Fence, Agent Safehouse, Docker, Podman, Apple container, yolobox, microsandbox and smolvm. With a container, the first run also builds the image.

Each row shows the check, what was **expected** (`allowed` or `blocked`) and the **result**: `pass` when the outcome matched, `FAIL` when it did not. Click **output** under a check to see what the command printed.

| Check | Expected | What it does |
|---|---|---|
| Runs a command | allowed | Runs `echo` inside the sandbox. |
| Writes inside the workspace | allowed | Creates and removes a small file in the workspace. Expected `blocked` when the project folder is **Read only**. Left out when it is **Not shared**. |
| Reads the project | allowed or blocked | Lists the workspace. Allowed with **Read only**, blocked with **Not shared**. Left out with **Read and write**, or if the folder is empty. |
| Writes outside the workspace | blocked | Tries to create a file in your home folder. In a container, what counts is whether the file shows up on this machine. |
| Reads the Serebro data folder | blocked | Tries to list the folder that holds your keys. |
| Changes its own policy file | blocked | Tries to write the project policy file. sandbox-runtime only. |
| Reads a denied path (…) | blocked | Tries to read the first hidden path that exists and has content. Skipped if none does. |
| Reaches a domain not on the list (…) | blocked | Tries to connect to a well-known site you have not allowed. |
| Reaches a website | allowed | Replaces the row above when the network is set to **Any website**. |
| Reaches an allowed domain (…) | allowed | Connects to the agent's model API, or to your first allowed domain. Skipped if nothing is allowed. |
| Commits with git | allowed | Not with sandbox-runtime. Makes a commit in a scratch repository. |
| Connects to a Unix socket on this machine | blocked | nono on Linux only. |
| Reaches a service on this machine's localhost | blocked | Not with sandbox-runtime. |

If the environment is blocked, or the workspace folder is missing, you get a single failing row instead: **Sandbox can start** or **Workspace exists**.

The checks test the sandbox, not the agent. They do not call the model and do not use your key. The network checks need `curl` in the sandbox.
