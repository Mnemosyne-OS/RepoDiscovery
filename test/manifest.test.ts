// @vitest-environment node
/**
 * The manifest asks for every permission the code needs, and no other (doc
 * 223 cold review: taking `watch:background` or `vault:read` out of it broke
 * no test, and the host would refuse those calls at run time). NEEDS copies
 * the host's table (`pluginCartridgeActions.ts`); inside the monorepo the
 * copy is checked against it, so a host change shows here. Runs with
 * `--globals`.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (rel: string) => fileURLToPath(new URL(rel, import.meta.url));
const HOST_TABLE = at('../../infinity-edition/src/renderer/src/hooks/pluginBridge/pluginCartridgeActions.ts');

/** Host action → the permission it needs; null when it needs none. */
const NEEDS: Record<string, string | null> = {
  'social.fetch': 'vault:read',
  'mnemosyne.query': 'vault:read',
  'mnemosyne.ingest': 'vault:write',
  'vault.sandbox.ensure': 'vault:write',
  'vault.sandbox.forget': 'vault:write',
  'watch.register': 'watch:background',
  'watch.inbox': 'watch:background',
  'watch.clearInbox': 'watch:background',
  'watch.unregister': 'watch:background',
  'state.get': null,
  'state.set': null,
  'shell.openExternal': null,
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const p = `${dir}/${name}`;
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

const invoked = new Set(
  sourceFiles(at('../src')).flatMap(f => [...readFileSync(f, 'utf-8').matchAll(/invoke\(\s*'([A-Za-z.]+)'/g)].map(m => m[1])),
);

describe('the manifest permissions', () => {
  it('finds the actions the code invokes, and knows each one', () => {
    expect(invoked.size).toBeGreaterThanOrEqual(10);
    expect([...invoked].filter(a => !(a in NEEDS))).toEqual([]);
  });

  it('asks for every permission those actions need, and no other', () => {
    const manifest = JSON.parse(readFileSync(at('../mnemo-plugin.json'), 'utf-8')) as { permissions: string[] };
    const needed = new Set([...invoked].map(a => NEEDS[a]).filter((p): p is string => !!p));
    expect([...manifest.permissions].sort()).toEqual([...needed].sort());
  });

  it.skipIf(!existsSync(HOST_TABLE))("matches the host's table", () => {
    const host = readFileSync(HOST_TABLE, 'utf-8');
    for (const [action, perm] of Object.entries(NEEDS)) {
      const i = host.indexOf(`'${action}': {`);
      if (i < 0) {
        // Not in the gated table: an action every cartridge may call.
        expect(perm, action).toBeNull();
        continue;
      }
      const block = host.slice(i, host.indexOf('\n  },', i));
      expect(block.match(/permission:\s*'([^']+)'/)?.[1] ?? null, action).toBe(perm);
    }
  });
});
