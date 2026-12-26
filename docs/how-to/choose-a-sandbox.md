# Choose a sandbox

Most people can leave **Sandbox** on **Automatic** and skip this page. It uses sandbox-runtime, or nono where sandbox-runtime cannot run. Read on if you want a stronger wall, or need something those two cannot do.

## Start from what you need

| You want… | Good choices |
|---|---|
| The least setup, using your installed tools and logins | sandbox-runtime, nono |
| To chat with the agent in the browser | sandbox-runtime, nono, Fence |
| Only certain websites reachable | sandbox-runtime, nono, Fence, microsandbox, smolvm, brig, OpenShell, Vercel Sandbox, or Docker, Podman, yolobox and Agent Safehouse with [Varlock or fnox](manage-credentials.md#let-a-credential-manager-mask-the-keys) |
| Any website reachable, but little of your machine visible | Docker, Podman, yolobox |
| To keep the real key away from the agent | sandbox-runtime, microsandbox, Docker Sandboxes, or nono, Fence, Agent Safehouse, Docker, Podman, yolobox or smolvm with [Varlock or fnox](manage-credentials.md#let-a-credential-manager-mask-the-keys) |
| To hide or protect single files in the project | sandbox-runtime, Fence, Agent Safehouse, Docker, Podman, yolobox, Apple container |
| A separate virtual machine | microsandbox, smolvm, Docker Sandboxes, Apple container, or brig on macOS |
| Nothing running on your machine | Vercel Sandbox (your project is uploaded) |

Only sandbox-runtime, nono, Docker, Podman, Fence and yolobox have been run. The rest were written from their documentation. Check [how far each was tested](../reference/sandboxes.md#how-far-each-was-tested) before you rely on one.

## See what is installed

Open **Sandboxes** at the top of the page. The table shows what each one can enforce. Below it, each sandbox has a card with its install command and its quirks.

## Pick one for an environment

1. Open the environment and click **Edit**, or click **+ New environment**.
2. Open the **Sandbox** section. The list shows the sandboxes installed on this machine. Click **… more, not installed here** for the rest.
3. Look at the tag next to each name:
   - **can enforce this**: it can enforce every rule on the form right now.
   - **cannot enforce this**: it cannot, and the line below says which rule is the problem.
4. Select one. Any settings of its own (image, ports, limits) appear below the list.
5. Read **Good to know about …** if it is shown.
6. Click **Save changes** or **Add environment**.

When you change the sandbox of an existing environment, a list beside the form shows what will be different. See [Switch to another agent or sandbox](switch-agent-or-sandbox.md).

The tags update as you change the form. If the sandbox you want cannot enforce a rule, either change that rule or pick another sandbox. Serebro will not start the environment while the two disagree.

> The pre-filled **Never writable** entries (`.env`, `.env.local`) are removed when you pick a sandbox that cannot protect them, as long as you have not changed the list. In that case the agent can edit those files.

## Check your work

On the environment page, click **Run checks**. It works with sandbox-runtime, nono, Fence, Agent Safehouse, Docker, Podman, Apple container, yolobox, microsandbox and smolvm. For the others, start the agent and ask it to try something it should not be able to do.
