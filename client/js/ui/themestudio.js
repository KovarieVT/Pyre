// Theme Studio: build your own theme with color sliders. Every change is previewed live on the whole app.
import { html, cls, useState, useEffect, copyText } from '../lib.js';
import { S, applyPrefs, changed, setPref, saveCustomTheme, deleteCustomTheme, customThemeById, openModal, openMenu, toast } from '../store.js';
import { Icon, Btn, IconBtn, Toggle, Field, ConfirmModal, PromptModal, pickFile } from './common.js';
import { DEFAULT_THEME, COMBOS, cleanTheme, themeSwatch, themeToCode, themeFromText, hexToHsl, hslToHex, isHex, contrast, autoText, artHueOf } from '../themes.js';

// ------------------------------------------------------------------ opening, saving, sharing
const BUILTIN_START = { ember: 'Ember', onyx: 'Onyx', abyss: 'Abyss', daylight: 'Paper' };
export function openThemeStudio(theme) {
  if (theme) {
    S.themeDraft = cleanTheme(theme);
    S.themeDraftIsNew = false;
  } else {
    // A new theme starts from whatever you're looking at now.
    const current = customThemeById(S.prefs.theme);
    const base = current || COMBOS.find((c) => c.name === BUILTIN_START[S.prefs.theme]) || COMBOS[0];
    S.themeDraft = cleanTheme({ ...DEFAULT_THEME, ...base, id: undefined, name: uniqueName(current ? `${current.name} copy` : 'My theme') });
    S.themeDraftIsNew = true;
  }
  S.modals = [];
  applyPrefs();
  changed();
}
const uniqueName = (name) => {
  const taken = new Set((S.prefs.customThemes || []).map((t) => t.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`.toLowerCase())) return `${name} ${i}`;
};
const closeStudio = () => {
  S.themeDraft = null;
  applyPrefs();
  changed();
};
const patchDraft = (patch) => {
  S.themeDraft = { ...S.themeDraft, ...patch };
  applyPrefs();
  changed();
};
export const addTheme = (theme, announce = true) => {
  const t = saveCustomTheme({ ...theme, name: uniqueName(theme.name) });
  setPref('theme', t.id);
  if (announce) toast(`Added the theme "${t.name}"`, 'ok');
  return t;
};
export const exportTheme = (theme) => {
  const { id, ...rest } = cleanTheme(theme);
  const url = URL.createObjectURL(new Blob([JSON.stringify(rest, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${theme.name.replace(/[^\w -]+/g, '').trim() || 'theme'}.pyre-theme.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
};
export const importThemeFile = async () => {
  const f = await pickFile('.json,application/json');
  if (!f) return;
  try {
    addTheme(themeFromText(await f.text()));
  } catch (e) {
    toast(e.message, 'error');
  }
};
export const importThemeCode = () => openModal(PromptModal, {
  title: 'Add a theme from a share code', label: 'Share code', placeholder: 'pyre-theme:…', confirm: 'Add theme', multiline: true, maxLength: 4000,
  hint: 'Paste a code someone copied from their Theme Studio.',
  onSubmit: async (text) => addTheme(themeFromText(text)),
});
export const themeMenu = (e, t) => openMenu(e, [
  { label: 'Edit', icon: 'pencil', onClick: () => openThemeStudio(t) },
  { label: 'Duplicate', icon: 'copy', onClick: () => addTheme({ ...t, id: undefined, name: `${t.name} copy` }) },
  { label: 'Copy share code', icon: 'link', onClick: () => copyText(themeToCode(t)).then(() => toast('Share code copied. Anyone can paste it into their Pyre.', 'ok')) },
  { label: 'Export to a file', icon: 'download', onClick: () => exportTheme(t) },
  'sep',
  { label: 'Delete', icon: 'trash-2', danger: true, onClick: () => openModal(ConfirmModal, { title: `Delete "${t.name}"?`, text: "This theme will be removed from your themes. This can't be undone.", confirm: 'Delete', danger: true, onConfirm: async () => deleteCustomTheme(t.id) }) },
]);

// ------------------------------------------------------------------ controls
function Slider({ label, value, min = 0, max = 100, step = 1, onInput, format = (v) => v, track }) {
  return html`<label class="slider"><span class="slider-label">${label}<b>${format(value)}</b></span>
    <input type="range" min=${min} max=${max} step=${step} value=${value} style=${track ? `--track:${track}` : ''} onInput=${(e) => onInput(Number(e.target.value))} /></label>`;
}
const RAINBOW = 'linear-gradient(90deg, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)';

// One color: swatch (opens the system picker), hex box, and hue / saturation / lightness sliders.
function ColorField({ label, value, onChange, onRemove, startOpen }) {
  const [open, setOpen] = useState(!!startOpen);
  const [hsl, setHsl] = useState(() => hexToHsl(value));
  const [typed, setTyped] = useState(value);
  // Follow outside changes (combos, the system picker), but keep our own hue when the color is grey.
  useEffect(() => {
    if (hslToHex(hsl) !== value) setHsl(hexToHsl(value));
    setTyped(value);
  }, [value]);
  const [h, s, l] = hsl;
  const set = (next) => {
    setHsl(next);
    onChange(hslToHex(next));
  };
  const onHex = (e) => {
    let v = e.target.value.trim();
    setTyped(v);
    if (/^[0-9a-f]{6}$/i.test(v)) v = '#' + v;
    if (isHex(v)) onChange(v.toLowerCase());
  };
  return html`<div class=${cls('color-field', open && 'open')}>
    <div class="color-head">
      <label class="swatch" style=${`background:${value}`} title="Open the color picker"><input type="color" value=${value} onInput=${(e) => onChange(e.target.value.toLowerCase())} /></label>
      <span class="color-name">${label}</span>
      <input class="input hex" value=${typed} maxlength="7" spellcheck=${false} onInput=${onHex} onBlur=${() => setTyped(value)} aria-label=${label + ' hex code'} />
      <${IconBtn} icon="sliders-horizontal" label=${open ? 'Hide sliders' : 'Show sliders'} size=${17} class="plain" active=${open} onClick=${() => setOpen(!open)} />
      ${onRemove && html`<${IconBtn} icon="x" label="Remove this color" size=${17} class="plain" onClick=${onRemove} />`}
    </div>
    ${open && html`<div class="color-sliders">
      <${Slider} label="Hue" value=${Math.round(h)} max=${360} format=${(v) => v + '°'} track=${RAINBOW} onInput=${(v) => set([v, s, l])} />
      <${Slider} label="Saturation" value=${Math.round(s)} format=${(v) => v + '%'} track=${`linear-gradient(90deg, hsl(${h} 0% ${l}%), hsl(${h} 100% ${Math.min(Math.max(l, 25), 75)}%))`} onInput=${(v) => set([h, v, l])} />
      <${Slider} label="Lightness" value=${Math.round(l)} format=${(v) => v + '%'} track=${`linear-gradient(90deg, #000, hsl(${h} ${s}% 50%), #fff)`} onInput=${(v) => set([h, s, v])} />
    </div>`}
  </div>`;
}

// 1-3 colors that blend into a gradient.
function ColorStops({ title, list, onChange, names }) {
  const setAt = (i, v) => onChange(list.map((c, j) => (j === i ? v : c)));
  return html`<div class="stops">
    ${list.map((c, i) => html`<${ColorField} key=${i + ':' + list.length} label=${names[i] || `Color ${i + 1}`} value=${c} startOpen=${i === 0 && list.length === 1}
      onChange=${(v) => setAt(i, v)} onRemove=${list.length > 1 ? () => onChange(list.filter((_, j) => j !== i)) : null} />`)}
    ${list.length < 3 && html`<button class="add-stop" onClick=${() => onChange([...list, list[list.length - 1]])}><${Icon} name="plus" size=${16} />Add a color to the ${title}</button>`}
  </div>`;
}

const randomTheme = () => {
  const h = Math.floor(Math.random() * 360);
  const spread = 14 + Math.floor(Math.random() * 30);
  return {
    accent: [hslToHex([h, 96, 64]), hslToHex([(h + spread) % 360, 86, 50]), hslToHex([(h + spread * 2) % 360, 78, 28])],
    background: [hslToHex([h, 45, 4])], panel: hslToHex([h, 38, 6]), panelOpacity: 0.74, text: null, art: true, artMatch: true, glow: 1, artDim: 0.35,
  };
};

// ------------------------------------------------------------------ the studio panel
export function ThemeStudio() {
  const t = S.themeDraft;
  if (!t) return null;
  const text = t.text || autoText(t);
  const readable = contrast(text, t.panel);
  const save = () => {
    const saved = saveCustomTheme(t);
    S.themeDraft = null;
    setPref('theme', saved.id);
    toast(`Saved "${saved.name}"`, 'ok');
  };
  return html`<aside class="studio" aria-label="Theme Studio">
    <header class="studio-head"><${Icon} name="palette" size=${22} /><h2>Theme Studio</h2>
      <${IconBtn} icon="x" label="Close without saving" class="plain" onClick=${closeStudio} /></header>
    <div class="studio-body">
      <p class="muted">Changes show on the app as you make them. Move around Pyre to see every page.</p>
      <${Field} label="Theme name"><input class="input" maxlength="40" value=${t.name} onInput=${(e) => patchDraft({ name: e.target.value })} /><//>

      <h3 class="studio-title">Color combos</h3>
      <div class="combo-grid">
        ${COMBOS.map((c) => html`<button key=${c.name} class="combo" title=${c.name} onClick=${() => patchDraft({ ...DEFAULT_THEME, ...c, id: t.id, name: t.name })}>
          <i style=${`background:${themeSwatch(c)}`} /><span>${c.name}</span></button>`)}
        <button class="combo" title="A random combo" onClick=${() => patchDraft(randomTheme())}><i class="dice"><${Icon} name="sparkles" size=${18} /></i><span>Surprise me</span></button>
      </div>

      <h3 class="studio-title">Accent</h3>
      <p class="muted small">Buttons, selected items, your message bubbles and the glow.</p>
      <div class="grad-preview" style=${`background:var(--accent-grad)`} />
      <${ColorStops} title="accent" list=${t.accent} names=${['Main color', 'Second color', 'Third color']} onChange=${(accent) => patchDraft({ accent })} />
      <${Slider} label="Blend direction" value=${Math.round(t.accentAngle)} max=${360} format=${(v) => v + '°'} onInput=${(accentAngle) => patchDraft({ accentAngle })} />
      <${Slider} label="Glow" value=${Math.round(t.glow * 100)} max=${200} format=${(v) => v + '%'} onInput=${(v) => patchDraft({ glow: v / 100 })} />

      <h3 class="studio-title">Background</h3>
      <${ColorStops} title="background" list=${t.background} names=${['Background', 'Second color', 'Third color']} onChange=${(background) => patchDraft({ background })} />
      ${t.background.length > 1 && html`<${Slider} label="Blend direction" value=${Math.round(t.backgroundAngle)} max=${360} format=${(v) => v + '°'} onInput=${(backgroundAngle) => patchDraft({ backgroundAngle })} />`}

      <h3 class="studio-title">Panels</h3>
      <${ColorField} label="Panel color" value=${t.panel} onChange=${(panel) => patchDraft({ panel })} />
      <${Slider} label="Solidness" value=${Math.round(t.panelOpacity * 100)} min=${30} format=${(v) => v + '%'} onInput=${(v) => patchDraft({ panelOpacity: v / 100 })} />

      <h3 class="studio-title">Text</h3>
      <div class="studio-row"><span>Choose light or dark text for me</span><${Toggle} checked=${!t.text} onChange=${(auto) => patchDraft({ text: auto ? null : autoText(t) })} /></div>
      ${t.text && html`<${ColorField} label="Text color" value=${t.text} onChange=${(v) => patchDraft({ text: v })} />`}
      ${readable < 4.5 && html`<div class="notice warn-notice"><${Icon} name="triangle-alert" size=${18} /><span>This text may be hard to read on the panel color. Try a lighter or darker text, or switch automatic text back on.</span></div>`}

      <h3 class="studio-title">Fire artwork</h3>
      <div class="studio-row"><span>Show the fire artwork behind the app</span><${Toggle} checked=${t.art} onChange=${(art) => patchDraft({ art })} /></div>
      <div class="studio-row"><span>Color the fire and logo to match the accent</span><${Toggle} checked=${t.artMatch} onChange=${(artMatch) => patchDraft({ artMatch, artHue: Math.round(artHueOf(t)) })} /></div>
      ${!t.artMatch && html`<${Slider} label="Fire color shift" value=${Math.round(t.artHue)} max=${360} format=${(v) => (v ? v + '°' : 'Original')} track=${RAINBOW} onInput=${(artHue) => patchDraft({ artHue })} />`}
      ${t.art && html`<${Slider} label="Background wash over the fire" value=${Math.round(t.artDim * 100)} max=${90} format=${(v) => v + '%'} onInput=${(v) => patchDraft({ artDim: v / 100 })} />`}
    </div>
    <footer class="studio-foot">
      <${Btn} kind="ghost" onClick=${closeStudio}>Cancel<//>
      <${Btn} kind="primary" icon="check" disabled=${!t.name.trim()} onClick=${save}>${S.themeDraftIsNew ? 'Save theme' : 'Save changes'}<//>
    </footer>
  </aside>`;
}
