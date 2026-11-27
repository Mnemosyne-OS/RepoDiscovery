// @vitest-environment node
/**
 * The README excerpt and the card helpers. Runs with `--globals`.
 */
import { httpUrlOrNull, isAwesomeList, isFullName } from '../src/lib/card';
import { readmeCandidates, readmeExcerpt } from '../src/lib/readme';

describe('readmeCandidates', () => {
  it('lists raw files on the default branch, outside the API', () => {
    expect(readmeCandidates('meta/astryx')[0]).toBe('https://raw.githubusercontent.com/meta/astryx/HEAD/README.md');
  });

  it('builds nothing for a name that is not a repository', () => {
    expect(readmeCandidates('../../x')).toEqual([]);
  });
});

describe('readmeExcerpt', () => {
  const readme = [
    '<p align="center"><img src="logo.png" width="120"></p>',
    '',
    '[![npm](https://img.shields.io/npm/v/x.svg)](https://npm.im/x) ![CI](https://ci/badge.svg)',
    '',
    '# Graphicle',
    '',
    'A **code graph** for [agent memory](https://example.com) &amp; MCP.',
    '',
    '```bash',
    'npm install graphicle',
    '```',
    '',
    '- fast',
    '- local <script>alert(1)</script>',
    '<!-- hidden note -->',
  ].join('\n');

  it('keeps the words a person reads and drops badges, images, code and tags', () => {
    const text = readmeExcerpt(readme);
    expect(text).toBe('Graphicle\n\nA code graph for agent memory & MCP.\n\n• fast • local');
  });

  it('drops reference-style badges and keeps reference-style link words', () => {
    const text = readmeExcerpt(
      '[![Release][release-img]][releases-link] [![Stars][stars-img]][stars-link]\n\nRead the [docs][docs-link] first.\n\n[docs-link]: https://example.com',
    );
    expect(text).toBe('Read the docs first.');
  });

  it('returns null for a README made only of badges and pictures', () => {
    expect(readmeExcerpt('[![a](b)](c) ![d](e)\n\n<img src="x">')).toBeNull();
  });

  it('cuts a long README on a word and says so', () => {
    const long = 'word '.repeat(400);
    const text = readmeExcerpt(long, 100) ?? '';
    expect(text.length).toBeLessThanOrEqual(101);
    expect(text.endsWith('word…')).toBe(true);
  });
});

describe('card helpers', () => {
  it('accepts repository names and nothing else', () => {
    for (const ok of ['a/b', 'meta/astryx', 'Riley-Coyote/mnemos-mcp', 'x/some.repo_name']) expect(isFullName(ok)).toBe(true);
    for (const bad of ['a', '/x', 'a/b/c', 'a b/c', 'x/..', '-a/b', 'login?return_to=x', 42]) expect(isFullName(bad)).toBe(false);
  });

  it('marks awesome lists from topics or the name', () => {
    expect(isAwesomeList({ fullName: 'Glen-Web-App/best-agent-memory-mcp', topics: ['awesome-list'] })).toBe(true);
    expect(isAwesomeList({ fullName: 'sindresorhus/awesome', topics: [] })).toBe(true);
    expect(isAwesomeList({ fullName: 'x/awesome-mcp', topics: [] })).toBe(true);
    expect(isAwesomeList({ fullName: 'x/awesomeness-engine', topics: [] })).toBe(false);
  });

  it('keeps only http(s) links', () => {
    expect(httpUrlOrNull('https://example.com/a')).toBe('https://example.com/a');
    expect(httpUrlOrNull('javascript:alert(1)')).toBeNull();
    expect(httpUrlOrNull('')).toBeNull();
  });
});
