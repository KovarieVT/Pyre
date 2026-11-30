# Pyre

**Connect. Chat. Belong.**

Pyre is a chat app in the style of Discord, written from scratch: communities with channels and roles, direct and group messages, friends, voice, video and screen share, a rearrangeable layout, themes, plug-ins and a bot API.

## Install (Windows 10 / 11)

1. Open the [Releases](../../releases) page and download **Pyre-…-Setup.exe**.
2. Run it. Windows may say "Windows protected your PC" because Pyre isn't code-signed yet: click **More info**, then **Run anyway**.
3. Start Pyre, choose **Create an account**, and you're in.

Pyre starts its own server on your PC the first time it runs, so it works straight away with nothing else to set up. Your account, messages and uploads are stored in `%APPDATA%\Pyre`.

### Letting friends connect

Right now the server is in local test mode.

- **Same network (same Wi-Fi or LAN):** in Pyre, open **Settings → Server** and switch on **Let other devices on my network connect**. Pyre shows an address such as `http://192.168.1.20:7979`. Your friend installs Pyre, clicks **Server** on the sign-in screen and enters that address.
- **Over the internet:** the server needs to be hosted somewhere reachable (a rented server, or a tunnel to your PC). The server is one folder and runs anywhere Node 22+ runs: `node server/src/index.js --host 0.0.0.0 --port 7979 --data ./data`. Calls between people on different networks also need a TURN relay for some connections; set one with the `PYRE_ICE` environment variable.

## What's in it

| Area | What works today |
| --- | --- |
| Accounts | Sign up, sign in, profile (avatar, banner, about me), status and custom status, password change |
| Friends | Requests, accept/ignore, remove, block, online list |
| Messages | Direct messages and group chats, replies, edits, reactions, mentions, pins, attachments with previews, typing indicators, unread counts, search |
| Communities | Categories, text and voice channels, invites, public listing in Discover, nicknames, kick and ban |
| Roles | Colors, hoisting, 18 permissions, role hierarchy |
| Voice and video | Voice channels and DM calls with ringing, mute and deafen, camera, screen share, per-person volume, speaking indicators |
| Notifications | Mentions, replies, reactions, friend requests, role changes; sounds, taskbar flash and Windows notifications |
| Library | Recently shared media, saved messages, collections |
| Layout | Drag panels to rearrange them, resize any panel, compact sidebar, presets, top bar on top or bottom |
| Themes | Ember (default), Onyx, Abyss, Daylight; Theme Studio for making your own with color sliders, gradient color combos and live preview; share themes as a code or file; your own background image; custom CSS |
| Plug-ins | Install JavaScript plug-ins from a file; three examples are built in |
| Developer | Developer Mode (copy IDs), applications with bot tokens, a bot library in `sdk/` |

Not built yet: per-channel permission overrides, threads, custom emoji and stickers, message forwarding, server-side voice mixing for very large calls (voice currently connects everyone directly, which suits small groups), mobile apps.

## How it's put together

```
host/        Pyre.exe: a small native Windows program (C#) that opens the window, draws the
             interface with the WebView2 engine built into Windows, runs the local server,
             and adds the tray icon, notifications and title-bar color.
client/      The interface (plain JavaScript modules, no build step). Art in client/assets/art.
server/      The Pyre server: REST API + realtime gateway on Node, data in SQLite.
sdk/         pyre-bot.js, a small library for writing bots, and an example bot.
installer/   The Setup.exe wizard (Inno Setup).
tools/       Demo data seeding and icon generation.
```

Every push to `main` builds the app on GitHub Actions, runs the tests, starts the real `Pyre.exe` to check it loads, and publishes the installer on the Releases page for the version set in `host/Pyre.csproj`.

## Working on Pyre

You need [Node 22+](https://nodejs.org).

```
cd server
npm install
npm start            # serves the API and the interface at http://localhost:7979
npm test             # end-to-end tests of the API and gateway
node ../tools/seed-demo.mjs   # optional: demo people and conversations (sign in as LunaNova / hunter22)
```

Open `http://localhost:7979` in Chrome or Edge to use the interface without building the Windows app. To build `Pyre.exe` yourself, install the .NET SDK and run `dotnet build host/Pyre.csproj -c Release`.

## Plug-ins

A plug-in is one JavaScript file. Install it from **Settings → Plug-ins → Install from file**. Plug-ins run with full access to your account on your device, so only install ones you trust.

```js
export default {
  name: 'Hello',
  version: '1.0.0',
  description: 'Adds /hello',
  start(pyre) {
    pyre.commands.register({ name: 'hello', description: 'Say hello', run: (args) => `Hello ${args || 'world'}! 🔥` });
  },
  stop() {},
};
```

The `pyre` object passed to `start`:

| Member | Purpose |
| --- | --- |
| `pyre.on(event, fn)` | Listen to realtime events (`MESSAGE_CREATE`, `PRESENCE_UPDATE`, `route`, or `*` for all) |
| `pyre.commands.register({ name, description, run(args, ctx) })` | Add a slash command; return text to send it as a message |
| `pyre.messages.beforeSend(fn)` | Change outgoing message text, or return `null` to cancel |
| `pyre.messages.send(channelId, text)` | Send a message |
| `pyre.menus.add('message' \| 'user' \| 'channel', fn)` | Add right-click menu items |
| `pyre.ui.toast(text)`, `pyre.ui.addStyle(css)`, `pyre.ui.addPage({ id, label, icon, render })` | Notifications, styles, sidebar pages |
| `pyre.storage.get(key)`, `pyre.storage.set(key, value)` | Settings saved per plug-in |
| `pyre.api(method, path, body)` | Call the server API as the signed-in user |
| `pyre.me`, `pyre.route`, `pyre.communities` | Read-only state |

Everything a plug-in registers is removed when it is switched off. The built-in examples are in `client/plugins`.

## Bots

Create a bot in **Settings → Developer → New application**, copy its token, and add it to a community you manage. Then:

```js
import { PyreBot } from './sdk/pyre-bot.js';

const bot = new PyreBot({ token: process.env.PYRE_TOKEN, server: 'http://localhost:7979' });
bot.on('messageCreate', (message) => {
  if (message.content === '!ping') bot.reply(message, 'Pong! 🔥');
});
await bot.login();
```

Bots use the same REST API and gateway as the app, with the header `Authorization: Bot <token>`. See `sdk/example-bot.js` and `server/src/api.js` for every route.

## Credits

See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for the open-source components Pyre uses.
