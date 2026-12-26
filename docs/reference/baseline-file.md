# The baseline file

The rules new environments start from, and existing ones are compared with. To make or share one, see [Share one set of rules with a baseline](../how-to/share-a-baseline.md).

It is `baseline.toml` in the [data folder](server-settings.md#where-data-is-kept), written in [TOML](https://toml.io).

```toml
version = 1
name = "Acme"

[files]
access = "read-write"
elsewhere = "none"

[files.paths]
".env" = "read"
secrets = "none"

[files.paths."~/work"]
"." = "read"
clients = "none"
"clients/acme" = "read-write"

[network]
access = "off"
allow = ["registry.npmjs.org"]
modelApi = true

[credentials]
access = "masked"

[credentials.keys]
OPENAI_API_KEY = "none"
NPM_TOKEN = { access = "masked", hosts = ["registry.npmjs.org"] }
```

Only `version` is required. Anything left out has the default below, which is always the closed one. A setting Serebro does not know is an error, so a misspelled rule cannot go missing.

The same settings can be written in JSON, in `baseline.json`. There can only be one of the two files. Saving on the **Baseline** page removes the other.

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
| `elsewhere` | `"none"` | Files outside the project that `paths` does not mention: `"none"` or `"read"`. With `"read"`, new environments also hide the usual places for logins, such as `~/.ssh`. |
| `paths` | empty | Paths with a level of their own. |

### `files.paths`

Each path is `"none"`, `"read"` or `"read-write"`. It is inside the project (`docs`), in the home folder (`"~/work"`) or absolute (`"/srv/data"`).

**The deepest path wins.** A level holds for everything in the folder, until a path inside it says otherwise. The order in the file does not matter.

These three mean the same:

```toml
[files.paths]
"~/work" = "read"
"~/work/clients" = "none"
```

```toml
[files.paths."~/work"]
"." = "read"
clients = "none"
```

```toml
[files.paths]
"~/work" = { "." = "read", clients = "none" }
```

In a table about a folder, `"."` is the folder itself. Without it, the folder has the level of what is around it.

| Not accepted | Why |
|---|---|
| `package.json = "none"` | Without quotes, TOML takes the dot for a folder: `json` in `package`. Write `"package.json"`. |
| `*` in a path | Not every sandbox has wildcards. |
| `..` in a path | It could lead anywhere. |
| The project folder or `/` | Those are `access` and `elsewhere`. |

A sandbox that cannot enforce a combination does not start. See [Folders inside folders](sandboxes.md#folders-inside-folders).

## `network`

| Setting | Default | Meaning |
|---|---|---|
| `access` | `"off"` | `"off"`: only what the settings below allow. `"on"`: any website. |
| `allow` | `[]` | Websites the agent can reach, such as `"api.example.com"` or `"*.example.com"`. Without `https://`. |
| `block` | `[]` | Websites that stay blocked. |
| `modelApi` | `false` | Allow the websites the chosen agent needs for its model. |
| `packages` | `false` | Allow the [package managers](environment-settings.md#network-access). |
| `localPorts` | `false` | Let the agent start programs that listen on a port. |

## `credentials`

| Setting | Default | Meaning |
|---|---|---|
| `access` | `"none"` | The most the agent may get of a key that `keys` does not name. |
| `keys` | empty | Keys with a level of their own. New environments get a row for each, without a value. |

| Level | The agent gets |
|---|---|
| `"none"` | Nothing. |
| `"masked"` | A placeholder. The real value is filled in on the way out. |
| `"full"` | The real value. |

In `[credentials.keys]`, each line is the name of an environment variable and its level: `NPM_TOKEN = "masked"`. To say which websites a masked key may be sent to, write `NPM_TOKEN = { access = "masked", hosts = ["registry.npmjs.org"] }`.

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
