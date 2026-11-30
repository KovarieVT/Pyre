// Client plug-ins: small ES modules that extend Pyre on this device (commands, message hooks,
// menu items, pages, styles). Built-in examples live in client/plugins; users can install their own.
import { S, bus, toast, setPref, changed, go } from './store.js';
import { api } from './api.js';

const BUILTIN = ['quick-commands', 'text-tricks', 'gateway-log'];
const STORE_KEY = 'pyre.userPlugins';
const beforeSend = [];
const menus = [];
const readUser = () => {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
  } catch {
    return [];
  }
};

export const plugins = {
  list: [], // { id, source, meta, enabled, error, running, cleanup, module }
  commands: new Map(),
  pages: [], // { id, pluginId, label, icon, render }
  transformOutgoing(content, ctx) {
    for (const h of beforeSend) {
      try {
        const out = h.fn(content, ctx);
        if (out === null || out === false) return null;
        if (typeof out === 'string') content = out;
      } catch (e) {
        console.error('[plugin]', h.plugin.id, e);
      }
    }
    return content;
  },
  menuItems(kind, target) {
    const items = [];
    for (const h of menus) {
      if (h.kind !== kind) continue;
      try {
        items.push(...(h.fn(target) || []));
      } catch (e) {
        console.error('[plugin]', h.plugin.id, e);
      }
    }
    return items;
  },

  async init() {
    for (const name of BUILTIN) await register({ id: 'builtin:' + name, source: 'builtin', url: new URL(`../plugins/${name}.js`, import.meta.url).href });
    for (const p of readUser()) await register({ id: p.id, source: 'user', code: p.code, file: p.file });
    changed();
  },
  // Installs a plug-in from JavaScript source text. Throws if it isn't a valid plug-in.
  async install(code, file = 'plugin.js') {
    const id = 'user:' + file.replace(/\.m?js$/i, '').replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
    const existing = plugins.list.find((p) => p.id === id);
    if (existing) await plugins.uninstall(id);
    const p = await register({ id, source: 'user', code, file });
    if (p.error) {
      plugins.list = plugins.list.filter((x) => x !== p);
      throw new Error(p.error);
    }
    localStorage.setItem(STORE_KEY, JSON.stringify([...readUser().filter((x) => x.id !== id), { id, file, code }]));
    await plugins.setEnabled(id, true);
    return p;
  },
  async uninstall(id) {
    const p = plugins.list.find((x) => x.id === id);
    if (!p || p.source !== 'user') return;
    stop(p);
    plugins.list = plugins.list.filter((x) => x !== p);
    localStorage.setItem(STORE_KEY, JSON.stringify(readUser().filter((x) => x.id !== id)));
    const { [id]: _, ...rest } = S.prefs.plugins;
    setPref('plugins', rest);
  },
  async setEnabled(id, on) {
    const p = plugins.list.find((x) => x.id === id);
    if (!p) return;
    setPref('plugins', { ...S.prefs.plugins, [id]: !!on });
    if (on) start(p);
    else stop(p);
    changed();
  },
};

async function register({ id, source, url, code, file }) {
  const p = { id, source, file, meta: { name: file || id, version: '', author: '', description: '' }, enabled: false, running: false, error: '', cleanup: [], module: null };
  plugins.list.push(p);
  try {
    const src = url || URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const mod = await import(src);
    if (!url) URL.revokeObjectURL(src);
    const def = mod.default;
    if (!def || typeof def.start !== 'function' || !def.name) throw new Error('A plug-in must "export default { name, start(pyre) { ... } }"');
    p.module = def;
    p.meta = { name: String(def.name), version: String(def.version || ''), author: String(def.author || ''), description: String(def.description || '') };
    if (S.prefs.plugins[id]) start(p);
  } catch (e) {
    p.error = e.message || String(e);
  }
  return p;
}

function start(p) {
  if (p.running || !p.module) return;
  p.error = '';
  try {
    p.module.start(makeApi(p));
    p.running = true;
  } catch (e) {
    p.error = e.message || String(e);
    stop(p);
    toast(`Plug-in "${p.meta.name}" failed to start: ${p.error}`, 'error');
  }
}
function stop(p) {
  try {
    if (p.running && p.module && typeof p.module.stop === 'function') p.module.stop();
  } catch (e) {
    console.error('[plugin]', p.id, e);
  }
  for (const fn of p.cleanup.splice(0)) {
    try {
      fn();
    } catch {}
  }
  p.running = false;
}

// The object every plug-in receives in start(pyre). Everything registered through it is undone on stop.
function makeApi(p) {
  const track = (fn) => (p.cleanup.push(fn), fn);
  const prefix = `pyre.plugin.${p.id}.`;
  return {
    apiVersion: 1,
    plugin: { id: p.id, ...p.meta },
    // Gateway and app events: MESSAGE_CREATE, PRESENCE_UPDATE, route, ... ('*' for all).
    on: (type, fn) => track(bus.on(type, fn)),
    commands: {
      register(cmd) {
        const name = String(cmd.name || '').toLowerCase();
        if (!/^[a-z0-9_-]{1,32}$/.test(name) || typeof cmd.run !== 'function') throw new Error('Commands need a name (a-z, 0-9, - or _) and a run(args, ctx) function');
        plugins.commands.set(name, { name, description: String(cmd.description || ''), run: cmd.run });
        track(() => plugins.commands.delete(name));
      },
    },
    messages: {
      // fn(content, ctx) returns new text, or null to cancel sending.
      beforeSend(fn) {
        const h = { fn, plugin: p };
        beforeSend.push(h);
        track(() => beforeSend.splice(beforeSend.indexOf(h), 1));
      },
      send: (channelId, content) => api('POST', `/channels/${channelId}/messages`, { content }),
    },
    menus: {
      // kind: 'message' | 'user' | 'channel'; fn(target) returns [{ label, icon, onClick }].
      add(kind, fn) {
        const h = { kind, fn, plugin: p };
        menus.push(h);
        track(() => menus.splice(menus.indexOf(h), 1));
      },
    },
    ui: {
      toast,
      addStyle(css) {
        const el = document.createElement('style');
        el.dataset.plugin = p.id;
        el.textContent = css;
        document.head.appendChild(el);
        track(() => el.remove());
        return el;
      },
      // Adds an entry to the sidebar; render(container) fills the page and may return a cleanup function.
      addPage({ id, label, icon = 'puzzle', render }) {
        const page = { id: `${p.id}/${id}`, pluginId: p.id, label, icon, render };
        plugins.pages.push(page);
        changed();
        track(() => {
          plugins.pages = plugins.pages.filter((x) => x !== page);
          if (S.route.page === 'plugin' && S.route.pluginPage === page.id) go({ page: 'home' });
          changed();
        });
      },
    },
    storage: {
      get(key, fallback = null) {
        try {
          const v = localStorage.getItem(prefix + key);
          return v == null ? fallback : JSON.parse(v);
        } catch {
          return fallback;
        }
      },
      set: (key, value) => localStorage.setItem(prefix + key, JSON.stringify(value)),
    },
    api: (method, path, body) => api(method, path, body),
    get me() {
      return S.me;
    },
    get route() {
      return { ...S.route };
    },
    get communities() {
      return [...S.communities.values()].map((c) => ({ id: c.id, name: c.name, channels: c.channels.map((ch) => ({ ...ch })) }));
    },
  };
}
