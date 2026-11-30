// Chat: message list, message rendering, composer, emoji picker.
import { html, cls, useState, useEffect, useLayoutEffect, useRef, fmtMessageTime, fmtDayLabel, fmtBytes, copyText, plainText } from '../lib.js';
import { S, bus, chan, userOf, nameIn, roleColor, can, loadMessages, openMenu, openModal, closeModal, toast, run, changed } from '../store.js';
import { api, upload, fileUrl, imageSize } from '../api.js';
import { Icon, Avatar, IconBtn, Btn, Modal, Spinner, Empty, ConfirmModal, PromptModal, pickFile } from './common.js';
import { EMOJI, QUICK_REACTIONS } from '../emoji.js';
import { plugins } from '../plugins.js';
import { host } from '../host.js';
import { openProfile } from './dialogs.js';

// ------------------------------------------------------------------ message text formatting
const RX = /(```[\s\S]+?```)|(`[^`\n]+`)|(\*\*[^\n]+?\*\*)|(__[^\n]+?__)|(~~[^\n]+?~~)|(\|\|[^\n]+?\|\|)|(\*[^*\n]+?\*)|(<@\d+>)|(@everyone|@here)|(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])|(\n)/g;
const openLink = (e) => {
  if (host.available) {
    e.preventDefault();
    host.send('openExternal', { url: e.currentTarget.href });
  }
};
export function renderText(text, community) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(RX)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    last = m.index + m[0].length;
    const t = m[0];
    if (m[1]) out.push(html`<pre class="code-block"><code>${t.slice(3, -3).replace(/^\w*\n/, '')}</code></pre>`);
    else if (m[2]) out.push(html`<code class="code-inline">${t.slice(1, -1)}</code>`);
    else if (m[3]) out.push(html`<strong>${renderText(t.slice(2, -2), community)}</strong>`);
    else if (m[4]) out.push(html`<u>${renderText(t.slice(2, -2), community)}</u>`);
    else if (m[5]) out.push(html`<s>${renderText(t.slice(2, -2), community)}</s>`);
    else if (m[6]) out.push(html`<span class="spoiler" onClick=${(e) => e.currentTarget.classList.add('shown')}>${renderText(t.slice(2, -2), community)}</span>`);
    else if (m[7]) out.push(html`<em>${renderText(t.slice(1, -1), community)}</em>`);
    else if (m[8]) {
      const u = S.users.get(t.slice(2, -1));
      out.push(u ? html`<span class=${cls('mention', u.id === S.me.id && 'me')} onClick=${() => openProfile(u.id, community)}>@${nameIn(community, u)}</span>` : t);
    } else if (m[9]) out.push(html`<span class="mention me">${t}</span>`);
    else if (m[10]) out.push(html`<a href=${t} target="_blank" rel="noopener noreferrer" onClick=${openLink}>${t}</a>`);
    else if (m[11]) out.push(html`<br />`);
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\s){1,12}$/u;

// ------------------------------------------------------------------ attachments
function Lightbox({ id, src, name }) {
  return html`<${Modal} id=${id} bare title=${name}><div class="lightbox" onClick=${() => closeModal(id)}><img src=${src} alt=${name} /></div><//>`;
}
function Attachment({ a }) {
  const src = fileUrl(a.url);
  const type = a.contentType || '';
  if (type.startsWith('image/') && !type.includes('svg')) {
    const ratio = a.width && a.height ? `${a.width} / ${a.height}` : null;
    return html`<button class="attach-img" style=${ratio ? `aspect-ratio:${ratio};width:${Math.min(420, a.width)}px` : ''} onClick=${() => openModal(Lightbox, { src, name: a.name })}>
      <img src=${src} alt=${a.name} loading="lazy" /></button>`;
  }
  if (type.startsWith('video/')) return html`<video class="attach-video" src=${src} controls preload="metadata" />`;
  if (type.startsWith('audio/')) return html`<div class="attach-file"><${Icon} name="music" /><div class="attach-meta"><b>${a.name}</b><audio src=${src} controls preload="none" /></div></div>`;
  return html`<a class="attach-file" href=${src} download=${a.name} target="_blank" rel="noopener" onClick=${openLink}>
    <${Icon} name="file" size=${26} /><div class="attach-meta"><b>${a.name}</b><span>${fmtBytes(a.size)}</span></div><${Icon} name="download" /></a>`;
}

// ------------------------------------------------------------------ emoji picker
const recentEmoji = () => {
  try {
    return JSON.parse(localStorage.getItem('pyre.emoji') || '[]');
  } catch {
    return [];
  }
};
export function EmojiPicker({ onPick, onClose }) {
  const [cat, setCat] = useState('smileys');
  const ref = useRef(null);
  useEffect(() => {
    const away = (e) => ref.current && !ref.current.contains(e.target) && onClose();
    setTimeout(() => window.addEventListener('mousedown', away), 0);
    return () => window.removeEventListener('mousedown', away);
  }, []);
  const pick = (e) => {
    localStorage.setItem('pyre.emoji', JSON.stringify([e, ...recentEmoji().filter((x) => x !== e)].slice(0, 16)));
    onPick(e);
  };
  const recent = recentEmoji();
  return html`<div class="emoji-picker" ref=${ref}>
    <div class="emoji-cats">${EMOJI.map((c) => html`<button key=${c.id} class=${cls(cat === c.id && 'active')} title=${c.label} onClick=${() => setCat(c.id)}>${c.icon}</button>`)}</div>
    <div class="emoji-grid">
      ${recent.length > 0 && html`<div class="emoji-label">Recent</div>${recent.map((e) => html`<button key=${'r' + e} onClick=${() => pick(e)}>${e}</button>`)}`}
      <div class="emoji-label">${EMOJI.find((c) => c.id === cat).label}</div>
      ${EMOJI.find((c) => c.id === cat).list.map((e) => html`<button key=${e} onClick=${() => pick(e)}>${e}</button>`)}
    </div>
  </div>`;
}

// ------------------------------------------------------------------ one message
const SYSTEM = {
  join: ['door-open', 'joined the community. Welcome!'],
  pin: ['pin', 'pinned a message to this channel.'],
  recipient_add: ['user-plus', 'was added to the group.'],
  recipient_remove: ['log-out', 'left the group.'],
};
const toggleReaction = (m, emoji) => {
  const mine = m.reactions.some((r) => r.emoji === emoji && r.users.includes(S.me.id));
  return run(() => api(mine ? 'DELETE' : 'PUT', `/channels/${m.channelId}/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`));
};
const toggleSaved = async (m) => {
  if (m.saved) {
    await run(() => api('DELETE', `/saved/${m.id}`), 'Removed from your Library');
    m.saved = false;
    return changed();
  }
  openModal(PromptModal, {
    title: 'Save to Library', label: 'Collection (optional)', placeholder: 'e.g. Favorites', confirm: 'Save', maxLength: 40,
    hint: 'Saved messages appear in Library. Leave this empty to save without a collection.',
    onSubmit: async (collection) => {
      await api('PUT', `/saved/${m.id}`, { collection });
      m.saved = true;
      toast('Saved to your Library', 'ok');
      changed();
    },
  });
};

function Message({ m, prev, community, onReply }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [picker, setPicker] = useState(false);
  const author = userOf(m.author);
  const own = author.id === S.me.id;
  const name = nameIn(community, author);
  if (m.type !== 'default') {
    const [icon, text] = SYSTEM[m.type] || ['info', m.content];
    return html`<div class="sys-msg"><${Icon} name=${icon} size=${16} /><span><b onClick=${() => openProfile(author.id, community)}>${name}</b> ${text}</span><time>${fmtMessageTime(m.createdAt)}</time></div>`;
  }
  const grouped = prev && prev.type === 'default' && prev.author.id === author.id && !m.replyTo && m.createdAt - prev.createdAt < 5 * 60000;
  const canManage = community && can(community, 'MANAGE_MESSAGES');
  const saveEdit = async () => {
    const text = draft.trim();
    if (text && text !== m.content) await run(() => api('PATCH', `/channels/${m.channelId}/messages/${m.id}`, { content: text }));
    setEditing(false);
  };
  const startEdit = () => {
    setDraft(m.content);
    setEditing(true);
  };
  const del = () => openModal(ConfirmModal, {
    title: 'Delete message', text: 'This message will be removed for everyone. This can\'t be undone.', confirm: 'Delete', danger: true,
    onConfirm: () => api('DELETE', `/channels/${m.channelId}/messages/${m.id}`),
  });
  const menu = (e) => openMenu(e, [
    { label: 'Reply', icon: 'reply', onClick: () => onReply(m) },
    own && { label: 'Edit', icon: 'pencil', onClick: startEdit },
    (!community || canManage) && { label: m.pinned ? 'Unpin' : 'Pin', icon: 'pin', onClick: () => run(() => api(m.pinned ? 'DELETE' : 'PUT', `/channels/${m.channelId}/pins/${m.id}`)) },
    { label: m.saved ? 'Remove from Library' : 'Save to Library', icon: 'bookmark', onClick: () => toggleSaved(m) },
    m.content && { label: 'Copy text', icon: 'copy', onClick: () => copyText(m.content) },
    ...plugins.menuItems('message', m),
    S.prefs.devMode && { label: 'Copy message ID', icon: 'code', onClick: () => copyText(m.id).then(() => toast('Copied message ID')) },
    (own || canManage) && 'sep',
    (own || canManage) && { label: 'Delete', icon: 'trash-2', danger: true, onClick: del },
  ]);
  const bigEmoji = m.content && EMOJI_ONLY.test(m.content) && !m.attachments.length;
  return html`<div class=${cls('msg', own && 'own', grouped && 'grouped', m.mentions.includes(S.me.id) && 'mentioned')} onContextMenu=${menu} data-id=${m.id}>
    <div class="msg-avatar">${!grouped && html`<${Avatar} user=${author} size=${own ? 52 : 56} status=${!author.bot} onClick=${() => openProfile(author.id, community)} />`}</div>
    <div class="msg-main">
      ${!grouped && html`<div class="msg-meta">
        ${!own && html`<b class="msg-name" style=${roleColor(community, author.id) ? `color:${roleColor(community, author.id)}` : ''} onClick=${() => openProfile(author.id, community)}>${name}</b>`}
        ${author.bot && html`<span class="tag">BOT</span>`}
        <time title=${new Date(m.createdAt).toLocaleString()}>${fmtMessageTime(m.createdAt)}</time>
        ${m.pinned && html`<${Icon} name="pin" size=${13} class="msg-pin" />`}
      </div>`}
      ${m.replyTo && html`<div class="msg-reply"><${Icon} name="reply" size=${14} />
        ${m.replyTo.deleted ? html`<i>Original message was deleted</i>` : html`<b>${nameIn(community, m.replyTo.author)}</b><span>${plainText(m.replyTo.content, (id) => (S.users.get(id) || {}).displayName || 'someone') || 'Attachment'}</span>`}</div>`}
      ${editing ? html`<div class="msg-edit">
          <textarea class="input" rows="2" value=${draft} onInput=${(e) => setDraft(e.target.value)}
            onKeyDown=${(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveEdit(); } else if (e.key === 'Escape') setEditing(false); }} ref=${(el) => el && el.focus()} />
          <span class="field-hint">Enter to save, Esc to cancel</span></div>`
        : m.content && html`<div class=${cls('bubble', bigEmoji && 'big-emoji')}>${renderText(m.content, community)}${m.editedAt && html`<span class="edited" title=${new Date(m.editedAt).toLocaleString()}>(edited)</span>`}</div>`}
      ${m.attachments.length > 0 && html`<div class="attachments">${m.attachments.map((a) => html`<${Attachment} key=${a.url} a=${a} />`)}</div>`}
      ${m.reactions.length > 0 && html`<div class="reactions">
        ${m.reactions.map((r) => html`<button key=${r.emoji} class=${cls('reaction', r.users.includes(S.me.id) && 'mine')}
          title=${r.users.map((id) => (S.users.get(id) ? nameIn(community, S.users.get(id)) : 'Someone')).join(', ')} onClick=${() => toggleReaction(m, r.emoji)}>
          <span>${r.emoji}</span><b>${r.users.length}</b></button>`)}
        <button class="reaction add" title="Add reaction" onClick=${() => setPicker(!picker)}><${Icon} name="smile-plus" size=${17} /></button>
      </div>`}
      ${picker && html`<div class="picker-anchor"><${EmojiPicker} onPick=${(e) => { setPicker(false); toggleReaction(m, e); }} onClose=${() => setPicker(false)} /></div>`}
    </div>
    ${!editing && html`<div class="msg-actions">
      ${QUICK_REACTIONS.slice(0, 3).map((e) => html`<button key=${e} class="quick" title=${'React with ' + e} onClick=${() => toggleReaction(m, e)}>${e}</button>`)}
      <${IconBtn} icon="smile-plus" label="Add reaction" size=${17} class="plain" onClick=${() => setPicker(!picker)} />
      <${IconBtn} icon="reply" label="Reply" size=${17} class="plain" onClick=${() => onReply(m)} />
      <${IconBtn} icon="ellipsis" label="More" size=${17} class="plain" onClick=${menu} />
    </div>`}
  </div>`;
}

// ------------------------------------------------------------------ message list
function MessageList({ channelId, community, intro, onReply }) {
  const st = S.messages.get(channelId) || { list: [], loaded: false, loading: true, hasMore: true };
  const ref = useRef(null);
  const stick = useRef(true);
  const anchor = useRef({ first: null, height: 0 });
  const first = st.list.length ? st.list[0].id : null;
  const last = st.list.length ? st.list[st.list.length - 1].id : null;
  useLayoutEffect(() => {
    stick.current = true;
  }, [channelId]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Older messages were added on top: keep the same message under the cursor.
    if (anchor.current.first && first !== anchor.current.first && !stick.current) el.scrollTop += el.scrollHeight - anchor.current.height;
    if (stick.current) el.scrollTop = el.scrollHeight;
    anchor.current = { first, height: el.scrollHeight };
  });
  const onScroll = () => {
    const el = ref.current;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
    if (el.scrollTop < 120 && st.loaded && st.hasMore && !st.loading) loadMessages(channelId, true);
  };
  const onLoad = () => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  };
  const rows = [];
  let prev = null;
  for (const m of st.list) {
    if (!prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString()) {
      rows.push(html`<div class="day-divider" key=${'d' + m.id}><span>${fmtDayLabel(m.createdAt)}</span></div>`);
      prev = null;
    }
    rows.push(html`<${Message} key=${m.id} m=${m} prev=${prev} community=${community} onReply=${onReply} />`);
    prev = m;
  }
  return html`<div class="chat-scroll" ref=${ref} onScroll=${onScroll} onLoadCapture=${onLoad} data-last=${last}>
    ${st.loading && html`<div class="chat-loading"><${Spinner} /></div>`}
    ${st.loaded && !st.hasMore && intro}
    ${rows}
    ${st.loaded && !st.list.length && !intro && html`<${Empty} icon="message-circle" title="No messages yet">Say something to get the fire going.<//>`}
  </div>`;
}

// ------------------------------------------------------------------ composer
function Composer({ channelId, community, placeholder, reply, onClearReply }) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]); // { file, progress }
  const [sending, setSending] = useState(false);
  const [picker, setPicker] = useState(false);
  const [suggest, setSuggest] = useState(null); // { kind: 'mention' | 'command', items, index, start }
  const ta = useRef(null);
  const lastTyping = useRef(0);
  const info = chan(channelId);
  const people = () => (community ? [...community.members.values()].map((m) => m.user) : info.channel.recipients).filter((u) => u.id !== S.me.id);

  useEffect(() => {
    setText(drafts.get(channelId) || '');
    setFiles([]);
    setSuggest(null);
    if (ta.current) ta.current.focus();
  }, [channelId]);
  useEffect(() => {
    if (reply && ta.current) ta.current.focus();
  }, [reply]);
  // Files dropped anywhere on the chat panel land here.
  useEffect(() => bus.on('chat.drop', (d) => d.channelId === channelId && addFiles(d.files)), [channelId]);
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(200, el.scrollHeight) + 'px';
  }, [text]);

  const addFiles = (list) => {
    const max = (S.meta && S.meta.limits.upload) || 25 * 1024 * 1024;
    const okFiles = [];
    for (const f of list) {
      if (f.size > max) toast(`${f.name} is larger than ${fmtBytes(max)}`, 'error');
      else okFiles.push({ file: f, progress: 0, preview: f.type.startsWith('image/') ? URL.createObjectURL(f) : null });
    }
    setFiles((cur) => [...cur, ...okFiles].slice(0, 10));
  };
  const updateSuggest = (value, caret) => {
    const before = value.slice(0, caret);
    const at = /(^|\s)@([a-zA-Z0-9_.]{0,32})$/.exec(before);
    if (at) {
      const term = at[2].toLowerCase();
      const items = people().filter((u) => u.username.toLowerCase().includes(term) || (u.displayName || '').toLowerCase().includes(term)).slice(0, 6);
      return setSuggest(items.length ? { kind: 'mention', items, index: 0, start: caret - at[2].length - 1 } : null);
    }
    const cmd = /^\/([a-z0-9_-]*)$/i.exec(before);
    if (cmd) {
      const items = [...plugins.commands.values()].filter((c) => c.name.startsWith(cmd[1].toLowerCase())).slice(0, 6);
      return setSuggest(items.length ? { kind: 'command', items, index: 0, start: 0 } : null);
    }
    setSuggest(null);
  };
  const applySuggest = (item) => {
    const el = ta.current;
    const caret = el.selectionStart;
    const insert = suggest.kind === 'mention' ? `@${item.username} ` : `/${item.name} `;
    const next = text.slice(0, suggest.start) + insert + text.slice(caret);
    setText(next);
    setSuggest(null);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = suggest.start + insert.length;
    });
  };
  const onInput = (e) => {
    const v = e.target.value;
    setText(v);
    drafts.set(channelId, v);
    updateSuggest(v, e.target.selectionStart);
    if (v.trim() && Date.now() - lastTyping.current > 3000) {
      lastTyping.current = Date.now();
      api('POST', `/channels/${channelId}/typing`).catch(() => {});
    }
  };
  const send = async () => {
    if (sending) return;
    let content = text.trim();
    if (!content && !files.length) return;
    // Slash commands registered by plug-ins.
    const cmd = /^\/([a-z0-9_-]+)(?:\s+([\s\S]*))?$/i.exec(content);
    if (cmd && plugins.commands.has(cmd[1].toLowerCase())) {
      try {
        const out = await plugins.commands.get(cmd[1].toLowerCase()).run(cmd[2] || '', { channelId, community });
        if (typeof out !== 'string') {
          setText('');
          drafts.delete(channelId);
          return;
        }
        content = out;
      } catch (e) {
        return toast(`/${cmd[1]} failed: ${e.message}`, 'error');
      }
    }
    content = plugins.transformOutgoing(content, { channelId, community });
    if (content == null) return;
    // "@username" typed by hand becomes a real mention.
    const byName = new Map(people().map((u) => [u.username.toLowerCase(), u.id]));
    content = content.replace(/(^|\s)@([a-zA-Z0-9_.]{2,32})/g, (all, sp, name) => (byName.has(name.toLowerCase()) ? `${sp}<@${byName.get(name.toLowerCase())}>` : all));
    setSending(true);
    try {
      const attachments = [];
      for (const f of files) {
        const size = await imageSize(f.file);
        const up = await upload(f.file, (p) => {
          f.progress = p;
          setFiles((cur) => [...cur]);
        });
        attachments.push({ ...up, ...size });
      }
      await api('POST', `/channels/${channelId}/messages`, { content, attachments, replyTo: reply ? reply.id : undefined });
      lastTyping.current = 0;
      setText('');
      drafts.delete(channelId);
      setFiles([]);
      onClearReply();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setSending(false);
      if (ta.current) ta.current.focus();
    }
  };
  const onKeyDown = (e) => {
    if (suggest) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = suggest.items.length;
        return setSuggest({ ...suggest, index: (suggest.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n });
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        return applySuggest(suggest.items[suggest.index]);
      }
      if (e.key === 'Escape') return setSuggest(null);
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    } else if (e.key === 'Escape' && reply) onClearReply();
  };
  const onPaste = (e) => {
    const list = [...(e.clipboardData ? e.clipboardData.files : [])];
    if (list.length) {
      e.preventDefault();
      addFiles(list);
    }
  };
  const insertEmoji = (emo) => {
    const el = ta.current;
    const pos = el ? el.selectionStart : text.length;
    setText(text.slice(0, pos) + emo + text.slice(pos));
    setPicker(false);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.selectionStart = el.selectionEnd = pos + emo.length;
    });
  };

  if (community && !can(community, 'SEND_MESSAGES')) {
    return html`<div class="composer disabled"><${Icon} name="lock" size=${18} /><span>You don't have permission to send messages in this channel.</span></div>`;
  }
  const canAttach = !community || can(community, 'ATTACH_FILES');
  return html`<div class="composer-wrap">
    ${suggest && html`<div class="suggest">${suggest.items.map((it, i) => html`<button key=${it.id || it.name} class=${cls(i === suggest.index && 'active')} onMouseDown=${(e) => { e.preventDefault(); applySuggest(it); }}>
      ${suggest.kind === 'mention' ? html`<${Avatar} user=${it} size=${24} /><b>${nameIn(community, it)}</b><span>@${it.username}</span>` : html`<b>/${it.name}</b><span>${it.description}</span>`}</button>`)}</div>`}
    ${reply && html`<div class="reply-bar"><${Icon} name="reply" size=${15} /><span>Replying to <b>${nameIn(community, reply.author)}</b></span>
      <button class="icon-btn plain" onClick=${onClearReply} aria-label="Cancel reply"><${Icon} name="x" size=${16} /></button></div>`}
    ${files.length > 0 && html`<div class="pending-files">${files.map((f, i) => html`<div class="pending-file" key=${i}>
      ${f.preview ? html`<img src=${f.preview} alt="" />` : html`<${Icon} name="file" size=${26} />`}
      <span>${f.file.name}</span>
      ${sending ? html`<div class="progress"><i style=${`width:${Math.round(f.progress * 100)}%`} /></div>`
        : html`<button class="icon-btn plain" aria-label="Remove" onClick=${() => setFiles(files.filter((x) => x !== f))}><${Icon} name="x" size=${15} /></button>`}
    </div>`)}</div>`}
    <div class="composer">
      ${canAttach && html`<${IconBtn} icon="plus" label="Attach files" class="composer-btn" onClick=${async () => addFiles((await pickFile('*/*', true)) || [])} />`}
      <textarea ref=${ta} class="composer-input" rows="1" placeholder=${placeholder} value=${text} maxlength="4000"
        onInput=${onInput} onKeyDown=${onKeyDown} onPaste=${onPaste} />
      <div class="picker-anchor up">${picker && html`<${EmojiPicker} onPick=${insertEmoji} onClose=${() => setPicker(false)} />`}</div>
      <${IconBtn} icon="smile" label="Emoji" class="composer-btn" onClick=${() => setPicker(!picker)} />
      <button class="send-btn" disabled=${sending || (!text.trim() && !files.length)} onClick=${send} aria-label="Send">
        ${sending ? html`<${Spinner} size=${18} />` : html`<${Icon} name="send-horizontal" size=${22} />`}</button>
    </div>
  </div>`;
}
const drafts = new Map();

function Typing({ channelId, community }) {
  const t = S.typing.get(channelId);
  const names = t ? [...t.keys()].map((id) => S.users.get(id)).filter(Boolean).map((u) => nameIn(community, u)) : [];
  return html`<div class="typing">${names.length > 0 && html`<span class="typing-dots"><i /><i /><i /></span>
    <span>${names.length > 3 ? 'Several people are typing…' : `${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} typing…`}</span>`}</div>`;
}

function PinsModal({ id, channelId, community }) {
  const [pins, setPins] = useState(null);
  useEffect(() => {
    api('GET', `/channels/${channelId}/pins`).then(setPins).catch((e) => toast(e.message, 'error'));
  }, []);
  return html`<${Modal} id=${id} title="Pinned messages">
    ${!pins ? html`<${Spinner} />` : !pins.length ? html`<${Empty} icon="pin" title="Nothing pinned yet">Right-click a message and choose Pin to keep it here.<//>`
      : html`<div class="pin-list">${pins.map((m) => html`<div class="pin" key=${m.id}><${Avatar} user=${m.author} size=${36} />
          <div><div class="msg-meta"><b>${nameIn(community, m.author)}</b><time>${fmtMessageTime(m.createdAt)}</time></div>
          <div class="pin-text">${m.content ? renderText(m.content, community) : 'Attachment'}</div></div></div>`)}</div>`}
  <//>`;
}

// ------------------------------------------------------------------ the chat panel
export function Chat({ channelId, header, intro, placeholder }) {
  const [reply, setReply] = useState(null);
  const [drag, setDrag] = useState(false);
  const info = chan(channelId);
  useEffect(() => setReply(null), [channelId]);
  if (!info || !info.channel) return html`<${Empty} title="Pick a conversation" />`;
  const { community } = info;
  const drop = (e) => {
    e.preventDefault();
    setDrag(false);
    const list = [...e.dataTransfer.files];
    if (list.length) bus.emit('chat.drop', { channelId, files: list });
  };
  return html`<div class=${cls('chat', drag && 'dragging')} onDragOver=${(e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); setDrag(true); } }}
    onDragLeave=${(e) => e.currentTarget === e.target && setDrag(false)} onDrop=${drop}>
    ${header}
    <${MessageList} channelId=${channelId} community=${community} intro=${intro} onReply=${setReply} />
    <${Typing} channelId=${channelId} community=${community} />
    <${Composer} channelId=${channelId} community=${community} placeholder=${placeholder} reply=${reply} onClearReply=${() => setReply(null)} />
    ${drag && html`<div class="drop-hint"><${Icon} name="upload" size=${34} /><b>Drop files to attach</b></div>`}
  </div>`;
}
export const openPins = (channelId, community) => openModal(PinsModal, { channelId, community });
