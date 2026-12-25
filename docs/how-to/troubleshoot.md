# Fix common problems

Find the message or symptom you are seeing.

- [The home page says "No sandbox can run on this machine yet"](#the-home-page-says-no-sandbox-can-run-on-this-machine-yet)
- [The panel shows a red box saying the sandbox "will not start"](#the-panel-shows-a-red-box-saying-the-sandbox-will-not-start)
- [A sandbox check says FAIL](#a-sandbox-check-says-fail)
- [launch.sh stops with a message](#launchsh-stops-with-a-message)
- [The agent asks me to log in](#the-agent-asks-me-to-log-in)
- [New chat is greyed out](#new-chat-is-greyed-out)
- [The chat shows "Run failed"](#the-chat-shows-run-failed)
- [The agent says a command was blocked](#the-agent-says-a-command-was-blocked)
- [The agent stopped part-way through](#the-agent-stopped-part-way-through)
- [The agent's tag says "not installed"](#the-agents-tag-says-not-installed)
- [Saving the environment shows an error](#saving-the-environment-shows-an-error)
- [I cannot open Serebro from another machine](#i-cannot-open-serebro-from-another-machine)

## The home page says "No sandbox can run on this machine yet"

None of the sandboxes Serebro supports is installed and working.

1. Click **see all sandboxes**, or **Sandboxes** at the top.
2. Pick one. Its card lists each missing tool with the command that installs it. [Choose a sandbox](choose-a-sandbox.md) can help.
3. Run the commands and refresh the page.

If **bubblewrap can start a sandbox** still fails after installing, your machine (often a container) does not allow what bubblewrap needs. [Use nono instead](use-nono.md).

## The panel shows a red box saying the sandbox "will not start"

The environment is blocked. Serebro blocks an environment when it cannot enforce a rule exactly as written. It never drops the rule and carries on. The box gives the reason:

| The box says | Do this |
|---|---|
| **… cannot run on this machine** | The sandbox chosen for this environment is missing tools. The box lists the fix for each. Install them, or click **Edit** and pick another sandbox. |
| **Policy file … is invalid** | Open the **Policy file** box on the environment page. It lists each error. Fix the file and click **Validate & save**. |
| **File not found** for a policy file | The environment is set to **Custom file** and the file is missing. Create it, fix the path, or set **Policy file** to **Auto** or **Off**. |
| **Policy files are sandbox-runtime files and … cannot use them** | Click **Edit** and set **Policy file** to **Off**, or pick **sandbox-runtime**. |
| **… cannot enforce this rule** | The box names the rule. Remove it, or pick a sandbox tagged **can enforce this**. For nono, see [Adjust the environment for nono](use-nono.md#adjust-the-environment-for-nono). |
| **nono refuses this environment** | nono itself rejected the settings, and its message follows. The usual cause is **Allow local ports** on a machine without user namespaces: untick it. |
| Something about a **path that is too long** for the temp folder | On Linux, sandbox-runtime needs a short path. This happens when your home folder's path is very long. Use another sandbox. |

## A sandbox check says FAIL

Click **output** under the check's name to see what the command printed.

| Check | Likely cause |
|---|---|
| **Sandbox can start** | The environment is blocked. See the section above. |
| **Workspace exists** | The workspace folder is missing. Create it or fix the path under **Edit**. |
| **Runs a command** | The sandbox tools are installed but cannot start. Click **output** for the reason, and check the **Sandboxes** page. With a container, the first run builds an image: the output shows if that failed. |
| **Writes inside the workspace** | You do not have write permission on the workspace folder yourself, or a policy file leaves `"."` out of `allowWrite`. |
| **Reaches an allowed domain** | Your machine has no internet access, or it needs a company proxy. Start Serebro with `HTTPS_PROXY` set to your proxy's address. |
| **Reaches a domain not on the list** | The network rules allow more than you meant. Look for a broad wildcard under **Can connect to**. |
| Any check expected **blocked** that was **allowed** | Do not use the environment until this is understood. Open **Raw … settings** at the bottom of the panel, and report it as a bug with that output. |

## launch.sh stops with a message

| What happens | Do this |
|---|---|
| **Prepare the sandbox again in Serebro first** | A file one of your rules is about has appeared since the script was made. Open the environment and click **Prepare again**. |
| "No such file or directory" for `launch.sh` itself | The environment can no longer start, so Serebro removed the script. Open the environment page: the panel says why. |
| The agent's name with "not found" | See [below](#the-agents-tag-says-not-installed). In a container with your own **Image**, the agent must be in that image. |

## The agent asks me to log in

The agent has no key and cannot see a login.

- Add its key under [Credentials](manage-credentials.md), then start it again.
- With a container on a Mac, a login kept in the macOS keychain does not carry over. Use a key.
- Some sandboxes give the agent a home folder of its own. The panel then says **Your logins on this machine are not in the sandbox**. Use a key, or log in inside the sandbox.

## New chat is greyed out

The text next to the button says why. Browser chats work with sandbox-runtime and nono, and with five of the agents: see [What each agent supports](../reference/agents.md#what-each-agent-supports). Everything else can be [started from a terminal](launch-from-a-terminal.md).

## The chat shows "Run failed"

The agent did not start, or it stopped with an error. Check three things, in this order:

1. **Is the agent installed?** Open the environment page. The tag next to the agent's name must say **installed**. If not, see [below](#the-agents-tag-says-not-installed).
2. **Is its key set?** In the panel, the **Not set** group under **Credentials** must be empty. If the agent's key is listed there, [add it](manage-credentials.md). If the key is set but wrong or expired, the error usually mentions `401` or "authentication".
3. **Can it reach its model?** The agent's model API domain must be under **Can connect to**. Click **Run checks**: the **Reaches an allowed domain** row tests it.

If the message says the sandbox will not start, see [the section above](#the-panel-shows-a-red-box-saying-the-sandbox-will-not-start).

## The agent says a command was blocked

This is the sandbox working. Decide whether the agent should have that access, and if so:

- A network error (a `403` from the proxy, "could not resolve host", a timeout): [allow the domain](allow-network-access.md#allow-a-specific-website-or-api).
- "Read-only file system" or "Permission denied" when writing: [make the folder writable](control-file-access.md#let-the-agent-work-in-a-second-folder), or check the file is not under **Never writable**.
- "No such file" or an empty folder when reading something you know exists: the path is hidden, or it was never granted (every sandbox except sandbox-runtime needs that). See [Control which files the agent can use](control-file-access.md).
- An error when starting a server that listens on a port, with sandbox-runtime or nono: [allow local ports](allow-network-access.md#let-the-agent-run-a-dev-server).

Then send your message again.

## The agent stopped part-way through

This is about browser chats. Serebro stops a task that runs for more than 60 minutes, or that produces no output for 15 minutes. The chat says which limit was reached.

Send a message asking the agent to continue. It keeps its memory of the conversation.

To change the limits, see [Server settings and data](../reference/server-settings.md).

## The agent's tag says "not installed"

This matters for sandbox-runtime and nono. Other sandboxes bring their own copy of the agent.

Serebro looks for the agent's program on the `PATH` of the terminal that started the server.

1. Install the program. The command is on the **Agents** page, and in [Supported agents](../reference/agents.md).
2. If it is installed but still not found, stop Serebro, open a new terminal where the program runs when you type its name, and start Serebro from there.

## Saving the environment shows an error

| Message | Fix |
|---|---|
| **Name is required** | Fill in **Name**. |
| **Workspace must be an absolute path (or start with ~)** | Use a full path such as `/home/you/code/app` or `~/code/app`. Relative paths are not accepted. |
| **"…" is not a valid environment variable name** | A credential name may contain only letters, digits and underscores, and cannot start with a digit. |
| **Enter the path of the custom policy file** | You chose **Custom file** but left the path empty. |

## I cannot open Serebro from another machine

This is deliberate. Serebro has no login, so by default it only answers requests from the machine it runs on. To put it behind a proxy that handles login, see [Server settings and data](../reference/server-settings.md#reaching-serebro-from-another-machine).
