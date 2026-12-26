# Use nono when sandbox-runtime cannot run

The default sandbox is sandbox-runtime. [nono](https://nono.sh) is one small program that does a similar job and works in places where sandbox-runtime cannot. To compare all sandboxes, see [Choose a sandbox](choose-a-sandbox.md).

Use nono when:

- sandbox-runtime is not under **Sandboxes ready** on the home page, and the fix on the **Sandboxes** page does not work
- **bubblewrap can start a sandbox** is listed there as missing, which is common inside Docker and other containers
- you cannot install `bubblewrap` or `socat`

## Install nono

Follow nono's [installation instructions](https://nono.sh/docs/cli/getting_started/installation). On macOS with Homebrew:

```bash
brew install nono
```

Refresh the Serebro home page. In the **System** box, **Sandboxes ready** should now include `nono`.

If you installed nono somewhere that is not on your `PATH`, tell Serebro where it is and restart the server:

```bash
SEREBRO_NONO_BIN=/path/to/nono pnpm dev
```

## Let Serebro pick it

You may not need to do anything else. Each environment's **Sandbox** setting defaults to **Automatic**, which uses sandbox-runtime when it works and nono when it does not. The line under **Automatic** in the **Sandbox** section names the one it picks on this machine.

## Pick it yourself

1. Open the environment and click **Edit**.
2. Open the **Sandbox** section and select **nono**.
3. Click **Save changes**.

The panel's first line now reads **Enforced by: nono**.

When you pick a sandbox by name, Serebro never swaps it for another one. If it cannot run, the environment does not start.

## Adjust the environment for nono

nono cannot enforce every rule sandbox-runtime can. Serebro does not quietly drop such a rule. It refuses to start the environment and shows the reason in a red box in the panel.

If you change an existing environment, the [list of differences](switch-agent-or-sandbox.md) offers a button for most of these. Otherwise check these five things:

1. **Never writable.** Remove entries that sit inside the workspace or another writable folder, such as `.env`. nono cannot protect a file inside a folder the agent may write. (If you never changed this list, Serebro empties it for you when you select nono.)
2. **Hidden (cannot read).** On Linux, remove entries that sit inside the workspace or another folder the agent may use.
3. **Credentials.** nono cannot mask keys. Switch any **Masked** credential to **Direct**, or let [Varlock or fnox](manage-credentials.md#let-a-credential-manager-mask-the-keys) mask them.
4. **Allow local ports.** On macOS, untick it.
5. **Network access.** nono needs a list of websites, or no network. **Any website** does not work with it.

Then expect two differences in how the agent behaves:

- **The agent sees far less of your machine.** With nono it can read only system folders, the workspace, and paths you grant. If it needs to read something elsewhere, such as a sibling project, add that path under **Extra readable folders** or **Extra writable folders**.
- **Writable folders must already exist.** Create any extra writable folder yourself before starting a chat. The panel warns you about ones that are missing.

The complete list of differences is in [Sandboxes compared](../reference/sandboxes.md).

## Check your work

Open the environment page and click **Run checks**. With nono the table has extra rows, including **Commits with git** and **Reaches a service on this machine's localhost**. All should pass.
