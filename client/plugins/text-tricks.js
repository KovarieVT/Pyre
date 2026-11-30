// Built-in example plug-in: shows the beforeSend hook and a message menu item.
const SHORTCUTS = { ':fire:': '🔥', ':heart:': '❤️', ':tada:': '🎉', ':skull:': '💀', ':eyes:': '👀', ':100:': '💯', ':wave:': '👋', ':thumbsup:': '👍', '->': '→', '<-': '←' };
export default {
  name: 'Text Tricks',
  version: '1.0.0',
  author: 'Pyre',
  description: 'Turns shortcuts like :fire: and -> into symbols as you send, and adds "Quote" to the message menu.',
  start(pyre) {
    pyre.messages.beforeSend((content) => {
      // Leave code alone.
      if (content.includes('`')) return content;
      for (const [k, v] of Object.entries(SHORTCUTS)) content = content.split(k).join(v);
      return content;
    });
    pyre.menus.add('message', (m) =>
      m.content ? [{ label: 'Quote', icon: 'message-square', onClick: () => pyre.messages.send(m.channelId, `> ${m.content.split('\n').join('\n> ')}\n`) }] : []);
  },
};
