// Definicje efektów głosu. Każdy efekt: input -> ... -> output (Web Audio).
export const EFFECTS = [
  { id: 'normal',    emoji: '🙂', name: 'Mój głos' },
  { id: 'lektor',    emoji: '🎙️', name: 'Lektor' },
  { id: 'potwor',    emoji: '👹', name: 'Potwór' },
  { id: 'wiewiorka', emoji: '🐿️', name: 'Wiewiórka' },
  { id: 'robot',     emoji: '🤖', name: 'Robot' },
  { id: 'kosmita',   emoji: '👽', name: 'Kosmita' },
  { id: 'jaskinia',  emoji: '🕳️', name: 'Jaskinia' },
  { id: 'radio',     emoji: '📻', name: 'Stare radio' },
];

export async function loadWorklet(ctx, base = '') {
  await ctx.audioWorklet.addModule(base + 'pitch-worklet.js');
}

function pitch(ctx, ratio) {
  return new AudioWorkletNode(ctx, 'pitch-shifter', { parameterData: { ratio } });
}
function filter(ctx, type, freq, q = 0.7, gain = 0) {
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q; f.gain.value = gain;
  return f;
}
function distortion(ctx, amount) {
  const ws = ctx.createWaveShaper(), n = 2048, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i * 2 / n - 1; curve[i] = Math.tanh(amount * x) / Math.tanh(amount); }
  ws.curve = curve; ws.oversample = '2x';
  return ws;
}
function gain(ctx, v) { const g = ctx.createGain(); g.gain.value = v; return g; }
function ringMod(ctx, freq) {
  const g = ctx.createGain(); g.gain.value = 0;
  const osc = ctx.createOscillator(); osc.frequency.value = freq; osc.connect(g.gain); osc.start();
  g._osc = osc;
  return g;
}
function chain(...nodes) { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes; }
function caveImpulse(ctx, seconds = 2.8) {
  const len = Math.round(ctx.sampleRate * seconds), b = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
  }
  return b;
}

/** Buduje efekt. Zwraca { input, output, dispose }. */
export function buildEffect(ctx, id) {
  const input = gain(ctx, 1), output = gain(ctx, 1), extra = [];
  switch (id) {
    case 'lektor': // niżej, cieplej, pełniej
      chain(input, pitch(ctx, 0.8), filter(ctx, 'lowshelf', 220, 0.7, 6), filter(ctx, 'peaking', 3000, 1, 3), output);
      break;
    case 'potwor':
      chain(input, pitch(ctx, 0.58), distortion(ctx, 4), filter(ctx, 'lowpass', 3200), gain(ctx, 0.9), output);
      break;
    case 'wiewiorka':
      chain(input, pitch(ctx, 1.75), filter(ctx, 'highpass', 250), output);
      break;
    case 'robot': {
      const rm = ringMod(ctx, 55); extra.push(rm._osc);
      const comb = ctx.createDelay(0.05); comb.delayTime.value = 0.009;
      const fb = gain(ctx, 0.45);
      chain(input, pitch(ctx, 0.92), rm, output);
      rm.connect(comb); comb.connect(fb); fb.connect(comb); comb.connect(output);
      break;
    }
    case 'kosmita': {
      const p = pitch(ctx, 1.3), rm = ringMod(ctx, 420); extra.push(rm._osc);
      chain(input, p, rm, gain(ctx, 0.7), output);
      p.connect(gain(ctx, 0.6)).connect(output);
      break;
    }
    case 'jaskinia': {
      const conv = ctx.createConvolver(); conv.buffer = caveImpulse(ctx);
      input.connect(output);
      chain(input, conv, gain(ctx, 0.7), output);
      break;
    }
    case 'radio':
      chain(input, filter(ctx, 'highpass', 600), filter(ctx, 'lowpass', 2800), distortion(ctx, 6), gain(ctx, 0.8), output);
      break;
    default:
      input.connect(output);
  }
  return {
    input, output,
    dispose() {
      try { input.disconnect(); output.disconnect(); } catch (_) {}
      extra.forEach(o => { try { o.stop(); } catch (_) {} });
    },
  };
}
