# Start an agent from your terminal

Set the rules in the browser, then work with the agent in your own terminal, with its full interface. This works with every sandbox and every agent.

## Prepare and run

1. Open the environment page.
2. In **Launch from a terminal**, click **Prepare**. Serebro writes the sandbox's settings and a script called `launch.sh`.
3. Click **Copy** next to the path, paste it into any terminal on this machine, and press Enter.

The script loads your keys, does the sandbox's own setup, goes to the workspace and starts the agent. The path stays the same, so you can make a shortcut for it:

```bash
alias demo=/path/to/.serebro/sandboxes/1a2b3c4d/launch.sh
```

Anything you type after the script goes to the agent. For example, to continue the last Claude Code conversation:

```bash
/path/to/.serebro/sandboxes/1a2b3c4d/launch.sh --continue
```

## Choose when the agent asks

By default the agent never stops to ask, because the sandbox is the limit. To change that, click **Edit** and set **From a terminal, the agent should**:

| Choice | What it does |
|---|---|
| **Ask before editing or running anything** | You approve each step. |
| **Edit freely, ask before running commands** | You approve commands only. |
| **Never ask: the sandbox is the limit** | No approvals. |

Not every agent has all three. If yours lacks the one you pick, the panel says what it will do instead. See [Supported agents](../reference/agents.md#what-each-agent-supports). Browser chats always use "never ask".

## After you change the rules

If you have prepared an environment once, saving a change on its form rewrites the script for you. An agent that is already running keeps its old rules until you start it again.

Click **Prepare again** when the box says **Something changed since this was prepared**. This happens, for example, after you edit a policy file in your own editor.

If a change means the environment may no longer start, Serebro removes the script, so an older and looser version cannot be run by mistake.

## See exactly what it does

Open **What it runs** to see each step as a separate command, and **Files it uses** to see the generated files. This is worth doing before you use a sandbox [Serebro has not been tested with](../reference/sandboxes.md#how-far-each-was-tested).

Your keys are in `env.sh`, next to the script. Only your user account can read it, and the page never shows its contents. Do not copy or commit that file.

## Get your files back from a copy

OpenShell and Vercel Sandbox work on a copy of your project. Your own files do not change until you bring the result back. The box shows the command for that.
