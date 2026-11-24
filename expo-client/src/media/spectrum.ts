const size = 1024;
export const spectrumBandCount = 32;
const window = Float64Array.from({length: size}, (_, index) => (1 - Math.cos(2 * Math.PI * index / (size - 1))) / 2);
const cosine = Float64Array.from({length: size / 2}, (_, index) => Math.cos(2 * Math.PI * index / size));
const sine = Float64Array.from({length: size / 2}, (_, index) => -Math.sin(2 * Math.PI * index / size));
const reversed = Uint16Array.from({length: size}, (_, value) => {
  let index = 0;
  for (let width = size; width > 1; width >>= 1) {
    index = (index << 1) | (value & 1);
    value >>= 1;
  }
  return index;
});

export class SignalSpectrum {
  private readonly real = new Float64Array(size);
  private readonly imaginary = new Float64Array(size);
  private readonly levels = new Float64Array(spectrumBandCount);
  private readonly edges = new Uint16Array(spectrumBandCount + 1);
  private sampleRate = 0;

  reset() {
    this.levels.fill(0);
  }

  analyze(samples: readonly number[], sampleRate: number): Float64Array | undefined {
    if (samples.length !== size || !Number.isFinite(sampleRate) || sampleRate <= 0) return;
    if (sampleRate !== this.sampleRate) this.configureBands(sampleRate);
    this.imaginary.fill(0);
    for (let index = 0; index < size; index++) {
      const value = samples[index];
      this.real[reversed[index]] = Number.isFinite(value) ? value * window[index] : 0;
    }

    for (let length = 2; length <= size; length *= 2) {
      const half = length / 2;
      const step = size / length;
      for (let block = 0; block < size; block += length) {
        for (let offset = 0; offset < half; offset++) {
          const left = block + offset;
          const right = left + half;
          const angle = offset * step;
          const real = this.real[right] * cosine[angle] - this.imaginary[right] * sine[angle];
          const imaginary = this.real[right] * sine[angle] + this.imaginary[right] * cosine[angle];
          this.real[right] = this.real[left] - real;
          this.imaginary[right] = this.imaginary[left] - imaginary;
          this.real[left] += real;
          this.imaginary[left] += imaginary;
        }
      }
    }

    for (let index = 0; index < spectrumBandCount; index++) {
      const from = this.edges[index];
      const to = Math.max(from + 1, this.edges[index + 1]);
      let peakPower = 0;
      for (let bin = from; bin < to; bin++) {
        peakPower = Math.max(peakPower, this.real[bin] ** 2 + this.imaginary[bin] ** 2);
      }
      const decibels = 10 * Math.log10(Math.max(1e-14, peakPower / (size * size / 16)));
      const signal = Math.max(0, Math.min(1, (decibels + 66) / 60));
      const previous = this.levels[index];
      this.levels[index] += (signal - previous) * (signal >= previous ? 0.8 : 0.45);
    }
    return this.levels;
  }

  private configureBands(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.reset();
    const binSize = sampleRate / size;
    const firstFrequency = Math.max(44, binSize);
    const lastFrequency = Math.min(16_000, sampleRate * 0.48);
    for (let index = 0; index <= spectrumBandCount; index++) {
      const frequency = firstFrequency * (lastFrequency / firstFrequency) ** (index / spectrumBandCount);
      this.edges[index] = Math.max(1, Math.min(size / 2 - 1, Math.floor(frequency / binSize)));
    }
  }
}
