# Control which files the agent can use

This guide shows how to widen or narrow the agent's access to files.

All of these settings are in the **Files** section of the environment form. To get there, open the environment and click **Edit**, or click **Change access** from a chat. After each change, check the **Files** group in the panel on the right, then click **Save changes**.

The starting point, with the default sandbox (sandbox-runtime):

- The agent can **write** only in the workspace, its own settings folder and a private temp folder.
- The agent can **read** almost everything you can, except a pre-filled list of folders that usually hold logins.

Paths can be absolute (`/srv/data`) or start with `~/`. In **Never writable**, a path with neither is taken as inside the workspace.

> **With any other sandbox**, the agent can read only the folders you grant, and what comes with the system or image. You can have that with sandbox-runtime too: see [the next section](#choose-what-happens-to-files-you-do-not-list). Some cannot hide or protect a file inside the project. The tag next to each sandbox on the form shows whether it can enforce your rules. See [Sandboxes compared](../reference/sandboxes.md).

## Choose what the agent may do with the project

Under **The project folder**, pick one:

- **Read and write**: the agent can change your files. This is the default.
- **Read only**: for a review or a question about the code. The agent cannot leave changes behind.
- **Not shared**: the agent starts in an empty folder of its own and cannot see the project.

If your sandbox cannot do **Read only**, the panel says so and the environment does not start.

## Choose what happens to files you do not list

Under **Files you do not list**, pick one:

- **Whatever … does**: the sandbox's own habit. sandbox-runtime lets the agent read them, the others hide them.
- **Hide them**: the agent reads only system folders, the workspace, its own settings folder and what you list. The same in every sandbox.
- **Let the agent read them**: except what is under **Hidden**. Only sandbox-runtime can do this. The others still hide them and the panel says so.

**Hide them** is the safer choice. If a tool then cannot find something, add its folder under **Extra readable folders**.

## Let the agent work in a second folder

Use this when the task spans two projects, for example an app and a shared library.

1. Open **Files**.
2. Under **Extra writable folders**, type the folder path and click **+ Add**.
3. Save.

The folder appears under **Can read + write**, tagged **you**.

## Let the agent read a folder without changing it

With sandbox-runtime there is nothing to do, unless the folder is hidden or you chose **Hide them**: the agent can already read it.

Otherwise:

1. Open **Files**.
2. Under **Extra readable folders**, type the folder path and add it.
3. Save.

## Hide a folder from the agent

Use this for anything the agent has no reason to see: personal documents, other clients' code, password stores.

1. Open **Files**.
2. Under **Hidden (cannot read)**, type the path and click **+ Hide**.
3. Save.

The path appears under **Cannot read**. To the agent, a hidden folder looks empty or cannot be opened.

Keep the pre-filled entries (`~/.ssh`, `~/.aws` and the rest) unless you have a specific reason to remove one.

## Show one part of a hidden folder

1. Hide the outer folder as above, for example `~/Documents`.
2. Under **Extra readable folders**, add the inner path, for example `~/Documents/specs`.
3. Save.

You can go on like this: hide something in the inner folder, share something in that. The deepest rule decides. How far it goes depends on the sandbox: see [Folders inside folders](../reference/sandboxes.md#folders-inside-folders).

## Stop the agent changing a file in the workspace

Use this for files the agent may read but must not edit: lock files, migration history, CI configuration.

1. Open **Files**.
2. Under **Never writable**, type the path and click **+ Protect**. A relative path such as `.env` or `db/migrations` is taken as inside the workspace.
3. Save.

New environments start with `.env` and `.env.local` protected.

**Protected is not hidden.** The agent can still read a protected file. If the file holds secrets, also add it under **Hidden (cannot read)**, using its full path (for example `~/code/my-app/.env`).

## Check your work

Open the environment page and click **Run checks**. To test a specific path yourself, start a chat and ask the agent to read or change it, as you did in the [tutorial](../tutorials/first-sandboxed-agent.md#step-7-watch-the-sandbox-say-no).

## Things the agent can never do

Whatever you set, the agent cannot:

- read Serebro's own data folder, where your keys are stored
- change the sandbox's policy files, so it cannot rewrite its own rules
- with sandbox-runtime, change your shell startup files or `.git/hooks` in the workspace
- with Docker, Podman, Apple container and Docker Sandboxes, change `.git/hooks` in the workspace, if the folder exists

The ones Serebro adds itself show in the panel tagged **serebro**.
