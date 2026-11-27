/**
 * host.ts — Repo Discovery's one SDK client.
 */
import { MnemoCartridgeSDK } from './sdk/mnemo-sdk';
import type { HostInvoke } from './lib/invoke';

// Must match "name" in mnemo-plugin.json: the host keys the durable state
// (and later the sandbox vault and the watch) on it. Never rename it.
export const sdk = new MnemoCartridgeSDK('@mnemosyne-plugins/mnemo-repo-discovery');

export const invoke: HostInvoke = (action, payload, timeoutMs) => sdk.invoke(action, payload, timeoutMs);
