# Import rules you already have

If you already use one of these sandboxes, Serebro can fill in a new environment from its config file.

| Sandbox | File |
|---|---|
| sandbox-runtime | `.srt-settings.json` |
| nono | A profile (JSON) |
| microsandbox | A Sandboxfile (YAML) |
| brig | A policy (YAML) |
| OpenShell | A policy (YAML) |
| Vercel Sandbox | A network policy (JSON) |

1. Click **+ New environment**.
2. Fill in the name, workspace and agent.
3. Open **Import rules** and choose the kind of file.
4. Paste the file's content and click **Fill in the form**.
5. Read the message that appears. It lists every setting that was **not imported** because Serebro has nothing like it.
6. Go through **Files** and **Network access**, and check the panel on the right.
7. Click **Add environment**.

The import replaces the rules on the form, including the pre-filled hidden folders, and picks the sandbox the file came from. It does not add the agent's model API: if your file does not list it, tick **Allow …'s model API** under **Network access**. Keys are not imported. Add their values under **Credentials**.

Sandboxes do not agree on files that no rule mentions, so the import fills that in too, under **Files you do not list**. A nono profile becomes **Hide them**. A sandbox-runtime file becomes **Let the agent read them**, unless it hides `/`.

You can then [switch to a different sandbox](switch-agent-or-sandbox.md) to move the same rules there. Serebro lists what will be different.

This makes a copy. Later changes to the file do not reach Serebro. To keep using a sandbox-runtime file as it is, see [Use your own policy file](use-a-policy-file.md).
