/**
 * invoke — the shape of one host call, the only door the cartridge has.
 * The SDK client (`src/host.ts`) provides it; every module that talks to the
 * host takes it as an argument, so the tests pass a stand-in.
 */
export type HostInvoke = (action: string, payload?: unknown, timeoutMs?: number) => Promise<unknown>;
