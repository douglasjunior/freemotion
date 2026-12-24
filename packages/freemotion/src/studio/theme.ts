import type { CSSProperties } from 'react';


export const ui = {
  bg: '#09090d',
  panel: '#111117',
  raised: '#1a1a22',
  line: 'rgba(255, 255, 255, 0.08)',
  text: '#ececf1',
  muted: '#8b8b9a',
  accent: '#ff4f7b',
  accent2: '#ffb547',
  error: '#ff6b6b',
};

export const font: CSSProperties = {
  fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  fontSize: 13,
  color: ui.text,
};

export const mono = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
