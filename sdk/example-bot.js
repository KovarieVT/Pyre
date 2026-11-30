// Example Pyre bot. Run it with:
//   PYRE_TOKEN=your-bot-token node sdk/example-bot.js            (macOS / Linux)
//   $env:PYRE_TOKEN="your-bot-token"; node sdk/example-bot.js    (Windows PowerShell)
import { PyreBot } from './pyre-bot.js';

const bot = new PyreBot({ token: process.env.PYRE_TOKEN, server: process.env.PYRE_SERVER || 'http://localhost:7979' });

bot.on('ready', () => console.log(`Signed in as ${bot.user.displayName}, in ${bot.communities.size} communit${bot.communities.size === 1 ? 'y' : 'ies'}.`));

bot.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  const [command, ...rest] = message.content.trim().split(/\s+/);
  if (command === '!ping') await bot.reply(message, 'Pong! 🔥');
  else if (command === '!roll') {
    const sides = Math.min(1000, Math.max(2, parseInt(rest[0], 10) || 6));
    await bot.reply(message, `🎲 ${1 + Math.floor(Math.random() * sides)} (d${sides})`);
  } else if (command === '!help') await bot.reply(message, 'Try `!ping` or `!roll 20`.');
});

bot.on('memberAdd', ({ communityId, member }) => {
  const community = bot.communities.get(communityId);
  const channel = community && community.channels.find((c) => c.type === 'text');
  if (channel && !member.user.bot) bot.send(channel.id, `Welcome to the fire, <@${member.user.id}>!`).catch(() => {});
});

bot.login().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
