# Switch to another agent or sandbox

Your rules do not belong to one sandbox or one agent, so you can swap either and keep the rest. Sandboxes and agents behave differently, though, even with the same rules. Serebro lists those differences before you switch and offers a button for each decision.

## Switch

1. Open the environment and find **Switch agent or sandbox**.
2. Pick another agent, another sandbox, or both. Nothing is saved yet.
3. Go through the list. Each entry has a label:

   | Label | Meaning |
   |---|---|
   | **Cannot start** | The new sandbox cannot enforce one of your rules. Settle this first: **Switch** stays off until you do. |
   | **Agent can do more** | Something that was closed is open now. |
   | **Agent can do less** | Something the agent may be used to is gone. |
   | **Different** | Neither, but worth knowing. |

4. Click a button on an entry to change the rule. The list is worked out again right away. A button marked **more access** gives the agent more than it has now.
5. To see what your rules become, open **Your rules as …** at the bottom. It shows them in the new sandbox's own format.
6. Click **Switch**.

Picking another agent or sandbox starts again from the saved environment, so pick first and decide after.

The edit form shows the same list beside the form while you change the agent or sandbox there.

## The differences to expect

**Files you did not list.** This is the big one. sandbox-runtime and Fence let the agent read your whole machine except what you hide. Every other sandbox hides everything except system folders and what you list. When you move to one of those two, choose **Keep them hidden** or **Let the agent read them**. Your answer is saved as a [rule](control-file-access.md#choose-what-happens-to-files-you-do-not-list), so later switches keep it.

**Limits on websites.** Docker, Podman, yolobox, Agent Safehouse, Apple container and asb only know "every website" and "none". For the first four, **Let Varlock limit the websites** keeps your list, if Varlock is installed. fnox can do the same.

**Your logins.** Some sandboxes share the agent's config folder, others give it an empty home folder. In an empty one it needs a key.

**The old agent's key.** After a switch from Claude Code to Codex, Codex would still get `ANTHROPIC_API_KEY`. Remove it unless you want that.

**When the agent asks.** Not every agent has every approval setting.

What each sandbox does by itself is in [Sandboxes compared](../reference/sandboxes.md#what-they-do-where-no-rule-says-anything).

## Bring rules from another tool

If your rules are still in another sandbox's config file, [import them](import-rules.md) first. Then switch.

## Check your work

Click **Run checks** on the environment page. If the environment has a launch script, Serebro rewrites it when you switch.
