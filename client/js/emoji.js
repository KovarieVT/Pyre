// Emoji picker data: a curated set grouped like most pickers.
const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const split = (s) => [...seg.segment(s)].map((x) => x.segment).filter((x) => x.trim());
export const EMOJI = [
  { id: 'smileys', icon: '😀', label: 'Smileys', list: split('😀😃😄😁😆😅🤣😂🙂🙃😉😊😇🥰😍🤩😘😗😚😙😋😛😜🤪😝🤑🤗🤭🤫🤔🤐🤨😐😑😶😏😒🙄😬🤥😌😔😪🤤😴😷🤒🤕🤢🤮🤧🥵🥶🥴😵🤯🤠🥳😎🤓🧐😕😟🙁😮😯😲😳🥺😦😧😨😰😥😢😭😱😖😣😞😓😩😫🥱😤😡😠🤬😈👿💀💩🤡👹👺👻👽🤖😺😸😹😻😼😽🙀😿😾') },
  { id: 'people', icon: '👋', label: 'People', list: split('👋🤚🖐✋🖖👌🤏✌🤞🤟🤘🤙👈👉👆👇☝👍👎✊👊🤛🤜👏🙌👐🤲🤝🙏✍💅🤳💪🦾🧠👀👁👅👄💋🫶🫡🫠🥹🫣🤌🫰🫵👶🧒👦👧🧑👨👩🧓👴👵🙍🙎🙅🙆💁🙋🧏🙇🤦🤷🧙🧚🧛🧜🧝🧞🧟🥷🦸🦹') },
  { id: 'nature', icon: '🔥', label: 'Nature', list: split('🔥✨⭐🌟💫⚡☄💥🌈☀🌤⛅☁🌧⛈🌩❄☃🌊💧🌙🌚🌝🌞🪐🌍🐶🐱🐭🐹🐰🦊🐻🐼🐨🐯🦁🐮🐷🐸🐵🙈🙉🙊🐔🐧🐦🐤🦆🦅🦉🦇🐺🐗🐴🦄🐝🐛🦋🐌🐞🐢🐍🦎🐙🦑🦀🐠🐬🐳🦈🐊🐉🐲🌵🎄🌲🌳🌴🌱🌿☘🍀🍁🍂🍃🌷🌹🥀🌺🌸🌼🌻') },
  { id: 'food', icon: '🍕', label: 'Food', list: split('🍏🍎🍐🍊🍋🍌🍉🍇🍓🫐🍈🍒🍑🥭🍍🥥🥝🍅🍆🥑🥦🥒🌶🌽🥕🧄🧅🥔🍞🥐🥖🧀🥚🍳🥞🧇🥓🥩🍗🍖🌭🍔🍟🍕🥪🌮🌯🥗🍝🍜🍲🍛🍣🍱🥟🍤🍙🍚🍘🍥🍡🍧🍨🍦🥧🧁🍰🎂🍮🍭🍬🍫🍿🍩🍪🥛☕🍵🧃🥤🧋🍺🍻🥂🍷🥃🍸🍹🍾') },
  { id: 'activity', icon: '🎮', label: 'Activity', list: split('🎮🕹🎲♟🎯🎳🎰🧩⚽🏀🏈⚾🎾🏐🏉🎱🏓🏸🥊🥋⛳🏹🎣🤿🎿🛷🏂🏋🤸🏆🥇🥈🥉🏅🎖🎪🎭🎨🎬🎤🎧🎼🎹🥁🎷🎺🎸🪕🎻🎟🎫') },
  { id: 'objects', icon: '💡', label: 'Objects', list: split('💡🔦🕯💻🖥⌨🖱💾💿📱☎📷📹🎥📺📻⏰⌛⏳💰💎🔧🔨⚒🛠⚙🔩🧲💣🔪🗡⚔🛡🔮🧿💊🩹🧪🔭🔬📚📖📝✏🖊📌📎🔗🔒🔓🔑🗝📦📫📢📣🔔🔕🎁🎈🎉🎊🏮🧸👑💍👓🕶🎒👟🚀🛸✈🚗🏠🏰🗺') },
  { id: 'symbols', icon: '❤️', label: 'Symbols', list: split('❤️🧡💛💚💙💜🖤🤍🤎💔❣💕💞💓💗💖💘💝💯💢💤💦💨🕳💬💭✅❌❓❗‼⁉⚠🚫⛔🔞♻✔➕➖➗✖🔴🟠🟡🟢🔵🟣⚫⚪🟥🟧🟨🟩🟦🟪⬛⬜🔺🔻🔸🔹🔶🔷🆗🆒🆕🆙🔝🔜🏳🏴🏁🚩') },
];
export const QUICK_REACTIONS = ['🔥', '❤️', '😂', '👍', '😮', '😢'];
