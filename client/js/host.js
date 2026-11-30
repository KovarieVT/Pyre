// Bridge to the Windows host app (Pyre.exe). In a plain browser every call is a no-op.
const wv = window.chrome && window.chrome.webview;
const listeners = new Set();
export const host = {
  available: !!wv,
  // Filled in by the host: app version, local server status, LAN addresses, close-to-tray.
  state: { version: '', localServer: false, lan: false, port: 7979, serverRunning: false, addresses: [], closeToTray: true, autoStart: false },
  send(type, data = {}) {
    if (wv) wv.postMessage({ type, ...data });
  },
  on(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};
if (wv) {
  wv.addEventListener('message', (e) => {
    const m = e.data;
    if (m && m.type === 'state') Object.assign(host.state, m);
    for (const fn of listeners) fn(m);
  });
  host.send('ready', { secure: window.isSecureContext, href: location.href });
}
