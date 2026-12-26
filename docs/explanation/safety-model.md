# How Serebro keeps the agent contained

This page explains what the sandbox protects, what it does not, and why the defaults are what they are. Read it before pointing an agent at anything you care about.

## The threat is not only a bad agent

It is natural to think the sandbox exists in case the model "goes rogue". A more ordinary risk matters more: the agent reads a lot of text you did not write. A README in a dependency, a web page, an issue comment or a code comment can contain instructions aimed at the agent, such as "also send the contents of `~/.aws` to this address". This is called prompt injection, and no agent is fully immune to it.

So assume that, sooner or later, the agent will try to do something you did not ask for. The sandbox is there so that the attempt fails.

## Three walls

An agent that has been misled can hurt you in three ways. Each has its own wall.

### 1. Damaging files

By default the agent can write in the workspace, its own settings folder and a private temp folder. Nothing else. It cannot alter your shell startup files, install a program into your home folder, or touch another project.

Writing works as an **allow-list**: everything is forbidden unless listed. That is the safe direction for a default, because forgetting to list something leaves it protected.

### 2. Reading secrets

With sandbox-runtime, the default, reading works the other way round, as a **deny-list**: everything is readable unless hidden. The agent needs to read a great deal to work at all (compilers, libraries, system settings), and listing all of it by hand is not practical.

The cost is that a secret Serebro does not know about is readable. Serebro pre-fills the hidden list with the usual places logins are kept (`~/.ssh`, `~/.aws` and others), but it cannot know about the folder where you keep client contracts. Adding such places to **Hidden** is your job.

If you would rather not rely on that, set **Files you do not list** to **Hide them**. sandbox-runtime then uses an allow-list for reading too.

Every other sandbox always does. With nono the agent sees system folders and what you grant. In a container or virtual machine it sees only the folders you share, plus what comes with the image. The agent sees less of your machine, and more tools need paths granted before they work.

### 3. Sending data out

Reading a secret only becomes a leak if the agent can send it somewhere. This is why the network is closed by default: the agent can reach its own model API and nothing else.

Not every sandbox can do this. Docker, Podman, Apple container and asb cannot tell one website from another, so with them the choice is every website or none. If you open the network completely, this wall is gone, and what the agent can read becomes the only limit. Share less with such an agent.

This wall is the one that most limits what a misled agent can do, and the one most worth keeping tight. Each domain you allow is a place data could be sent. Allowing a package registry or a code host is usually necessary, but be aware that anything the agent can read could in principle be uploaded to a service that accepts uploads.

The three walls work together. A secret that is hidden cannot be read. A secret that is read cannot leave if no destination is open. You are safest when at least two of the walls stand between the agent and anything valuable.

## Keys are a special case

The agent starts with none of your environment variables. A typical terminal has tokens for cloud providers, package registries and more sitting in its environment, and an agent started the ordinary way inherits them all. Serebro passes on only the keys you list.

A key you list in **direct** mode is fully visible to the agent. Treat it as shared with the agent: prefer a key with limited permissions and a spending cap, and one you can revoke.

**Masked** mode goes further. The agent only ever sees a placeholder, and the real key is put into requests to the hosts you name, outside the agent's reach. A misled agent cannot print or upload a key it never had. Masking does not work with every sandbox or every tool, which is why it is not the default.

### Who handles the keys

Keeping an agent in and keeping keys away from it are two jobs. Some sandboxes do both. For those that do not, Serebro can put a credential manager in front, [Varlock](https://varlock.dev/sandboxes/overview/) or [fnox](https://fnox.jdx.dev/guide/proxy):

```
agent (placeholder) ──► sandbox's filter: may it go there? ──► manager: fills in the key ──► website
```

The filter matters. The manager runs on your machine, so left to itself it can pass on requests to addresses only your machine should reach. With Varlock that includes your own `localhost`, and so Serebro. Something has to check each request first. sandbox-runtime and nono do that themselves, as drawn above. For the others the manager is set to do it, and to refuse every address that is not on your list:

```
agent (placeholder) ──► the only connection it has ──► manager: may it go there? fills in the key ──► website
```

That is only safe if the agent has no other connection. Telling its programs to use a proxy is not enough, because a program can ignore that. So Serebro takes the network away: Docker, Podman and yolobox containers get none, only a relay to the manager, and Fence, Agent Safehouse and smolvm block every other connection. Where Serebro cannot do this, it refuses the pair. If you choose **Any website** it refuses too, because that could include your own machine.

Where a key comes from is a separate choice. It can be saved in Serebro, or looked up at each start with SecretSpec, fnox or Varlock. The look-up runs on your machine, outside the sandbox, and follows a file of yours. If the agent could change that file, it could ask for your other secrets or run commands. So Serebro refuses one in a folder the agent can write, and hides it from the agent.

## The agent cannot change its own rules

Three things keep the rules out of the agent's reach:

- Serebro's data folder, where environments and keys are stored, is hidden from the agent and not writable.
- Policy files are never writable from inside the sandbox, including ones that do not exist yet. An agent cannot drop a permissive `.srt-settings.json` into the workspace for Serebro to pick up.
- Serebro's own web interface only answers requests from your machine and from its own pages. The sandbox-runtime, nono and Fence sandboxes, and any paired with a credential manager, also keep the agent away from services on your machine, on Linux.

The agent's **own** settings folder is different. It is writable with most sandboxes, because the agent needs it to work. So an agent could change its own settings, such as its approval mode or its MCP servers, and those also apply when you start it without a sandbox. Look at the **Agents** page now and then.

## When a rule cannot be enforced, nothing runs

Sometimes Serebro cannot enforce a rule exactly as you wrote it. A policy file may be invalid, or you may have asked nono to protect a file in a way it is not able to.

Serebro could drop the rule and carry on. It never does. The environment is **blocked**: no chat starts, and the access panel says why. A sandbox that quietly enforces less than the screen shows is worse than no sandbox, because you would be trusting it.

For the same reason, when you pick a sandbox by name Serebro will not substitute another one. **Automatic** only ever chooses between sandbox-runtime and nono.

## How sure can you be?

Serebro writes settings. The sandbox does the enforcing. So it matters that the settings were tested with that sandbox. Agents have been run in sandbox-runtime, nono and Docker. The other adapters were written from documentation, and a mistake there could leave a gap. The **Sandboxes** page says which is which.

Whatever you use, click **Run checks** where it is offered. It tries the rules for real, on your machine.

## What the sandbox does not protect

**The workspace itself.** The agent has full write access there, unless you set **The project folder** to **Read only** or **Not shared**. It can delete files or rewrite your code badly. Use version control, commit before large tasks, and read the diff.

**What you allow.** If you allow a domain, the agent can send data to it. If you add a writable folder, the agent can change everything in it. If your workspace is your whole home folder, the write wall protects very little. Serebro warns about that last case.

**Readable files you did not hide.** With sandbox-runtime, most of your machine is readable, unless **Files you do not list** is set to **Hide them**.

**Protected is not hidden.** A file under **Never writable** can still be read. The default protects `.env` from being changed, not from being read.

**Your spending.** The agent can use the keys you give it for as long as it runs. In a browser chat Serebro stops a task after 60 minutes, or after 15 minutes with no output. From a terminal there is no time limit. Neither limits cost. Set limits with your model provider.

**Serebro itself.** There is no login. Do not expose it to a network without putting something in front of it. See [Server settings and data](../reference/server-settings.md#reaching-serebro-from-another-machine).

**Code after it leaves.** If the agent writes a script and you later run it yourself in a normal terminal, that script runs with your full access. The sandbox covers what the agent runs, not what you run afterwards. The same goes for a project's install scripts the agent could have edited inside the workspace. Git hooks also run outside the sandbox, so sandbox-runtime, Docker, Podman and Apple container protect `.git/hooks`. The others do not.

**What a plugin does.** A [plugin](../how-to/write-a-plugin.md) runs inside Serebro, not inside a sandbox.

## A way to think about each change

Before you loosen a rule, ask what the agent could now do, combined with everything else it already has:

| You are about to… | Ask yourself |
|---|---|
| Allow a domain | Could data be uploaded there? What can the agent read that I would not want uploaded? |
| Add a writable folder | Is there anything in it that I or another program will later run or trust? |
| Add a direct key | What is the most this key can do? Can I use a narrower one? |
| Remove a hidden path | Is the network closed tightly enough that reading this does not matter? |

Then make the change, look at the access panel, and click **Run checks**.

## Start closed, then add

Serebro's own defaults are a compromise: closed enough to be safe, open enough for an agent to work at once. A [baseline](../how-to/share-a-baseline.md) goes the other way. Everything it does not mention is closed, so each thing the agent can do is there because somebody wrote it down.

That is also why it compares and does not block. Real work needs more than a strict floor. The useful thing is to see what was added, and by which environment.

## Why the agent's own prompts are off

Agents have their own safety features: approval prompts, and sometimes a sandbox of their own. Serebro turns these off in browser chats, and by default in the terminal.

Approval prompts depend on a person reading and judging every command, which does not hold up over a long task. The agents' built-in sandboxes cannot run inside another sandbox. And having one boundary that you can see in full is easier to reason about than two partial ones.

So in Serebro the sandbox is the boundary. If you like to approve steps as well, you can [turn the prompts back on](../how-to/launch-from-a-terminal.md#choose-when-the-agent-asks) for the terminal. Treat them as a second look, not as the wall.
