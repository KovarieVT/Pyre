// Pyre client entry point.
import { html, render } from './lib.js';
import { S, boot, changed, bus } from './store.js';
import { host } from './host.js';
import { plugins } from './plugins.js';
import { voice } from './voice.js';
import { App } from './ui/shell.js';

render(html`<${App} />`, document.getElementById('root'));
host.on(() => changed());
boot();
plugins.init();

// Handy in the developer tools console, and for plug-in authors poking around.
window.pyre = { state: S, bus, plugins, voice, host };
