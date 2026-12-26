// The built-in credential managers. Each keeps keys away from the agent in front of a sandbox, looks keys up, or both.

import type { CredentialManagerPlugin } from '../plugins/api.ts';
import { fnox } from './fnox.ts';
import { secretspec } from './secretspec.ts';
import { varlock } from './varlock.ts';

export const CREDENTIAL_MANAGERS: CredentialManagerPlugin[] = [varlock, fnox, secretspec];
