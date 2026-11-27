/**
 * readme — the README excerpt shown on a card (doc 223 §4.2).
 *
 * Read from raw.githubusercontent.com, outside the API quota (doc 193 §5).
 * The file name is not known in advance, so the caller tries the candidates
 * in order and keeps the first 200.
 *
 * The excerpt is TEXT: tags, images, badges and code blocks go, links keep
 * their words. It is rendered as text, so even what slips through can never
 * become markup (doc 193 §11).
 *
 * Pure.
 */
import { isFullName } from './card';
import { decodeEntities } from './trending';

export const README_EXCERPT_CHARS = 1200;

const NAMES = ['README.md', 'readme.md', 'README.rst', 'README', 'Readme.md'];

/** `HEAD` resolves to the default branch on raw.githubusercontent.com. */
export function readmeCandidates(fullName: string): string[] {
  if (!isFullName(fullName)) return [];
  return NAMES.map(n => `https://raw.githubusercontent.com/${fullName}/HEAD/${n}`);
}

export function readmeExcerpt(source: string, maxChars = README_EXCERPT_CHARS): string | null {
  let s = source.replace(/\r\n?/g, '\n');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, ' ');
  s = s.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  s = s.replace(/!\[[^\]]*\]\[[^\]]*\]/g, ' ');
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  // Reference-style links keep their words; a badge wrapped in one leaves an
  // empty `[ ][releases-link]` once its image is gone (seen on a real README).
  s = s.replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1');
  s = s.replace(/<[^>]*>/g, ' ');
  // Line-anchored rules use [ \t], never \s: with the `m` flag, `^\s*` runs
  // across the blank lines above and glued separate paragraphs together.
  s = s.replace(/^[ \t]{0,3}\[[^\]]+\]:[ \t]*\S+.*$/gm, ' ');
  s = s.replace(/^[ \t]{0,3}#{1,6}[ \t]*/gm, '');
  s = s.replace(/^[ \t]{0,3}(?:[-*_][ \t]*){3,}$/gm, ' ');
  s = s.replace(/^[ \t]*[-*+][ \t]+/gm, '• ');
  s = s.replace(/[*_]{1,3}([^*_\n]+)[*_]{1,3}/g, '$1');
  s = s.replace(/`([^`\n]*)`/g, '$1');
  s = decodeEntities(s);
  const paragraphs = s
    .split(/\n\s*\n/)
    .map(p => p.replace(/\s+/g, ' ').trim())
    .filter(p => p.length > 0 && /[\p{L}]{2,}/u.test(p));
  const text = paragraphs.join('\n\n');
  if (!text) return null;
  if (text.length <= maxChars) return text;
  const cut = text.slice(0, maxChars);
  const space = cut.lastIndexOf(' ');
  return `${(space > maxChars * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
