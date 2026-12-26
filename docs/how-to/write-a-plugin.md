# Add a sandbox, agent or credential manager with a plugin

A plugin teaches Serebro about a sandbox, agent or credential manager it does not know. It is one JavaScript file.

> A plugin runs inside Serebro with full access to your machine and your stored keys. Only use ones you wrote or have read.

## Install one

1. Open **Sandboxes** and find the **Plugins** box. It shows the plugin folder, which is `plugins` in the [data folder](../reference/server-settings.md#where-data-is-kept).
2. Create that folder if it is missing, and put the `.mjs` file in it.
3. Restart Serebro.

The box now lists the plugin and what it adds. If a plugin has a mistake, the box shows the error and everything else keeps working. A plugin cannot replace a built-in one.

## Write one

Start from the example, which adds one of each:

```bash
mkdir -p .serebro/plugins
```

```bash
cp examples/plugins/my-tools.mjs .serebro/plugins/
```

**For an agent**, say which command starts it, which folders it writes, and which websites and key it needs. Its `args` function turns the model and approval choice into command-line flags.

**For a sandbox**, there are four parts that matter:

- `capabilities` says what it can do. Anything you leave out counts as "no".
- `traits` says what it does where no rule says anything, for example whether files nobody listed are readable. Serebro compares these when someone switches sandbox. Leave out what you do not know: it is then shown as not known.
- `checks` says whether it is installed.
- `compile` receives the rules and returns the settings files and the command to run.

`compile` must list every rule the sandbox cannot enforce under `unenforceable`. Serebro then refuses to start the environment and shows your message. If you leave a rule out of that list, the panel will claim a protection that is not there.

If the sandbox can hide files that no rule mentions, say so with `capabilities.reads` and follow `spec.files.reads`.

If it can share the project folder without letting the agent change it, set `readOnlyProject: true`. The project is then in `spec.files.allowRead` and not in `spec.files.readWrite`. Without this, Serebro does not start an environment whose project is read-only.

To let it work with a credential manager, set `keyProxy` and follow `spec.keyProxy`:

- `'own-filter'` if it has a filtering proxy of its own that can pass allowed traffic on to another proxy.
- `'only-way-out'` if it can make the manager the agent's only connection. The manager then limits the websites too. Blocking everything else must not depend on the agent using the proxy settings.

**For a credential manager**, `compile` receives the keys, each with its hosts and the file its value is in, and returns the start of a command. Serebro puts that in front of the sandbox. It must give the sandbox placeholders and set `SEREBRO_KEY_PROXY`. It never receives a key's value.

One that can look keys up has a `source`. Its `compile` returns the shell commands that print the value of the variable named in `$1`. Refuse a settings file in one of the `writable` folders. A credential manager has `compile`, `source`, or both.

Every field is described in [`src/lib/server/plugins/api.ts`](../../src/lib/server/plugins/api.ts). The built-in [sandboxes](../../src/lib/server/sandboxes) and [agents](../../src/lib/server/harnesses/definitions.ts) use the same interface, so they are good examples too.

## Check your work

Create an environment with it and look at the panel. On the environment page, open **What it runs** and read the commands before you run them.

## Remove one

Delete the file and restart. Environments that used it stay, but cannot start until you pick something else.
