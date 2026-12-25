// The built-in sandboxes, in the order the UI shows them. The first two are what "auto" picks from.

import type { SandboxPlugin } from '../plugins/api.ts';
import { brig, microsandbox, openshell, sbx } from './microvm.ts';
import { nono } from './nono.ts';
import { appleContainer, docker, podman } from './oci.ts';
import { asb, vercel } from './others.ts';
import { srt } from './srt.ts';

export const SANDBOXES: SandboxPlugin[] = [srt, nono, docker, podman, appleContainer, sbx, microsandbox, brig, openshell, asb, vercel];
