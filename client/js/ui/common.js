// Shared UI building blocks.
import { html, cls, useEffect, useRef, useState, initials, hueOf } from '../lib.js';
import { ICONS } from './icons.js';
import { S, userOf, statusOf, closeModal, closeMenu, changed, toast } from '../store.js';
import { fileUrl } from '../api.js';

export const Icon = ({ name, size = 20, fill = false, class: c }) => html`<svg class=${cls('icon', c)} width=${size} height=${size}
  viewBox="0 0 24 24" fill=${fill ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linecap="round"
  stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: ICONS[name] || '' }} />`;

// The logo and flame are cut straight from the reference artwork (assets/art).
export const Logo = ({ width = 172 }) => html`<img class="logo-art" src="assets/art/logo.png" width=${width} alt="Pyre" draggable=${false} />`;
export const Flame = ({ height = 48 }) => html`<img class="logo-art" src="assets/art/flame.png" height=${height} alt="" draggable=${false} />`;

export const Avatar = ({ user, size = 40, status = false, onClick }) => {
  const u = userOf(user) || {};
  const src = fileUrl(u.avatar);
  const st = status === true ? statusOf(u.id) : status;
  return html`<span class=${cls('avatar', onClick && 'clickable')} style=${`--s:${size}px`} onClick=${onClick}>
    ${src ? html`<img src=${src} alt="" loading="lazy" draggable=${false} />`
      : html`<span class="avatar-fallback" style=${`--h:${hueOf(u.id || u.username)}`}>${u.bot ? html`<${Icon} name="bot" size=${size * 0.5} />` : initials(u.displayName)}</span>`}
    ${st && html`<i class=${'status-dot ' + st} title=${STATUS_LABEL[st] || ''} />`}
  </span>`;
};
export const STATUS_LABEL = { online: 'Online', idle: 'Idle', dnd: 'Do Not Disturb', invisible: 'Invisible', offline: 'Offline' };

export const CommunityIcon = ({ community, size = 38 }) => {
  const src = fileUrl(community.icon);
  return html`<span class="avatar community" style=${`--s:${size}px`}>
    ${src ? html`<img src=${src} alt="" draggable=${false} />` : html`<span class="avatar-fallback" style=${`--h:${hueOf(community.id)}`}>${initials(community.name)}</span>`}
  </span>`;
};

export const Btn = ({ kind = '', small, icon, children, class: c, ...rest }) =>
  html`<button type="button" class=${cls('btn', kind, small && 'small', c)} ...${rest}>${icon && html`<${Icon} name=${icon} size=${small ? 16 : 18} />`}${children}</button>`;
export const IconBtn = ({ icon, label, size = 20, active, badge, class: c, ...rest }) =>
  html`<button type="button" class=${cls('icon-btn', active && 'active', c)} title=${label} aria-label=${label} ...${rest}>
    <${Icon} name=${icon} size=${size} />${badge ? html`<span class="badge">${badge > 99 ? '99+' : badge}</span>` : null}</button>`;
export const Toggle = ({ checked, onChange, disabled }) =>
  html`<button type="button" role="switch" aria-checked=${!!checked} disabled=${disabled} class=${cls('toggle', checked && 'on')} onClick=${() => onChange(!checked)}><i /></button>`;
export const Field = ({ label, hint, children }) => html`<label class="field">${label && html`<span class="field-label">${label}</span>`}${children}${hint && html`<span class="field-hint">${hint}</span>`}</label>`;
export const Spinner = ({ size = 22 }) => html`<span class="spinner" style=${`--s:${size}px`} />`;
export const Empty = ({ icon = 'flame', title, children }) =>
  html`<div class="empty"><div class="empty-icon"><${Icon} name=${icon} size=${30} /></div><h3>${title}</h3>${children && html`<p>${children}</p>`}</div>`;

// A row with a label on the left and a control on the right (settings screens).
export const SettingRow = ({ title, desc, children }) =>
  html`<div class="setting-row"><div><div class="setting-title">${title}</div>${desc && html`<div class="setting-desc">${desc}</div>`}</div><div class="setting-control">${children}</div></div>`;

export function Modal({ id, title, children, footer, wide, bare, onClose }) {
  const close = () => (onClose ? onClose() : closeModal(id));
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && S.modals[S.modals.length - 1] && S.modals[S.modals.length - 1].id === id && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return html`<div class="modal-backdrop" onMouseDown=${(e) => e.target === e.currentTarget && close()}>
    <div class=${cls('modal', wide && 'wide', bare && 'bare')} role="dialog" aria-label=${title}>
      ${!bare && html`<div class="modal-head"><h2>${title}</h2><button class="icon-btn plain" onClick=${close} aria-label="Close"><${Icon} name="x" /></button></div>`}
      ${bare ? children : html`<div class="modal-body">${children}</div>`}
      ${footer && html`<div class="modal-foot">${footer}</div>`}
    </div>
  </div>`;
}

export function ModalHost() {
  return S.modals.map((m) => html`<${m.C} key=${m.id} id=${m.id} ...${m.props} />`);
}

export function MenuHost() {
  const ref = useRef(null);
  const menu = S.menu;
  useEffect(() => {
    if (!menu) return;
    const el = ref.current;
    // Keep the menu on screen.
    const r = el.getBoundingClientRect();
    el.style.left = Math.max(8, Math.min(menu.x, innerWidth - r.width - 8)) + 'px';
    el.style.top = Math.max(8, Math.min(menu.y, innerHeight - r.height - 8)) + 'px';
    const away = (e) => !el.contains(e.target) && closeMenu();
    const key = (e) => e.key === 'Escape' && closeMenu();
    setTimeout(() => window.addEventListener('mousedown', away), 0);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', closeMenu);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', closeMenu);
    };
  }, [menu]);
  if (!menu) return null;
  return html`<div class="menu" ref=${ref} style=${`left:${menu.x}px;top:${menu.y}px`} role="menu">
    ${menu.items.map((it, i) =>
      it === 'sep' ? html`<div class="menu-sep" key=${i} />`
      : it.header ? html`<div class="menu-header" key=${i}>${it.header}</div>`
      : html`<button key=${i} class=${cls('menu-item', it.danger && 'danger')} role="menuitem" disabled=${it.disabled}
          onClick=${() => { closeMenu(); it.onClick && it.onClick(); }}>
          ${it.icon && html`<${Icon} name=${it.icon} size=${17} />`}<span>${it.label}</span>${it.checked && html`<${Icon} name="check" size=${16} class="menu-check" />`}
        </button>`)}
  </div>`;
}

export const ToastHost = () => html`<div class="toasts">${S.toasts.map((t) => html`<div key=${t.id} class=${'toast ' + t.kind}>
  <${Icon} name=${t.kind === 'error' ? 'circle-alert' : t.kind === 'ok' ? 'circle-check' : 'flame'} size=${18} /><span>${t.text}</span></div>`)}</div>`;

export function Tabs({ tabs, value, onChange, class: c }) {
  return html`<div class=${cls('tabs', c)} role="tablist">${tabs.map((t) => html`<button key=${t.id} role="tab" aria-selected=${value === t.id}
    class=${cls('chip', value === t.id && 'active')} onClick=${() => onChange(t.id)}>${t.icon && html`<${Icon} name=${t.icon} size=${18} />`}${t.label}${t.count ? html`<span class="badge inline">${t.count}</span>` : null}</button>`)}</div>`;
}

// Confirm / prompt dialogs.
export function ConfirmModal({ id, title, text, confirm = 'Confirm', danger, onConfirm }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await onConfirm();
      closeModal(id);
    } catch (e) {
      setBusy(false);
      toast(e.message, 'error');
    }
  };
  return html`<${Modal} id=${id} title=${title} footer=${html`<${Btn} kind="ghost" onClick=${() => closeModal(id)}>Cancel<//><${Btn} kind=${danger ? 'danger' : 'primary'} disabled=${busy} onClick=${go}>${confirm}<//>`}>
    <p class="modal-text">${text}</p><//>`;
}
export function PromptModal({ id, title, label, value = '', placeholder, confirm = 'Save', hint, multiline, maxLength = 100, onSubmit }) {
  const [v, setV] = useState(value);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (e) => {
    e && e.preventDefault();
    setBusy(true);
    try {
      await onSubmit(v.trim());
      closeModal(id);
    } catch (ex) {
      setErr(ex.message);
      setBusy(false);
    }
  };
  return html`<${Modal} id=${id} title=${title} footer=${html`<${Btn} kind="ghost" onClick=${() => closeModal(id)}>Cancel<//><${Btn} kind="primary" disabled=${busy} onClick=${go}>${confirm}<//>`}>
    <form onSubmit=${go}><${Field} label=${label} hint=${hint}>
      ${multiline ? html`<textarea class="input" rows="4" maxlength=${maxLength} value=${v} placeholder=${placeholder} onInput=${(e) => setV(e.target.value)} />`
        : html`<input class="input" autofocus maxlength=${maxLength} value=${v} placeholder=${placeholder} onInput=${(e) => setV(e.target.value)} />`}
    <//>${err && html`<div class="form-error">${err}</div>`}</form><//>`;
}

// Picks an image file, uploads it, and hands back the server path.
export function pickFile(accept = 'image/*', multiple = false) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve(multiple ? [...input.files] : input.files[0] || null);
    input.click();
  });
}
export { changed };
