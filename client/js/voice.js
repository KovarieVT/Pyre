// Voice, video and screen share. Everyone in a call connects directly to everyone else (WebRTC mesh);
// the server only relays the connection setup messages.
import { S, bus, gwSend, changed, toast } from './store.js';
import { cmpId } from './lib.js';

const peers = new Map(); // userId -> peer
const monitors = new Map(); // userId -> { analyser, buf, last }
let audioCtx = null;
let pollTimer = null;
let ringTimer = null;

export const voice = {
  channelId: null,
  connecting: false,
  muted: false,
  deafened: false,
  camera: false,
  screen: false,
  local: { audio: null, camera: null, screen: null },
  peers,
  speaking: new Set(),
  ring: null, // incoming call: { channelId, from }
  focus: null, // "userId:kind" tile shown large

  async join(channelId, { camera = false } = {}) {
    if (voice.channelId === channelId || voice.connecting) return;
    voice.pendingCamera = camera;
    if (voice.channelId) voice.leave();
    voice.connecting = true;
    voice.ring = null;
    stopRing();
    changed();
    try {
      voice.local.audio = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() });
    } catch (e) {
      voice.local.audio = null;
      toast(e && e.name === 'NotAllowedError' ? 'Microphone access was blocked, so you joined muted.' : "No microphone found, so you joined muted.", 'error');
    }
    voice.muted = !voice.local.audio;
    voice.deafened = false;
    voice.pendingChannel = channelId;
    gwSend('voice.join', { channelId });
    setTimeout(() => {
      if (voice.connecting && voice.pendingChannel === channelId) {
        cleanup();
        toast("Couldn't join voice. Check your connection and try again.", 'error');
      }
    }, 8000);
  },
  leave() {
    if (!voice.channelId && !voice.connecting) return;
    gwSend('voice.leave');
    cleanup();
  },
  toggleMute() {
    if (!voice.channelId) return;
    if (!voice.local.audio) return toast('No microphone is connected.', 'error');
    voice.muted = !voice.muted;
    if (!voice.muted && voice.deafened) voice.deafened = false;
    applyAudioState();
  },
  toggleDeafen() {
    if (!voice.channelId) return;
    voice.deafened = !voice.deafened;
    if (voice.deafened) voice.muted = true;
    else voice.muted = !voice.local.audio;
    applyAudioState();
  },
  async toggleCamera() {
    if (!voice.channelId) return;
    if (voice.camera) return stopLocal('camera');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: S.prefs.camera ? { exact: S.prefs.camera } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
      startLocal('camera', stream);
    } catch (e) {
      toast(e && e.name === 'NotAllowedError' ? 'Camera access was blocked.' : "Couldn't start your camera. Is another app using it?", 'error');
    }
  },
  async toggleScreen() {
    if (!voice.channelId) return;
    if (voice.screen) return stopLocal('screen');
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: false });
      startLocal('screen', stream);
    } catch (e) {
      if (!e || e.name !== 'NotAllowedError') toast("Couldn't start screen share.", 'error');
    }
  },
  setVolume(userId, volume) {
    const p = peers.get(userId);
    if (!p) return;
    p.volume = volume;
    if (p.audioEl) p.audioEl.volume = volume;
    changed();
  },
  // Stream of a given kind ('camera' | 'screen') for a participant, or null.
  streamOf(userId, kind) {
    if (userId === S.me.id) return voice.local[kind];
    const p = peers.get(userId);
    if (!p) return null;
    for (const [id, stream] of p.streams) {
      if (p.kinds[id] === kind && stream.getVideoTracks().some((t) => t.readyState === 'live')) return stream;
    }
    return null;
  },
  accept() {
    const r = voice.ring;
    if (!r) return;
    import('./store.js').then(({ go }) => go({ page: 'messages', dmId: r.channelId }));
    voice.join(r.channelId);
  },
  decline() {
    if (!voice.ring) return;
    gwSend('call.decline', { channelId: voice.ring.channelId });
    voice.ring = null;
    stopRing();
    changed();
  },
  // Re-acquire the microphone after the input device or processing settings change.
  async refreshMic() {
    if (!voice.channelId) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() });
      const track = stream.getAudioTracks()[0];
      const old = voice.local.audio;
      if (old) {
        for (const p of peers.values()) for (const s of p.pc.getSenders()) if (s.track && s.track.kind === 'audio') await s.replaceTrack(track);
        const oldTrack = old.getAudioTracks()[0];
        old.removeTrack(oldTrack);
        oldTrack.stop();
        old.addTrack(track);
      } else {
        voice.local.audio = stream;
        for (const p of peers.values()) p.pc.addTrack(track, stream);
        announceStreams();
      }
      monitor(S.me.id, voice.local.audio);
      applyAudioState();
    } catch {
      toast("Couldn't switch microphone.", 'error');
    }
  },
};

const micConstraints = () => ({
  deviceId: S.prefs.mic ? { exact: S.prefs.mic } : undefined,
  echoCancellation: S.prefs.echoCancellation !== false,
  noiseSuppression: S.prefs.noiseSuppression !== false,
  autoGainControl: true,
});
const sendState = () => gwSend('voice.state', { mute: voice.muted, deaf: voice.deafened, video: voice.camera, screen: voice.screen });
const signal = (to, data) => gwSend('voice.signal', { to, data });
const localKinds = () => {
  const map = {};
  for (const kind of ['audio', 'camera', 'screen']) if (voice.local[kind]) map[voice.local[kind].id] = kind;
  return map;
};
const announceStreams = () => {
  for (const id of peers.keys()) signal(id, { streams: localKinds() });
};

function applyAudioState() {
  if (voice.local.audio) for (const t of voice.local.audio.getAudioTracks()) t.enabled = !voice.muted;
  for (const p of peers.values()) if (p.audioEl) p.audioEl.muted = voice.deafened;
  sendState();
  changed();
}

function startLocal(kind, stream) {
  voice.local[kind] = stream;
  voice[kind] = true;
  for (const track of stream.getTracks()) {
    track.onended = () => voice.local[kind] === stream && stopLocal(kind);
    for (const p of peers.values()) p.pc.addTrack(track, stream);
  }
  announceStreams();
  sendState();
  changed();
}
function stopLocal(kind) {
  const stream = voice.local[kind];
  if (!stream) return;
  for (const track of stream.getTracks()) {
    for (const p of peers.values()) for (const s of p.pc.getSenders()) if (s.track === track) p.pc.removeTrack(s);
    track.onended = null;
    track.stop();
  }
  voice.local[kind] = null;
  voice[kind] = false;
  if (voice.focus === `${S.me.id}:${kind}`) voice.focus = null;
  announceStreams();
  sendState();
  changed();
}

// ------------------------------------------------------------------ peer connections
function createPeer(id, initiator) {
  const pc = new RTCPeerConnection({ iceServers: S.iceServers });
  const peer = { id, pc, polite: cmpId(S.me.id, id) > 0, makingOffer: false, ignoreOffer: false, streams: new Map(), kinds: {}, audioEl: null, volume: 1 };
  peers.set(id, peer);
  pc.onnegotiationneeded = async () => {
    try {
      peer.makingOffer = true;
      await pc.setLocalDescription();
      signal(id, { description: pc.localDescription });
    } catch (e) {
      console.error('[voice] offer failed', e);
    } finally {
      peer.makingOffer = false;
    }
  };
  pc.onicecandidate = ({ candidate }) => candidate && signal(id, { candidate });
  pc.ontrack = ({ track, streams }) => {
    const stream = streams[0];
    if (!stream) return;
    peer.streams.set(stream.id, stream);
    stream.onremovetrack = () => {
      if (!stream.getTracks().length) peer.streams.delete(stream.id);
      changed();
    };
    track.onunmute = changed;
    track.onmute = changed;
    track.onended = changed;
    if (track.kind === 'audio') attachAudio(peer, stream);
    changed();
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') pc.restartIce();
    changed();
  };
  let any = false;
  for (const kind of ['audio', 'camera', 'screen']) {
    const stream = voice.local[kind];
    if (stream) for (const t of stream.getTracks()) {
      pc.addTrack(t, stream);
      any = true;
    }
  }
  // Listen-only joiners still need a connection to hear everyone.
  if (initiator && !any) pc.addTransceiver('audio', { direction: 'recvonly' });
  signal(id, { streams: localKinds() });
  return peer;
}
function attachAudio(peer, stream) {
  if (!peer.audioEl) {
    peer.audioEl = new Audio();
    peer.audioEl.autoplay = true;
  }
  peer.audioEl.srcObject = stream;
  peer.audioEl.volume = peer.volume;
  peer.audioEl.muted = voice.deafened;
  if (S.prefs.speaker && peer.audioEl.setSinkId) peer.audioEl.setSinkId(S.prefs.speaker).catch(() => {});
  peer.audioEl.play().catch(() => {});
  monitor(peer.id, stream);
}
function closePeer(id) {
  const p = peers.get(id);
  if (!p) return;
  p.pc.onnegotiationneeded = p.pc.ontrack = p.pc.onicecandidate = p.pc.onconnectionstatechange = null;
  p.pc.close();
  if (p.audioEl) {
    p.audioEl.srcObject = null;
    p.audioEl = null;
  }
  peers.delete(id);
  monitors.delete(id);
  voice.speaking.delete(id);
  if (voice.focus && voice.focus.startsWith(id + ':')) voice.focus = null;
}
async function onSignal({ from, channelId, data }) {
  if (channelId !== voice.channelId || !data) return;
  const peer = peers.get(from) || createPeer(from, false);
  const pc = peer.pc;
  try {
    if (data.streams) {
      peer.kinds = data.streams;
      changed();
    } else if (data.description) {
      const collision = data.description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
      peer.ignoreOffer = !peer.polite && collision;
      if (peer.ignoreOffer) return;
      await pc.setRemoteDescription(data.description);
      if (data.description.type === 'offer') {
        await pc.setLocalDescription();
        signal(from, { description: pc.localDescription });
      }
    } else if (data.candidate) {
      try {
        await pc.addIceCandidate(data.candidate);
      } catch (e) {
        if (!peer.ignoreOffer) throw e;
      }
    }
  } catch (e) {
    console.error('[voice] signaling error', e);
  }
}

// ------------------------------------------------------------------ who is speaking
function monitor(id, stream) {
  try {
    audioCtx = audioCtx || new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    audioCtx.createMediaStreamSource(stream).connect(analyser);
    monitors.set(id, { analyser, buf: new Uint8Array(analyser.fftSize), last: 0 });
  } catch (e) {
    console.warn('[voice] level meter unavailable', e);
  }
  if (!pollTimer) pollTimer = setInterval(pollLevels, 120);
}
function pollLevels() {
  let dirty = false;
  const now = Date.now();
  for (const [id, m] of monitors) {
    m.analyser.getByteTimeDomainData(m.buf);
    let sum = 0;
    for (const v of m.buf) sum += (v - 128) * (v - 128);
    const rms = Math.sqrt(sum / m.buf.length) / 128;
    m.level = rms;
    const silenced = id === S.me.id ? voice.muted : voice.deafened;
    if (rms > 0.03 && !silenced) m.last = now;
    const speaking = now - m.last < 350;
    if (speaking !== voice.speaking.has(id)) {
      if (speaking) voice.speaking.add(id);
      else voice.speaking.delete(id);
      dirty = true;
    }
  }
  if (dirty) changed();
}
// Live microphone level (0..1) for the settings mic test.
export const micLevel = () => (monitors.get(S.me && S.me.id) || {}).level || 0;

function cleanup() {
  for (const id of [...peers.keys()]) closePeer(id);
  for (const kind of ['audio', 'camera', 'screen']) {
    const s = voice.local[kind];
    if (s) for (const t of s.getTracks()) {
      t.onended = null;
      t.stop();
    }
    voice.local[kind] = null;
  }
  monitors.clear();
  clearInterval(pollTimer);
  pollTimer = null;
  voice.speaking.clear();
  Object.assign(voice, { channelId: null, connecting: false, pendingChannel: null, muted: false, deafened: false, camera: false, screen: false, focus: null });
  changed();
}

// ------------------------------------------------------------------ ringing
function startRing() {
  stopRing();
  if (!S.prefs.sounds) return;
  const beep = () => {
    try {
      audioCtx = audioCtx || new AudioContext();
      const t = audioCtx.currentTime;
      for (const [i, f] of [[0, 587], [0.18, 740], [0.36, 880]]) {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + i);
        g.gain.exponentialRampToValueAtTime(0.14, t + i + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i + 0.3);
        o.connect(g).connect(audioCtx.destination);
        o.start(t + i);
        o.stop(t + i + 0.32);
      }
    } catch {}
  };
  beep();
  ringTimer = setInterval(beep, 2200);
}
function stopRing() {
  clearInterval(ringTimer);
  ringTimer = null;
}

// ------------------------------------------------------------------ gateway events
bus.on('VOICE_JOINED', (d) => {
  if (d.channelId !== voice.pendingChannel) return;
  voice.channelId = d.channelId;
  voice.connecting = false;
  if (d.iceServers) S.iceServers = d.iceServers;
  if (voice.local.audio) monitor(S.me.id, voice.local.audio);
  for (const id of d.peers) createPeer(id, true);
  sendState();
  if (voice.pendingCamera) {
    voice.pendingCamera = false;
    voice.toggleCamera();
  }
  changed();
});
bus.on('VOICE_SIGNAL', onSignal);
bus.on('VOICE_STATE_UPDATE', (d) => {
  if (!S.me) return;
  // Someone left my call (or I was moved out of it from another device).
  if (d.channelId !== voice.channelId) {
    if (d.userId === S.me.id && voice.channelId && d.prevChannelId === voice.channelId) cleanup();
    else closePeer(d.userId);
  }
  // The caller hung up before I answered.
  if (voice.ring && !d.channelId && d.userId === voice.ring.from.id) {
    voice.ring = null;
    stopRing();
  }
  changed();
});
bus.on('CALL_RING', (d) => {
  if (voice.channelId === d.channelId || (S.me && S.me.status === 'dnd')) return;
  voice.ring = d;
  startRing();
  setTimeout(() => {
    if (voice.ring === d) {
      voice.ring = null;
      stopRing();
      changed();
    }
  }, 30000);
  changed();
});
bus.on('CALL_DECLINED', (d) => {
  const u = S.users.get(d.userId);
  if (voice.channelId === d.channelId) toast(`${u ? u.displayName : 'They'} declined the call.`);
});
bus.on('ERROR', (d) => {
  if (d.op === 'voice.join') cleanup();
});
bus.on('gateway.close', () => {
  if (voice.channelId || voice.connecting) {
    cleanup();
    toast('Voice disconnected because the connection to the server dropped.', 'error');
  }
});
bus.on('signout', cleanup);
bus.on('prefs', ({ key }) => {
  if (['mic', 'echoCancellation', 'noiseSuppression'].includes(key)) voice.refreshMic();
  if (key === 'speaker') for (const p of peers.values()) if (p.audioEl && p.audioEl.setSinkId) p.audioEl.setSinkId(S.prefs.speaker || '').catch(() => {});
});
