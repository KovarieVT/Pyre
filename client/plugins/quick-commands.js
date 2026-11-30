// Built-in example plug-in: a few slash commands.
export default {
  name: 'Quick Commands',
  version: '1.0.0',
  author: 'Pyre',
  description: 'Adds /shrug, /tableflip, /unflip, /roll and /me.',
  start(pyre) {
    const add = (name, description, run) => pyre.commands.register({ name, description, run });
    add('shrug', 'Appends ¯\\_(ツ)_/¯ to your message', (args) => `${args} ¯\\_(ツ)_/¯`.trim());
    add('tableflip', 'Appends (╯°□°)╯︵ ┻━┻', (args) => `${args} (╯°□°)╯︵ ┻━┻`.trim());
    add('unflip', 'Appends ┬─┬ノ( º _ ºノ)', (args) => `${args} ┬─┬ノ( º _ ºノ)`.trim());
    add('me', 'Says something in italics', (args) => (args ? `*${args}*` : ''));
    add('roll', 'Rolls dice, e.g. /roll 2d6', (args) => {
      const m = /^(\d{1,2})?d(\d{1,4})$/i.exec(args.trim() || 'd6');
      if (!m) throw new Error('Use it like /roll 2d6');
      const rolls = Array.from({ length: Number(m[1] || 1) }, () => 1 + Math.floor(Math.random() * Number(m[2])));
      return `🎲 rolled ${rolls.join(' + ')}${rolls.length > 1 ? ` = **${rolls.reduce((a, b) => a + b, 0)}**` : ''}`;
    });
  },
};
