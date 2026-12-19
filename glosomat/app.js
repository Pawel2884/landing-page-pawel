import { EFFECTS, loadWorklet, buildEffect } from './effects.js';

const $ = (id) => document.getElementById(id);
const qs = new URLSearchParams(location.search);
const BASE = location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
// Publiczny adres strony – w apce (pliki lokalne) link dla rozmówcy prowadzi tutaj.
const PUBLIC_BASE = 'https://pawel2884.github.io/landing-page-pawel/glosomat/';
const IN_APP = location.hostname === 'appassets.androidplatform.net';
const LINK_BASE = IN_APP ? PUBLIC_BASE : BASE;

// Serwer sygnalizacyjny: domyślnie darmowa chmura PeerJS (z jej STUN/TURN).
// ?server=host:port – własny/lokalny serwer (np. do testów).
function peerOptions() {
  const s = qs.get('server');
  if (!s) return { debug: 1 };
  const [host, port] = s.split(':');
  return { host, port: Number(port || 9000), path: '/', secure: location.protocol === 'https:' && !host.startsWith('localhost'), debug: 1 };
}
const MIC = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, video: false };

// ---------- wspólne ----------
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request('screen');
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (_) {}
}
function timer(el) {
  let t0 = 0, h = 0;
  return {
    start() { t0 = Date.now(); clearInterval(h); h = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); el.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }, 500); },
    stop() { clearInterval(h); },
  };
}
function setStatus(box, txtEl, cls, text) { box.className = 'status ' + cls; txtEl.textContent = text; }
function playRemote(stream) {
  let a = $('remoteAudio');
  if (!a) { a = document.createElement('audio'); a.id = 'remoteAudio'; a.autoplay = true; a.setAttribute('playsinline', ''); document.body.appendChild(a); }
  a.srcObject = stream;
  a.play().catch(() => {});
}
function watchDrop(call, onEnd) {
  let done = false;
  const end = (why) => { if (!done) { done = true; onEnd(why); } };
  call.on('close', () => end('close'));
  call.on('error', () => end('error'));
  const pc = call.peerConnection;
  if (pc) pc.addEventListener('iceconnectionstatechange', () => {
    if (pc.iceConnectionState === 'failed') end('failed');
    if (pc.iceConnectionState === 'closed') end('close');
  });
}
function micError(e) {
  return e && e.name === 'NotAllowedError'
    ? 'Brak dostępu do mikrofonu. Zezwól na mikrofon w ustawieniach przeglądarki i odśwież stronę.'
    : 'Nie udało się włączyć mikrofonu: ' + (e && e.message || e);
}

// ================= DZWONIĄCY =================
const caller = {
  ctx: null, src: null, fx: null, fxId: localStorage.getItem('glosomat.fx') || 'lektor',
  dest: null, monitor: null, analyser: null, peer: null, call: null, t: null,

  async initAudio() {
    if (this.ctx) { if (this.ctx.state === 'suspended') await this.ctx.resume(); return; }
    const mic = await navigator.mediaDevices.getUserMedia(MIC);
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    await loadWorklet(ctx, BASE);
    this.src = ctx.createMediaStreamSource(mic);
    this.dest = ctx.createMediaStreamDestination();
    this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 512;
    this.monitor = ctx.createGain(); this.monitor.gain.value = $('monitor').checked ? 1 : 0;
    this.analyser.connect(this.dest);
    this.analyser.connect(this.monitor).connect(ctx.destination);
    this.applyFx(this.fxId);
    this.meterLoop();
    if (ctx.state === 'suspended') await ctx.resume();
  },

  applyFx(id) {
    this.fxId = id; localStorage.setItem('glosomat.fx', id);
    document.querySelectorAll('.fx').forEach((b) => b.classList.toggle('on', b.dataset.id === id));
    if (!this.ctx) return;
    const old = this.fx;
    const fx = this.fx = buildEffect(this.ctx, id);
    fx.output.connect(this.analyser);
    this.src.connect(fx.input);
    if (old) { try { this.src.disconnect(old.input); } catch (_) {} try { old.output.disconnect(); } catch (_) {} old.dispose && old.dispose(); }
  },

  meterLoop() {
    const buf = new Uint8Array(this.analyser.fftSize);
    const tick = () => {
      this.analyser.getByteTimeDomainData(buf);
      let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v - 128));
      $('meter').style.width = Math.min(100, m / 1.0) + '%';
      requestAnimationFrame(tick);
    };
    tick();
  },

  async createLink() {
    const btn = $('btnCreate');
    btn.disabled = true;
    try { await this.initAudio(); }
    catch (e) { alert(micError(e)); btn.disabled = false; return; }
    $('callCard').classList.remove('hidden');
    setStatus($('status'), $('statusTxt'), 'wait', 'Tworzę link…');
    const id = 'glosomat-' + crypto.getRandomValues(new Uint32Array(2)).join('').slice(0, 14);
    const peer = this.peer = new Peer(id, peerOptions());
    peer.on('open', (pid) => {
      const extra = qs.get('server') ? `?server=${qs.get('server')}` : '';
      const url = `${LINK_BASE}${extra}#c=${pid}`;
      this.url = url;
      $('link').textContent = url;
      btn.classList.add('hidden');
      setStatus($('status'), $('statusTxt'), 'wait', 'Wyślij link i czekaj, aż ktoś odbierze');
      keepAwake(true);
    });
    peer.on('call', (call) => {
      if (this.call && this.call.open) { call.close(); return; }
      this.call = call;
      call.answer(this.dest.stream);
      call.on('stream', (remote) => {
        playRemote(remote);
        setStatus($('status'), $('statusTxt'), 'live', 'Rozmowa trwa');
        $('shareRow').classList.add('hidden');
        this.t = this.t || timer($('timer')); this.t.start();
      });
      watchDrop(call, () => this.ended());
    });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (_) {} });
    peer.on('error', (e) => {
      setStatus($('status'), $('statusTxt'), '', 'Błąd połączenia: ' + (e.type || e.message));
      btn.disabled = false; btn.classList.remove('hidden');
    });
  },

  ended() {
    this.call = null;
    this.t && this.t.stop();
    setStatus($('status'), $('statusTxt'), 'wait', 'Rozmowa zakończona. Ten sam link działa dalej – można zadzwonić ponownie.');
    $('shareRow').classList.remove('hidden');
  },

  hangUp() {
    if (this.call) this.call.close();
    if (this.peer) this.peer.destroy();
    this.peer = null; this.call = null;
    this.t && this.t.stop();
    keepAwake(false);
    $('callCard').classList.add('hidden');
    const btn = $('btnCreate'); btn.disabled = false; btn.classList.remove('hidden');
    $('timer').textContent = '';
  },
};

function startCaller() {
  $('caller').classList.remove('hidden');
  const grid = $('fxGrid');
  for (const e of EFFECTS) {
    const b = document.createElement('div');
    b.className = 'fx'; b.dataset.id = e.id;
    b.innerHTML = `<b>${e.emoji}</b>${e.name}`;
    b.onclick = async () => {
      caller.applyFx(e.id);
      try { await caller.initAudio(); } catch (err) { alert(micError(err)); }
    };
    grid.appendChild(b);
  }
  caller.applyFx(caller.fxId);
  $('monitor').onchange = async (ev) => {
    try { await caller.initAudio(); } catch (err) { alert(micError(err)); ev.target.checked = false; return; }
    caller.monitor.gain.setTargetAtTime(ev.target.checked ? 1 : 0, caller.ctx.currentTime, 0.02);
  };
  $('btnCreate').onclick = () => caller.createLink();
  $('btnHang').onclick = () => caller.hangUp();
  $('btnCopy').onclick = async () => {
    try {
      if (window.Android && Android.copy) Android.copy(caller.url); else await navigator.clipboard.writeText(caller.url);
      $('btnCopy').textContent = '✅ Skopiowano';
    }
    catch (_) { prompt('Skopiuj link:', caller.url); }
    setTimeout(() => ($('btnCopy').textContent = '📋 Kopiuj'), 2000);
  };
  $('btnShare').onclick = async () => {
    const text = 'Zadzwoń do mnie 📞 kliknij link i odbierz:';
    if (window.Android && Android.share) Android.share(text + ' ' + caller.url);
    else if (navigator.share) { try { await navigator.share({ title: 'Głosomat', text, url: caller.url }); } catch (_) {} }
    else location.href = `sms:?&body=${encodeURIComponent(text + ' ' + caller.url)}`;
  };
}

// ================= ODBIERAJĄCY =================
function startCallee(remoteId) {
  $('callee').classList.remove('hidden');
  let peer = null, call = null, local = null, t = timer($('cTimer')), muted = false;
  const st = (cls, txt) => setStatus($('cStatus'), $('cStatusTxt'), cls, txt);

  const finish = (txt) => {
    t.stop(); keepAwake(false);
    if (call) try { call.close(); } catch (_) {}
    if (peer) try { peer.destroy(); } catch (_) {}
    if (local) local.getTracks().forEach((tr) => tr.stop());
    call = peer = null;
    st('', txt);
    $('ringIcon').style.animation = 'none'; $('ringIcon').textContent = '📴';
    $('btnAnswer').classList.add('hidden'); $('btnMute').classList.add('hidden');
    $('btnReject').textContent = 'Zamknij';
    $('btnReject').onclick = () => { $('btnReject').disabled = true; };
  };

  $('btnAnswer').onclick = async () => {
    $('btnAnswer').disabled = true;
    st('wait', 'Łączę…');
    try { local = await navigator.mediaDevices.getUserMedia(MIC); }
    catch (e) {
      // bez mikrofonu też da się słuchać – wysyłamy ciszę
      const c = new AudioContext(); local = c.createMediaStreamDestination().stream;
      alert(micError(e) + '\n\nBędziesz słyszeć rozmówcę, ale on nie usłyszy Ciebie.');
    }
    peer = new Peer(peerOptions());
    peer.on('open', () => {
      call = peer.call(remoteId, local);
      if (!call) { finish('Nie udało się połączyć.'); return; }
      call.on('stream', (remote) => {
        playRemote(remote);
        st('live', 'Rozmowa trwa');
        $('calleeTitle').textContent = 'Połączono';
        $('ringIcon').style.animation = 'none'; $('ringIcon').textContent = '🔊';
        $('btnAnswer').classList.add('hidden'); $('btnMute').classList.remove('hidden');
        t.start(); keepAwake(true);
      });
      watchDrop(call, () => finish('Rozmowa zakończona'));
    });
    peer.on('error', (e) => {
      if (e.type === 'peer-unavailable') finish('Link wygasł albo dzwoniący zamknął stronę.');
      else finish('Błąd połączenia: ' + (e.type || e.message));
    });
  };
  $('btnMute').onclick = () => {
    muted = !muted;
    local && local.getAudioTracks().forEach((tr) => (tr.enabled = !muted));
    $('btnMute').textContent = muted ? '🔇 Mikrofon wyciszony – włącz' : '🎤 Wycisz mikrofon';
  };
  $('btnReject').onclick = () => finish('Rozłączono');
}

// ---------- start ----------
const m = location.hash.match(/c=([\w-]+)/);
if (m) startCallee(m[1]); else startCaller();
window.__glosomat = { caller }; // do testów
