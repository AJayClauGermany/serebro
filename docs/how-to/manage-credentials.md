# Give the agent API keys

The agent starts with none of your machine's environment variables. Any key it needs, including the key for its own model, must be added to the environment.

You may not need a key if you have already logged in to the agent on this machine and the sandbox [uses your logins](../reference/sandboxes.md#what-each-can-enforce). The panel still lists the key under **Not set**, as a reminder.

These settings are in the **Credentials** section of the environment form. To get there, open the environment and click **Edit**, or click **Change access** from a chat.

## Add a key

1. Open **Credentials**.
2. Click **+ Add credential**.
3. In the first box, type the variable name the tool expects, for example `GITHUB_TOKEN`. Use letters, digits and underscores only.
4. In the second box, paste the value.
5. Leave the mode as **Direct**.
6. Click **Save changes**.

The key appears in the panel under **Readable by the agent**. Inside the sandbox it is an ordinary environment variable.

A key on its own is often not enough: the agent also needs to reach the service. Add the service's domain as described in [Give the agent network access](allow-network-access.md).

For the key each agent needs for its own model, see [Supported agents](../reference/agents.md).

## Replace a key

1. Open **Credentials**.
2. Paste the new value into the row's value box. The box shows `saved …` followed by the last four characters of the current value, so you can tell which key is stored.
3. Save.

Leaving the box empty keeps the saved value. Serebro never shows a saved value again.

## Remove a key

1. Open **Credentials**.
2. Click **✕** at the end of the row.
3. Save.

## Keep a key out of the agent's sight (masked)

A **direct** key can be read by the agent, which means it can end up in the chat or in a file the agent writes. A **masked** key cannot: the agent sees a placeholder, and the sandbox, or a credential manager in front of it, swaps in the real value only when a request goes to a host you name.

1. Open **Credentials**.
2. On the key's row, change **Direct** to **Masked**.
3. Under **Send the real value only to**, type the host that should receive the key, for example `api.github.com`, and click **+ Host**.
4. Make sure the same host is allowed under **Network access**. The panel warns you if it is not.
5. Save.

The key moves to **Masked (placeholder only)** in the panel.

Before relying on masking, know its limits:

- The sandbox can do it itself with sandbox-runtime, microsandbox and Docker Sandboxes. nono, Fence, Agent Safehouse, Docker, Podman, yolobox and smolvm need [Varlock or fnox](#let-a-credential-manager-mask-the-keys). With any other sandbox the environment will not start.
- It is experimental in sandbox-runtime and Docker Sandboxes.
- It works by having the sandbox read the agent's HTTPS traffic. Tools that insist on a specific certificate will refuse to connect.
- With sandbox-runtime, if you leave the host list empty, the real value is sent to every allowed domain. The other two need at least one host.

If a tool stops working after you mask its key, switch the key back to **Direct**.

## Let a credential manager mask the keys

[Varlock](https://varlock.dev/sandboxes/overview/) and [fnox](https://fnox.jdx.dev/guide/proxy) mask keys and leave files to the sandbox. Use one of them to:

- mask keys with a sandbox that cannot do that itself
- limit websites with Docker, Podman, yolobox or Agent Safehouse, which only know every website or none. This works without any key too.

Both work with **sandbox-runtime**, **nono**, **Fence**, **Agent Safehouse**, **Docker**, **Podman**, **yolobox** and **smolvm**. If you have neither yet, take Varlock: it fills a key in wherever a request holds the placeholder, can block single websites, and works behind a company proxy. fnox is stricter. [Credential managers](../reference/sandboxes.md#credential-managers) compares them.

1. Install it: `npm install -g varlock`, or `mise use -g fnox`, or as its website says. If it is not on your `PATH`, set [`SEREBRO_VARLOCK_BIN` or `SEREBRO_FNOX_BIN`](../reference/server-settings.md#environment-variables).
2. Open **Credentials** and choose it under **Who masks the keys**.
3. Set the key to **Masked** and name its hosts, as above. Without a key, skip this step.
4. Under **Network access**, choose **Only these websites**. With sandboxes other than sandbox-runtime and nono, **Any website** is refused.
5. Save, then click **Run checks**.

The credential proxies of both are new. Varlock also sends anonymous usage data, which `varlock telemetry disable` turns off.

## Look keys up instead of saving them

Serebro can get a key from your password manager, vault or keychain each time the agent starts, so it is never saved in Serebro. This does not depend on who masks the key, and works for direct keys too.

| Tool | Reads | Good to know |
|---|---|---|
| [SecretSpec](https://secretspec.dev) | `secretspec.toml` | Looks keys up, and does nothing else. You choose where they are kept (**Provider**) apart from the file. |
| [fnox](https://fnox.jdx.dev) | `fnox.toml` | Keys can be encrypted in the file itself. |
| [Varlock](https://varlock.dev) | `.env.schema` | |

1. Set the tool up and check that it prints your key, for example with `secretspec get NAME`, `fnox get NAME` or `varlock printenv NAME`.
2. Put its file in a folder the agent cannot write, for example `~/keys`. Serebro refuses one inside the workspace, and one that includes a file there: these tools follow the file outside the sandbox, so an agent that could edit it could get at your other secrets.
3. Open **Credentials** and choose the tool under **Keys you leave without a value**. Enter the path of the file.
4. Add a credential with the same name as in the file, and leave its value empty.
5. Set it to **Masked** if the agent should not see it.

Only the value comes from the file. The hosts that get a key are the ones on this form.

If the key cannot be found, the agent does not start and you see the tool's own message. Tools cannot ask you to log in at that point, so unlock the vault first. Serebro hides saved keys that turn up in a chat, but cannot do that for a direct key it looked up, because it never keeps the value.

## Check your work

The panel has a **Not set** group. A name listed there has no saved value and is not looked up, or is a key the agent usually needs that you have not added. Clear that group before you start, unless the agent uses a login instead.
