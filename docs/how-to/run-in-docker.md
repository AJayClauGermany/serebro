# Run an agent in Docker

In a container the agent sees only the folders you give it, not the rest of your machine. This guide uses Docker. Podman and Apple container have the same settings.

## Before you start

- Docker must be installed and running. The **Sandboxes** page says **ready** next to it.
- You do not need the agent installed on your machine. Serebro builds an image with the agent in it.

## Create the environment

1. Click **+ New environment** and fill in the name, workspace and agent.
2. In the **Sandbox** section, select **Docker**.
3. Open **Network access**. Docker by itself can only turn the network on or off. So either choose **Any website**, or keep **Only these websites** and choose **Varlock** or **fnox** under **Credentials**, which [then does the limiting](manage-credentials.md#let-a-credential-manager-mask-the-keys). (**Off** also cuts the agent off from its model.)
4. Click **Add environment**.
5. Click **Run checks**. The first time, this builds the image, which can take a few minutes.
6. [Start it from your terminal](launch-from-a-terminal.md). Browser chats do not work with containers.

> With **Any website**, nothing stops the agent sending what it can read to the internet. Give it only the folders and keys it needs. If you need to limit websites, pair Docker with Varlock or fnox, or use [another sandbox](choose-a-sandbox.md).

## Use your own image

The built image has Node.js, git, Python, ripgrep and the agent. If the project needs other tools, build an image that has them and the agent, then type its name in **Image**.

Serebro has no recipe for **Grok Build** or **goose**, so those two always need an image of your own.

## Open a dev server in your browser

Type the port in **Published ports**, for example `3000`. To use a different port on your side, write yours first: `8080:80`. Published ports are reachable from this machine only.

The server inside the container must listen on `0.0.0.0`, not just `localhost`. For Vite that is `vite --host`.

## Limit memory and CPU

Fill in **Memory limit** (for example `4g`) and **CPU limit** (for example `2`).

## Use gVisor or Kata

If you have set up one of them in Docker, pick it under **Runtime**. It puts a second kernel between the agent and your machine.

## Things that work differently in a container

- **Logins.** The agent's own settings folder (such as `~/.claude`) is shared, so a login stored in a file there works. A login stored in the macOS keychain does not. Add a key under **Credentials** instead.
- **Files that do not exist yet.** A container can only hide or protect files that are there when it starts. The panel warns you about missing ones. If one appears later, the launch script stops and asks you to prepare the environment again.
- **Folders above a protected file cannot be renamed.** This stops the agent moving your rule out of the way.
- **Everything else is thrown away.** Anything the agent installs outside the shared folders is gone when it stops.
