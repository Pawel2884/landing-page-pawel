// Zmiana wysokości głosu w czasie rzeczywistym (dwie przesuwane linie opóźniające z przenikaniem sin²).
class PitchShifter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'ratio', defaultValue: 1, minValue: 0.25, maxValue: 4, automationRate: 'k-rate' }];
  }
  constructor() {
    super();
    this.W = Math.round(sampleRate * 0.045); // okno 45 ms
    this.size = this.W * 4;
    this.buf = new Float32Array(this.size);
    this.w = 0;
    this.d = 0;
  }
  read(pos) {
    const n = this.size;
    let p = pos % n; if (p < 0) p += n;
    const i = Math.floor(p), f = p - i;
    return this.buf[i] * (1 - f) + this.buf[(i + 1) % n] * f;
  }
  process(inputs, outputs, params) {
    const inp = inputs[0][0], out = outputs[0][0];
    if (!out) return true;
    const r = params.ratio[0], W = this.W, step = 1 - r;
    for (let k = 0; k < out.length; k++) {
      this.buf[this.w] = inp ? inp[k] : 0;
      const d1 = this.d;
      let d2 = d1 + W / 2; if (d2 >= W) d2 -= W;
      const s1 = Math.sin(Math.PI * d1 / W), s2 = Math.sin(Math.PI * d2 / W);
      out[k] = this.read(this.w - d1) * s1 * s1 + this.read(this.w - d2) * s2 * s2;
      this.d += step;
      if (this.d >= W) this.d -= W; else if (this.d < 0) this.d += W;
      this.w = (this.w + 1) % this.size;
    }
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true;
  }
}
registerProcessor('pitch-shifter', PitchShifter);
