/**
 * icons — inline SVG, never emoji (skill style-cartouche §3). The word goes
 * in `title` / `aria-label` on the control, never next to the icon only.
 */
const common = { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true } as const;

export const IconPass = () => (
  <svg {...common}><path d="M10 3 5 8l5 5" strokeLinecap="square" /></svg>
);
export const IconKeep = () => (
  <svg {...common}><path d="M3 8.5 6.5 12 13 4.5" strokeLinecap="square" /></svg>
);
export const IconFollow = () => (
  <svg {...common}><path d="M4 7l4-4 4 4M8 3v10" strokeLinecap="square" /></svg>
);
export const IconUndo = () => (
  <svg {...common}><path d="M5 4 2 7l3 3" strokeLinecap="square" /><path d="M2.5 7H10a4 4 0 0 1 0 8H7" /></svg>
);
export const IconRefresh = () => (
  <svg {...common}><path d="M13 3v4H9" strokeLinecap="square" /><path d="M12.6 7A5 5 0 1 0 13 10" /></svg>
);
export const IconExternal = () => (
  <svg {...common}><path d="M9 3h4v4M13 3 7 9" strokeLinecap="square" /><path d="M11 9.5V13H3V5h3.5" /></svg>
);
export const IconRemove = () => (
  <svg {...common}><path d="M4 4l8 8M12 4l-8 8" strokeLinecap="square" /></svg>
);
