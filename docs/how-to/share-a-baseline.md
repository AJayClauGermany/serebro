# Share one set of rules with a baseline

A baseline is one small file that says how much an agent may do, for any agent and any sandbox. This guide shows how to make one, send it to other people and use one you were sent.

Use it when several people should start from the same rules, or when you want all your own environments to.

With a baseline in place:

- New environments start from it.
- Each environment shows where it gives the agent more, or less.
- What the file does not mention is locked down.

The file holds the names of keys, never their values, so it is safe to send.

> A baseline does not stop anyone. An environment that goes beyond it still starts, and the difference is shown. To see what is enforced, look at the [access panel](../reference/access-panel.md).

## Make one

1. Open **Baseline**. Without a file yet, the editor shows one with everything closed.
2. Choose a level for each area:

   | Area | Levels |
   |---|---|
   | **Project files** | No access, Read, Read and write |
   | **Network** | Off, On |
   | **Credentials** | Nothing, Masked, Full value |

3. Add exceptions in the text, such as one website or one key. **Exceptions you can add** lists them. For example:

   ```toml
   version = 1
   name = "Acme"

   [files]
   access = "read-write"

   [files.paths]
   ".env" = "read"

   [network]
   access = "off"
   modelApi = true
   allow = ["registry.npmjs.org"]

   [credentials]
   access = "masked"
   ```

4. Click **Check & save**. A misspelled setting is refused, with its name.

With everything closed, an agent cannot reach its model. Most teams want at least `modelApi = true`.

**Sandboxes** on the same page then shows which ones can enforce the file, and why others cannot.

## Allow a folder, but not everything in it

Under `[files.paths]`, a path holds until a path inside it says otherwise. So you can share a folder, close a part of it, and open something in that part again, as deep as you like:

```toml
[files.paths."~/work"]
"." = "read"                   # ~/work itself
clients = "none"               # but not this folder
"clients/acme" = "read-write"  # except this one in it
```

Always put a path in quotes when it has a dot, a slash or a `~`.

Not every sandbox can do this. After saving, look at **Sandboxes** on the same page. [How deep each one can go](../reference/sandboxes.md#folders-inside-folders) has the details.

## Make one from an environment you already have

1. Open the environment and click **Make a baseline from this**.
2. Read the draft. If something has no place in a baseline, the page says what was left out.
3. Check the paths. Ones in the project or your home folder work for everybody. Others may exist only on your machine.
4. Click **Check & save**.

## Share it

Click **Download** and send the file, or keep it in a repository.

To set up many machines, copy the file to `baseline.toml` in each [data folder](../reference/server-settings.md#where-data-is-kept). Serebro reads it again each time, so no restart is needed.

## Use one you were sent

1. Open **Baseline** and click **Open a file**.
2. Read it, then click **Check & save**. It replaces the one you had.

Your environments stay as they are. The **Environments** box shows which are **within** the baseline and which go **beyond** it.

## Bring an environment back to the baseline

1. Open the environment and click **Edit**.
2. The box above the access panel lists the differences. Click a button there, such as **Do not allow it**, to undo one.
3. Save.

Going beyond the baseline is not wrong. A strict baseline is where you start, and each environment adds what its work needs.

## Stop using it

Click **Remove** on the **Baseline** page. Your environments stay as they are, and new ones start with Serebro's own defaults again.

## See also

- [The baseline file](../reference/baseline-file.md): every setting.
- [Use your own policy file](use-a-policy-file.md): rules for one project, enforced by sandbox-runtime.
