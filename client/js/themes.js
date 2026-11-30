// Custom themes: a handful of colors and sliders in, a full set of CSS variables out.
// Everything that reaches CSS is validated here first, so an imported theme file can only ever
// contribute colors and numbers.
import { clamp } from './lib.js';

// ------------------------------------------------------------------ color math
export const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
export const hexToRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
export const rgbToHex = (rgb) => '#' + rgb.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
// h: 0-360, s and l: 0-100
export const rgbToHsl = ([r, g, b]) => {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l * 100];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s * 100, l * 100];
};
export const hslToRgb = ([h, s, l]) => {
  s /= 100;
  l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
};
export const hexToHsl = (hex) => rgbToHsl(hexToRgb(hex));
export const hslToHex = (hsl) => rgbToHex(hslToRgb(hsl));
export const mix = (a, b, t) => {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return rgbToHex(x.map((v, i) => v + (y[i] - v) * t));
};
export const alpha = (hex, a) => `rgba(${hexToRgb(hex).join(', ')}, ${Math.round(clamp(a, 0, 1) * 100) / 100})`;
// Lighter (positive) or darker (negative) by `dl` lightness points.
export const shade = (hex, dl) => {
  const [h, s, l] = hexToHsl(hex);
  return hslToHex([h, s, clamp(l + dl, 0, 100)]);
};
export const luminance = (hex) => {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

// ------------------------------------------------------------------ theme shape
// The fire artwork is red-orange; this is its hue, used to recolor it toward an accent.
const ART_HUE = 17;
const FIRE_ART = new URL('../assets/art/fire.jpg', import.meta.url).href;
export const DEFAULT_THEME = {
  name: 'My theme',
  accent: ['#ff7d1f', '#ea451b', '#8a1c10'], // 1-3 colors, blended into a gradient
  accentAngle: 100,
  background: ['#070303'], // 1-3 colors
  backgroundAngle: 180,
  panel: '#0d0505',
  panelOpacity: 0.74,
  text: null, // null = pick light or dark text automatically
  glow: 1, // 0-2
  art: true, // show the fire artwork behind the app
  artMatch: true, // recolor the artwork and logo to match the accent
  artHue: 0, // manual recolor, 0-360, used when artMatch is off
  artDim: 0.35, // how strongly the background color washes over the artwork, 0-0.9
};

// Ready-made color combos to start from.
export const COMBOS = [
  { name: 'Ember', accent: ['#ff7d1f', '#ea451b', '#8a1c10'], background: ['#070303'], panel: '#0d0505', art: true },
  { name: 'Solar', accent: ['#ffe066', '#ffb21f', '#e07a0f'], background: ['#0a0703'], panel: '#120c05', art: true },
  { name: 'Blood Moon', accent: ['#ff4d5e', '#c2182b', '#5c0a14'], background: ['#080204'], panel: '#100408', art: true },
  { name: 'Sakura', accent: ['#ffa3d1', '#ff5fa2', '#b3266b'], background: ['#0a0408'], panel: '#12070e', art: true },
  { name: 'Abyss', accent: ['#b47cff', '#7c3fe6', '#45209a'], background: ['#080512'], panel: '#0c0818', art: true },
  { name: 'Frostfire', accent: ['#7ad7ff', '#2f8fff', '#1a3fa8'], background: ['#030810'], panel: '#060d18', art: true },
  { name: 'Toxic', accent: ['#c6ff4d', '#4fd61f', '#157a2e'], background: ['#040803'], panel: '#070e06', art: true },
  { name: 'Mint', accent: ['#7dffd0', '#1fc79a', '#0c6b5c'], background: ['#03090a'], panel: '#061011', art: true },
  { name: 'Synthwave', accent: ['#ff5fd8', '#a14dff', '#3b5bff'], background: ['#170a33', '#070314'], panel: '#12082a', art: false },
  { name: 'Onyx', accent: ['#ffd84d', '#ffb21f'], background: ['#1b1c20', '#141518'], panel: '#1f2024', panelOpacity: 0.92, art: false, glow: 0.6 },
  { name: 'Graphite', accent: ['#e8e8ee', '#9a9aa8'], background: ['#121316'], panel: '#191a1e', panelOpacity: 0.95, art: false, glow: 0.3 },
  { name: 'Paper', accent: ['#ff7a2a', '#e2481a'], background: ['#f8f1eb', '#efe3da'], panel: '#fffaf6', panelOpacity: 0.94, art: false, glow: 0.5 },
];

const num = (v, lo, hi, fallback) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback);
const colors = (v, fallback) => {
  const list = (Array.isArray(v) ? v : []).filter(isHex).slice(0, 3).map((c) => c.toLowerCase());
  return list.length ? list : fallback;
};
// Returns a safe, complete theme from anything (a saved theme, an imported file, a combo).
export function cleanTheme(raw = {}) {
  const d = DEFAULT_THEME;
  return {
    id: typeof raw.id === 'string' && /^custom:[a-z0-9]{4,24}$/.test(raw.id) ? raw.id : 'custom:' + Math.random().toString(36).slice(2, 10),
    name: (typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '') || d.name,
    accent: colors(raw.accent, d.accent),
    accentAngle: num(raw.accentAngle, 0, 360, d.accentAngle),
    background: colors(raw.background, d.background),
    backgroundAngle: num(raw.backgroundAngle, 0, 360, d.backgroundAngle),
    panel: isHex(raw.panel) ? raw.panel.toLowerCase() : d.panel,
    panelOpacity: num(raw.panelOpacity, 0.3, 1, d.panelOpacity),
    text: isHex(raw.text) ? raw.text.toLowerCase() : null,
    glow: num(raw.glow, 0, 2, d.glow),
    art: typeof raw.art === 'boolean' ? raw.art : d.art,
    artMatch: typeof raw.artMatch === 'boolean' ? raw.artMatch : d.artMatch,
    artHue: num(raw.artHue, 0, 360, d.artHue),
    artDim: num(raw.artDim, 0, 0.9, d.artDim),
  };
}

// Share codes are the theme as compact text, so a theme can be pasted into a chat message.
export const themeToCode = (t) => {
  const { id, ...rest } = cleanTheme(t);
  return 'pyre-theme:' + btoa(unescape(encodeURIComponent(JSON.stringify(rest))));
};
export const themeFromText = (text) => {
  const src = String(text || '').trim();
  let obj;
  try {
    obj = src.startsWith('pyre-theme:') ? JSON.parse(decodeURIComponent(escape(atob(src.slice(11).trim())))) : JSON.parse(src);
  } catch {
    throw new Error("That isn't a Pyre theme.");
  }
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.accent)) throw new Error("That isn't a Pyre theme.");
  return cleanTheme({ ...obj, id: undefined });
};

// ------------------------------------------------------------------ theme -> CSS variables
export const isLight = (t) => luminance(t.panel) > 0.4;
export const autoText = (t) => (isLight(t) ? '#2a1c18' : '#f8eee9');
export const artHueOf = (t) => (t.artMatch ? (hexToHsl(t.accent[0])[0] - ART_HUE + 360) % 360 : t.artHue);
const gradient = (angle, list) => `linear-gradient(${Math.round(angle)}deg, ${list.join(', ')})`;

export function themeVars(input) {
  const t = cleanTheme(input);
  const A = t.accent;
  const a0 = A[0];
  const B = t.background;
  const light = isLight(t);
  const text = t.text || autoText(t);
  // Text on top of the accent: whichever of light/dark reads better against the middle of the gradient.
  const mid = A.length === 3 ? A[1] : A.length === 2 ? mix(A[0], A[1], 0.5) : a0;
  const onAccent = contrast('#fffaf5', mid) >= contrast('#17110a', mid) ? '#fffaf5' : '#17110a';
  const accentGrad = A.length > 1 ? gradient(t.accentAngle, A) : gradient(t.accentAngle, [`${shade(a0, 7)} 0%`, `${a0} 52%`, `${shade(a0, -20)} 100%`]);
  const hue = Math.round(artHueOf(t));
  const tint = hue <= 4 || hue >= 356 ? 'none' : `hue-rotate(${hue}deg)`;
  const wash = t.artDim;
  return {
    'color-scheme': light ? 'light' : 'dark',
    '--bg': B[0],
    '--titlebar': B[0],
    '--text': text,
    '--text-dim': mix(text, t.panel, 0.22),
    '--text-faint': mix(text, t.panel, 0.48),
    '--accent': a0,
    '--accent-hi': shade(a0, light ? -4 : 14),
    '--accent-lo': shade(A[A.length - 1], -10),
    '--on-accent': onAccent,
    '--accent-grad': accentGrad,
    '--accent-soft': alpha(a0, 0.16),
    '--edge': alpha(shade(a0, 16), 0.62),
    '--glow': t.glow < 0.03 ? 'none' : `0 0 ${Math.round(22 * t.glow)}px ${alpha(a0, Math.min(0.9, 0.5 * t.glow))}`,
    '--panel': alpha(t.panel, t.panelOpacity),
    '--panel-solid': t.panel,
    '--panel-border': alpha(a0, light ? 0.3 : 0.34),
    '--line': alpha(mix(a0, text, 0.4), 0.16),
    '--surface': alpha(mix(t.panel, text, 0.09), 0.86),
    '--surface-hover': alpha(mix(t.panel, text, 0.18), 0.94),
    '--surface-border': alpha(mix(text, a0, 0.35), 0.2),
    '--bubble': alpha(mix(t.panel, text, 0.12), 0.9),
    '--bubble-own': A.length > 1 ? gradient(100, A) : gradient(100, [a0, `${shade(a0, -12)} 55%`, shade(a0, -26)]),
    '--row': alpha(mix(t.panel, a0, 0.16), 0.5),
    '--row-new': alpha(mix(t.panel, a0, 0.36), 0.46),
    '--field-bg': alpha(mix(B[0], t.panel, 0.5), light ? 0.9 : 0.66),
    '--sunken-bg': alpha(shade(t.panel, light ? -4 : -2), 0.55),
    '--input-bg': light ? '#ffffff' : 'rgba(0, 0, 0, 0.28)',
    '--sidebar-bg': gradient(180, [alpha(mix(t.panel, a0, 0.07), 0.92), `${alpha(t.panel, 0.94)} 30%`, `${alpha(t.panel, 0.9)} 75%`, alpha(mix(t.panel, a0, 0.28), 0.8)]),
    '--backdrop-image': t.art ? `url("${FIRE_ART}")` : 'none',
    '--backdrop-shade': t.art
      ? gradient(B.length > 1 ? t.backgroundAngle : 180, B.length > 1 ? B.map((c) => alpha(c, wash)) : [alpha(B[0], wash), `${alpha(B[0], wash * 0.6)} 40%`, alpha(B[0], Math.min(0.95, wash * 1.4))])
      : B.length > 1
        ? gradient(t.backgroundAngle, B)
        : `radial-gradient(1200px 700px at 85% 0%, ${alpha(a0, 0.1)}, transparent 60%), ${gradient(180, [shade(B[0], 2), shade(B[0], -3)])}`,
    '--art-filter': tint,
    '--logo-filter': tint,
    '--streak-opacity': t.art ? '0.9' : '0',
    '--shadow': light ? '0 18px 50px rgba(60, 40, 30, 0.22)' : '0 18px 50px rgba(0, 0, 0, 0.6)',
  };
}
export const themeCss = (t) => `:root[data-theme='custom'] { ${Object.entries(themeVars(t)).map(([k, v]) => `${k}: ${v};`).join(' ')} }`;
// A small gradient chip that sums a theme up, for theme cards.
export const themeSwatch = (t) => {
  const c = cleanTheme(t);
  return `linear-gradient(135deg, ${c.background[0]} 0 38%, ${c.panel} 38% 55%, ${c.accent.map((a, i) => `${a} ${55 + (i * 45) / c.accent.length}% ${55 + ((i + 1) * 45) / c.accent.length}%`).join(', ')})`;
};
