# The baseline file

The rules new environments start from, and existing ones are compared with. To make or share one, see [Share one set of rules with a baseline](../how-to/share-a-baseline.md).

It is `baseline.json` in the [data folder](server-settings.md#where-data-is-kept). It is JSON, without comments.

```json
{
  "version": 1,
  "name": "Acme",
  "files": {
    "access": "read-write",
    "elsewhere": "none",
    "write": ["~/code/shared-lib"],
    "read": ["~/Documents/specs"],
    "hide": ["secrets"],
    "protect": [".env"]
  },
  "network": {
    "access": "off",
    "allow": ["registry.npmjs.org"],
    "modelApi": true
  },
  "credentials": {
    "access": "masked",
    "keys": [{ "name": "NPM_TOKEN", "access": "masked", "hosts": ["registry.npmjs.org"] }]
  }
}
```

Only `version` is required. Anything left out has the default below, which is always the closed one. A setting Serebro does not know is an error, so a misspelled rule cannot go missing.

## Top level

| Setting | Meaning |
|---|---|
| `version` | Always `1`. |
| `name` | A label, shown where the baseline is used. |
| `$schema` | Accepted and ignored. |

## `files`

| Setting | Default | Meaning |
|---|---|---|
| `access` | `"none"` | The project folder: `"none"`, `"read"` or `"read-write"`. |
| `elsewhere` | `"none"` | Files outside the project that no list mentions: `"none"` or `"read"`. With `"read"`, new environments also hide the usual places for logins, such as `~/.ssh`. |
| `write` | `[]` | More folders the agent can read and write. |
| `read` | `[]` | More paths the agent can read. |
| `hide` | `[]` | Paths the agent cannot read, also inside a shared folder. |
| `protect` | `[]` | Paths the agent cannot change, also inside a writable folder. |

A path is absolute, starts with `~/`, or is inside the project. It cannot contain `..`.

## `network`

| Setting | Default | Meaning |
|---|---|---|
| `access` | `"off"` | `"off"`: only what the settings below allow. `"on"`: any website. |
| `allow` | `[]` | Websites the agent can reach, such as `api.example.com` or `*.example.com`. Without `https://`. |
| `block` | `[]` | Websites that stay blocked. |
| `modelApi` | `false` | Allow the websites the chosen agent needs for its model. |
| `packages` | `false` | Allow the [package managers](environment-settings.md#network-access). |
| `localPorts` | `false` | Let the agent start programs that listen on a port. |

## `credentials`

| Setting | Default | Meaning |
|---|---|---|
| `access` | `"none"` | The most the agent may get of a key that `keys` does not name. |
| `keys` | `[]` | Keys with a level of their own. New environments get a row for each, without a value. |

| Level | The agent gets |
|---|---|
| `"none"` | Nothing. |
| `"masked"` | A placeholder. The real value is filled in on the way out. |
| `"full"` | The real value. |

Each entry in `keys` has a `name` (the environment variable), an `access` level, and optionally `hosts`: the websites a masked key may be sent to.

The value of a key is never in this file.

## How it is used

| Where | What happens |
|---|---|
| **New environment** | The form starts from the baseline, and **Policy file** starts as **Off**. |
| **Edit** and the environment page | Shows each difference as **agent can do more** or **agent can do less**. |
| **Baseline** page | Shows which environments go beyond it, and which sandboxes can enforce it. |

- Without a file, new environments start with [Serebro's defaults](environment-settings.md) and nothing is compared.
- If the file has a mistake, new environments start with everything closed, and the page says what is wrong.
- Differences never stop an environment. A rule its sandbox cannot enforce does, as [always](../explanation/safety-model.md#when-a-rule-cannot-be-enforced-nothing-runs).
- With most sandboxes the agent keeps its own settings folder, and any login saved there, whatever `credentials` says. It cannot run without it. The comparison mentions it.
- The agent, model, sandbox and credential manager are not part of a baseline.
