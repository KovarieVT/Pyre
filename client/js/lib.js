// Small shared helpers. The UI library (Preact + htm) is vendored so there is no build step.
export { h, html, render, Component, createContext, useState, useReducer, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useContext } from '../vendor/preact-htm.js';

export const cls = (...a) => a.flat(Infinity).filter(Boolean).join(' ');
// Ids are decimal strings that grow over time: compare by length, then text.
export const cmpId = (a, b) => (!a ? (b ? -1 : 0) : !b ? 1 : a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const debounce = (fn, ms) => {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
};
export const initials = (name) =>
  String(name || '?').trim().split(/[\s_.-]+/).filter(Boolean).slice(0, 2).map((w) => [...w][0].toUpperCase()).join('') || '?';
// Stable hue per id, used for default avatars and community icons.
export const hueOf = (id) => {
  let n = 0;
  for (const ch of String(id)) n = (n * 31 + ch.charCodeAt(0)) % 360;
  return n;
};

const sameDay = (a, b) => a.toDateString() === b.toDateString();
const clock = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const fmtClock = (ts) => clock(new Date(ts));
export const fmtDayLabel = (ts) => {
  const d = new Date(ts);
  const now = new Date();
  if (sameDay(d, now)) return 'Today';
  if (sameDay(d, new Date(now - 864e5))) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
};
export const fmtMessageTime = (ts) => {
  const d = new Date(ts);
  const now = new Date();
  if (sameDay(d, now)) return `Today at ${clock(d)}`;
  if (sameDay(d, new Date(now - 864e5))) return `Yesterday at ${clock(d)}`;
  return `${d.toLocaleDateString([], { month: 'numeric', day: 'numeric', year: 'numeric' })} ${clock(d)}`;
};
export const fmtListTime = (ts) => {
  const d = new Date(ts);
  const now = new Date();
  if (sameDay(d, now)) return clock(d);
  if (sameDay(d, new Date(now - 864e5))) return 'Yesterday';
  if (now - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};
export const fmtAgo = (ts) => {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
};
export const fmtBytes = (n) => {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};
// Message ids carry their creation time (see server/src/db.js).
export const idTime = (id) => Number(BigInt(id) >> 22n) + 1735689600000;

export const copyText = async (text) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
};

// Message text with formatting marks removed, for one-line previews.
export const plainText = (text, nameOf = () => 'someone') =>
  String(text || '').replace(/<@(\d+)>/g, (_, id) => '@' + nameOf(id)).replace(/```/g, '').replace(/(\*\*|__|~~|\|\||`)/g, '').replace(/\s+/g, ' ').trim();
