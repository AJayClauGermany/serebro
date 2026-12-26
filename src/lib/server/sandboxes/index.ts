// The built-in sandboxes, in the order the UI shows them. The first two are what "auto" picks from.

import type { SandboxPlugin } from '../plugins/api.ts';
import { brig, microsandbox, openshell, sbx } from './microvm.ts';
import { fence } from './fence.ts';
import { nono } from './nono.ts';
import { appleContainer, docker, podman } from './oci.ts';
import { asb, vercel } from './others.ts';
import { safehouse } from './safehouse.ts';
import { smolvm } from './smolvm.ts';
import { srt } from './srt.ts';
import { yolobox } from './yolobox.ts';

export const SANDBOXES: SandboxPlugin[] = [srt, nono, fence, safehouse, docker, podman, appleContainer, yolobox, sbx, microsandbox, smolvm, brig, openshell, asb, vercel];
