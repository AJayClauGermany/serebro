// The built-in credential managers. Each keeps keys away from the agent in front of a sandbox.

import type { CredentialManagerPlugin } from '../plugins/api.ts';
import { varlock } from './varlock.ts';

export const CREDENTIAL_MANAGERS: CredentialManagerPlugin[] = [varlock];
