# Add a sandbox or agent with a plugin

A plugin teaches Serebro about a sandbox or agent it does not know. It is one JavaScript file.

> A plugin runs inside Serebro with full access to your machine and your stored keys. Only use ones you wrote or have read.

## Install one

1. Open **Sandboxes** and find the **Plugins** box. It shows the plugin folder, which is `plugins` in the [data folder](../reference/server-settings.md#where-data-is-kept).
2. Create that folder if it is missing, and put the `.mjs` file in it.
3. Restart Serebro.

The box now lists the plugin and what it adds. If a plugin has a mistake, the box shows the error and everything else keeps working. A plugin cannot replace a built-in sandbox or agent.

## Write one

Start from the example, which adds one of each:

```bash
mkdir -p .serebro/plugins
```

```bash
cp examples/plugins/my-tools.mjs .serebro/plugins/
```

**For an agent**, say which command starts it, which folders it writes, and which websites and key it needs. Its `args` function turns the model and approval choice into command-line flags.

**For a sandbox**, there are three parts that matter:

- `capabilities` says what it can do. Anything you leave out counts as "no".
- `checks` says whether it is installed.
- `compile` receives the rules and returns the settings files and the command to run.

`compile` must list every rule the sandbox cannot enforce under `unenforceable`. Serebro then refuses to start the environment and shows your message. If you leave a rule out of that list, the panel will claim a protection that is not there.

Every field is described in [`src/lib/server/plugins/api.ts`](../../src/lib/server/plugins/api.ts). The built-in [sandboxes](../../src/lib/server/sandboxes) and [agents](../../src/lib/server/harnesses/definitions.ts) use the same interface, so they are good examples too.

## Check your work

Create an environment with it and look at the panel. On the environment page, open **What it runs** and read the commands before you run them.

## Remove one

Delete the file and restart. Environments that used it stay, but cannot start until you pick something else.
