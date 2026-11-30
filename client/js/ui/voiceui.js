// Voice UI: the call stage (participant tiles, video, screen share), the connected bar and incoming calls.
import { html, cls, useEffect, useRef } from '../lib.js';
import { S, chan, userOf, nameIn, dmName, can, openMenu, changed } from '../store.js';
import { voice } from '../voice.js';
import { Icon, Avatar, Btn } from './common.js';

function Video({ stream, muted = true, mirror }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.srcObject !== stream) {
      el.srcObject = stream;
      el.play().catch(() => {});
    }
  }, [stream]);
  return html`<video ref=${ref} class=${cls(mirror && 'mirror')} autoplay playsinline muted=${muted} />`;
}

function Tile({ channelId, state, kind, community }) {
  const user = userOf(S.users.get(state.userId) || { id: state.userId, displayName: 'Unknown' });
  const me = state.userId === S.me.id;
  const connected = voice.channelId === channelId;
  const stream = connected && (kind === 'screen' ? state.screen : state.video) ? voice.streamOf(state.userId, kind) : null;
  const key = `${state.userId}:${kind}`;
  const peer = voice.peers.get(state.userId);
  const menu = (e) => !me && connected && openMenu(e, [
    { header: `Volume for ${nameIn(community, user)}` },
    ...[1, 0.75, 0.5, 0.25, 0].map((v) => ({ label: v ? `${v * 100}%` : 'Muted for me', icon: v ? 'volume-2' : 'volume-x', checked: peer && peer.volume === v, onClick: () => voice.setVolume(state.userId, v) })),
  ]);
  return html`<div class=${cls('tile', kind, voice.speaking.has(state.userId) && kind === 'camera' && 'speaking', voice.focus === key && 'focused')}
    onClick=${() => { voice.focus = voice.focus === key ? null : key; changed(); }} onContextMenu=${menu}>
    ${stream ? html`<${Video} stream=${stream} mirror=${me && kind === 'camera'} />`
      : html`<div class="tile-avatar"><${Avatar} user=${user} size=${kind === 'screen' ? 64 : 96} /></div>`}
    <div class="tile-label">
      ${kind === 'screen' && html`<${Icon} name="screen-share" size=${14} />`}
      <span>${nameIn(community, user)}${kind === 'screen' ? "'s screen" : ''}${me ? ' (you)' : ''}</span>
      ${kind === 'camera' && state.mute && html`<${Icon} name="mic-off" size=${14} class="warn" />`}
      ${kind === 'camera' && state.deaf && html`<${Icon} name="headphone-off" size=${14} class="warn" />`}
    </div>
  </div>`;
}

export function Controls({ compact }) {
  const info = chan(voice.channelId);
  const allowVideo = !info || !info.community || can(info.community, 'VIDEO');
  const b = (icon, label, on, onClick, extra) => html`<button class=${cls('ctl', on && 'on', extra)} title=${label} aria-label=${label} onClick=${onClick}><${Icon} name=${icon} size=${compact ? 18 : 22} /></button>`;
  return html`<div class=${cls('controls', compact && 'compact')}>
    ${b(voice.muted ? 'mic-off' : 'mic', voice.muted ? 'Unmute' : 'Mute', voice.muted, () => voice.toggleMute(), voice.muted && 'off')}
    ${b(voice.deafened ? 'headphone-off' : 'headphones', voice.deafened ? 'Undeafen' : 'Deafen', voice.deafened, () => voice.toggleDeafen(), voice.deafened && 'off')}
    ${allowVideo && b(voice.camera ? 'video' : 'video-off', voice.camera ? 'Turn off camera' : 'Turn on camera', voice.camera, () => voice.toggleCamera())}
    ${allowVideo && b(voice.screen ? 'screen-share-off' : 'screen-share', voice.screen ? 'Stop sharing' : 'Share your screen', voice.screen, () => voice.toggleScreen())}
    ${b('phone-off', 'Leave call', false, () => voice.leave(), 'danger')}
  </div>`;
}

// The call view for a voice channel or a DM call.
export function VoiceStage({ channelId, compact }) {
  const info = chan(channelId);
  if (!info || !info.channel) return null;
  const { community } = info;
  const states = [...(S.voiceStates.get(channelId) || new Map()).values()];
  const connected = voice.channelId === channelId;
  const joining = voice.connecting && voice.pendingChannel === channelId;
  const tiles = [];
  for (const st of states) {
    if (st.screen) tiles.push({ st, kind: 'screen' });
    tiles.push({ st, kind: 'camera' });
  }
  const focused = tiles.find((t) => `${t.st.userId}:${t.kind}` === voice.focus);
  const canJoin = !community || can(community, 'CONNECT');
  return html`<div class=${cls('stage', compact && 'compact', focused && 'has-focus')}>
    ${!compact && html`<div class="stage-head"><${Icon} name="volume-2" size=${22} /><h2>${community ? info.channel.name : dmName(info.channel)}</h2>
      <span class="muted">${states.length ? `${states.length} in call` : 'Nobody is here yet'}</span></div>`}
    <div class="stage-grid" style=${`--n:${Math.max(1, focused ? 1 : tiles.length)}`}>
      ${focused ? html`<${Tile} key=${voice.focus} channelId=${channelId} state=${focused.st} kind=${focused.kind} community=${community} />`
        : tiles.map((t) => html`<${Tile} key=${t.st.userId + t.kind} channelId=${channelId} state=${t.st} kind=${t.kind} community=${community} />`)}
      ${!tiles.length && html`<div class="stage-empty"><${Icon} name="headphones" size=${44} /><p>Start the conversation. Others can join any time.</p></div>`}
    </div>
    ${focused && tiles.length > 1 && html`<div class="stage-strip">${tiles.filter((t) => t !== focused).map((t) => html`<${Tile} key=${t.st.userId + t.kind} channelId=${channelId} state=${t.st} kind=${t.kind} community=${community} />`)}</div>`}
    <div class="stage-foot">
      ${connected ? html`<${Controls} />`
        : html`<${Btn} kind="primary" icon="phone" disabled=${joining || !canJoin} onClick=${() => voice.join(channelId)}>${joining ? 'Joining…' : canJoin ? 'Join voice' : "You can't join this channel"}<//>`}
    </div>
  </div>`;
}

// Sits above the user panel while you're in a call.
export function VoiceBar() {
  if (!voice.channelId) return null;
  const info = chan(voice.channelId);
  if (!info || !info.channel) return null;
  const where = info.community ? `${info.channel.name} · ${info.community.name}` : dmName(info.channel);
  const open = () => import('../store.js').then(({ go }) =>
    go(info.community ? { page: 'community', communityId: info.community.id, channelId: info.channel.id } : { page: 'messages', dmId: info.channel.id }));
  return html`<div class="voice-bar">
    <button class="voice-bar-info" onClick=${open} title="Open call"><span class="live-dot" /><div><b>Voice connected</b><span>${where}</span></div></button>
    <${Controls} compact />
  </div>`;
}

export function IncomingCall() {
  const r = voice.ring;
  if (!r) return null;
  const from = userOf(r.from);
  return html`<div class="incoming-call" role="alertdialog" aria-label="Incoming call">
    <${Avatar} user=${from} size=${64} /><div class="incoming-text"><b>${from.displayName}</b><span>is calling you…</span></div>
    <button class="ctl danger" title="Decline" onClick=${() => voice.decline()}><${Icon} name="phone-off" size=${22} /></button>
    <button class="ctl accept" title="Accept" onClick=${() => voice.accept()}><${Icon} name="phone" size=${22} /></button>
  </div>`;
}
