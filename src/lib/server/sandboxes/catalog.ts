// Sandboxes from https://github.com/restyler/awesome-sandbox (and close relatives) that
// Serebro does not drive, and why. A plugin can add any of them.

import type { CatalogEntry } from '#lib/types.ts';

const BLOCK = 'A building block that other sandboxes here are made of, not something to run an agent with directly.';
const SDK = 'No adapter yet. It is mostly used from your own program, through its SDK.';
const HOSTED = 'A hosted workspace with its own web page and settings. There are no per-agent rules to manage from here.';

export const CATALOG: CatalogEntry[] = [
	{ name: 'gVisor', homepage: 'https://gvisor.dev', kind: 'Isolation layer', why: 'Use it through Docker: set Runtime to gVisor.' },
	{ name: 'Kata Containers', homepage: 'https://katacontainers.io', kind: 'Isolation layer', why: 'Use it through Docker: set Runtime to Kata.' },
	{ name: 'bubblewrap', homepage: 'https://github.com/containers/bubblewrap', kind: 'Isolation layer', why: 'Use it through sandbox-runtime, which adds the website filter bubblewrap lacks.' },
	{ name: 'Landlock, Seatbelt', homepage: 'https://landlock.io', kind: 'Isolation layer', why: 'Use them through nono or sandbox-runtime.' },
	{ name: 'nsjail', homepage: 'https://github.com/google/nsjail', kind: 'Isolation layer', why: BLOCK },
	{ name: 'Firecracker', homepage: 'https://firecracker-microvm.github.io', kind: 'Isolation layer', why: BLOCK },
	{ name: 'libkrun', homepage: 'https://github.com/containers/libkrun', kind: 'Isolation layer', why: BLOCK },
	{ name: 'Incus', homepage: 'https://linuxcontainers.org/incus/', kind: 'System containers', why: 'Manages whole machines that keep running, not one agent with a set of rules.' },
	{ name: 'llm-sandbox', homepage: 'https://github.com/vndee/llm-sandbox', kind: 'Library', why: SDK },
	{ name: 'E2B', homepage: 'https://e2b.dev', kind: 'Cloud', why: 'Its command line cannot set network rules, only its SDK can.' },
	{ name: 'Daytona', homepage: 'https://www.daytona.io', kind: 'Cloud', why: SDK },
	{ name: 'Cloudflare Sandbox SDK', homepage: 'https://developers.cloudflare.com/sandbox/', kind: 'Cloud', why: SDK },
	{ name: 'Deno Sandbox', homepage: 'https://deno.com', kind: 'Cloud', why: SDK },
	{ name: 'AWS Bedrock AgentCore', homepage: 'https://aws.amazon.com/bedrock/agentcore/', kind: 'Cloud', why: SDK },
	{ name: 'Fly.io', homepage: 'https://fly.io', kind: 'Cloud', why: 'Runs virtual machines from images. Rules for files and websites are up to you.' },
	{ name: 'Koyeb', homepage: 'https://www.koyeb.com', kind: 'Cloud', why: SDK },
	{ name: 'Kubernetes Agent Sandbox', homepage: 'https://github.com/kubernetes-sigs/agent-sandbox', kind: 'Cluster', why: 'Needs a cluster, and its rules are the cluster\'s own network policies.' },
	{ name: 'CodeSandbox', homepage: 'https://codesandbox.io', kind: 'Hosted workspace', why: HOSTED },
	{ name: 'Gitpod', homepage: 'https://www.gitpod.io', kind: 'Hosted workspace', why: HOSTED },
	{ name: 'Coder', homepage: 'https://coder.com', kind: 'Hosted workspace', why: HOSTED },
	{ name: 'Replit', homepage: 'https://replit.com', kind: 'Hosted workspace', why: HOSTED },
	{ name: 'WebContainers', homepage: 'https://webcontainers.io', kind: 'Browser', why: 'Runs Node.js inside a web page. Coding agents need a real shell.' }
];
