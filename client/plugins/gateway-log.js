// Built-in example plug-in for developers: a page that lists live gateway events.
export default {
  name: 'Gateway Log',
  version: '1.0.0',
  author: 'Pyre',
  description: 'Adds a sidebar page that shows every realtime event as it arrives. Handy when writing plug-ins or bots.',
  start(pyre) {
    const events = [];
    let paint = null;
    pyre.on('*', (data, type) => {
      if (!/^[A-Z_]+$/.test(type)) return;
      events.unshift({ type, data, at: new Date() });
      events.length = Math.min(events.length, 200);
      if (paint) paint();
    });
    pyre.ui.addPage({
      id: 'log', label: 'Gateway Log', icon: 'terminal',
      render(el) {
        el.innerHTML = '<div class="page-head"><div><h1 class="page-title">Gateway Log</h1><p class="page-sub">Live events from the server, newest first.</p></div></div><div class="devlog"></div>';
        const list = el.querySelector('.devlog');
        paint = () => {
          list.textContent = '';
          for (const e of events.slice(0, 100)) {
            const row = document.createElement('details');
            const sum = document.createElement('summary');
            sum.textContent = `${e.at.toLocaleTimeString()}  ${e.type}`;
            const pre = document.createElement('pre');
            pre.textContent = JSON.stringify(e.data, null, 2);
            row.append(sum, pre);
            list.append(row);
          }
          if (!events.length) list.textContent = 'Waiting for events…';
        };
        paint();
        return () => (paint = null);
      },
    });
  },
};
