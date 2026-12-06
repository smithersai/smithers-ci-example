// Independent reference implementations and a seeded PRNG for the fuzz campaign,
// the Lean differential fuzzer, and the benchmark parity gate.
//
// Nothing here calls the production modules. Integer references use BigInt, so
// they cannot share a rounding mistake with the double arithmetic under test.

export const MAX_SAFE = 9007199254740991n;

// ---------------------------------------------------------------------------
// Seeded PRNG (xoshiro128**, seeded through splitmix32). Deterministic per seed.
// ---------------------------------------------------------------------------

export function makeRng(seed) {
  let z = seed >>> 0;
  const splitmix = () => {
    z = (z + 0x9e3779b9) >>> 0;
    let t = z ^ (z >>> 16);
    t = Math.imul(t, 0x21f0aaad);
    t ^= t >>> 15;
    t = Math.imul(t, 0x735a2d97);
    return (t ^ (t >>> 15)) >>> 0;
  };
  const s = [splitmix(), splitmix(), splitmix(), splitmix()];
  const rotl = (x, k) => ((x << k) | (x >>> (32 - k))) >>> 0;
  const u32 = () => {
    const result = (Math.imul(rotl(Math.imul(s[1], 5) >>> 0, 7), 9)) >>> 0;
    const t = (s[1] << 9) >>> 0;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = rotl(s[3], 11);
    return result;
  };
  const rng = {
    u32,
    // Uniform integer in [lo, hi] for spans below 2^32.
    int(lo, hi) {
      return lo + (u32() % (hi - lo + 1));
    },
    // Uniform BigInt with exactly `bits` random bits (0 <= value < 2^bits).
    bits(bits) {
      let v = 0n;
      let remaining = bits;
      while (remaining > 0) {
        const take = Math.min(32, remaining);
        v = (v << BigInt(take)) | BigInt(u32() >>> (32 - take));
        remaining -= take;
      }
      return v;
    },
    // Non-negative BigInt below 2^maxBits with a uniformly chosen bit length, so
    // small, medium and large magnitudes are all exercised.
    magnitude(maxBits) {
      return rng.bits(rng.int(0, maxBits));
    },
    // Signed BigInt with |value| <= cap, log-uniform in magnitude.
    signed(cap) {
      const bitsCap = cap.toString(2).length;
      let m = rng.magnitude(bitsCap);
      if (m > cap) m = cap;
      return rng.int(0, 1) === 0 ? m : -m;
    },
    // A double built from a random 64-bit pattern: covers NaN, infinities,
    // subnormals, signed zeros and every binade.
    doubleBits() {
      const view = new DataView(new ArrayBuffer(8));
      view.setUint32(0, u32());
      view.setUint32(4, u32());
      return view.getFloat64(0);
    },
    pick(list) {
      return list[u32() % list.length];
    }
  };
  return rng;
}

// ---------------------------------------------------------------------------
// Exact decoding of doubles and ECMA-262 Number.prototype.toFixed(1)
// ---------------------------------------------------------------------------

// Returns { negative, mant, exp } with |x| = mant * 2^exp exactly (finite x).
export function decodeDouble(x) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const hi = view.getUint32(0);
  const lo = view.getUint32(4);
  const negative = hi >>> 31 === 1;
  const biased = (hi >>> 20) & 0x7ff;
  const fraction = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  if (biased === 0) return { negative, mant: fraction, exp: -1074 };
  return { negative, mant: fraction | (1n << 52n), exp: biased - 1075 };
}

function renderTenths(n) {
  const digits = n.toString();
  return digits.length === 1 ? `0.${digits}` : `${digits.slice(0, -1)}.${digits.slice(-1)}`;
}

// toFixed(1) for a finite double with |x| < 1e21: the integer n with n / 10
// closest to |x|, the larger n on a tie, i.e. floor(10 * |x| + 1/2).
export function toFixed1Exact(x) {
  const { mant, exp } = decodeDouble(x);
  let n;
  if (exp >= 0) {
    n = (10n * mant) << BigInt(exp);
  } else {
    const shift = BigInt(-exp);
    n = (20n * mant + (1n << shift)) >> (shift + 1n);
  }
  return (x < 0 ? "-" : "") + renderTenths(n);
}

// ---------------------------------------------------------------------------
// BigInt port of the Lean model in verify/lean/SmithersVerify/Format.lean
// ---------------------------------------------------------------------------

function rne(x, b) {
  const q = x / b;
  const r = x % b;
  if (2n * r < b) return q;
  if (2n * r > b) return q + 1n;
  return q % 2n === 0n ? q : q + 1n;
}

// Tenths printed by (a / b).toFixed(1) for BigInt a >= b > 0 with a < 2^53.
export function modelTenths(a, b) {
  let s = 0n;
  while (a << s < b << 52n) s += 1n;
  const mant = rne(a << s, b);
  return (20n * mant + (1n << s)) >> (s + 1n);
}

export function refFormatDuration(ms) {
  if (ms < 1000n) return `${ms}ms`;
  return `${renderTenths(modelTenths(ms, 1000n))}s`;
}

// Closed form proved in Lean (`bytes_tenths_eq`): round-half-up of n / 102.4.
export function refFormatBytes(n) {
  if (n < 1024n) return `${n} B`;
  return `${renderTenths((10n * n + 512n) / 1024n)} KB`;
}

export function refFormatPercent(ratio) {
  const scaled = ratio * 100;
  if (!Number.isFinite(scaled) || Math.abs(scaled) >= 1e21) return `${scaled}%`;
  return `${toFixed1Exact(scaled)}%`;
}

export const refSummarize = (a, b) => `total=${refFormatDuration(a + b)}`;

// ---------------------------------------------------------------------------
// Integer references
// ---------------------------------------------------------------------------

export const refClamp = (v, lo, hi) => {
  const m = v < hi ? v : hi;
  return lo > m ? lo : m;
};

const abs = (x) => (x < 0n ? -x : x);

// Binary (Stein) GCD: shares no code path with the Euclidean loop under test.
export function refGcd(a, b) {
  let x = abs(a);
  let y = abs(b);
  if (x === 0n) return y;
  if (y === 0n) return x;
  let shift = 0n;
  while (((x | y) & 1n) === 0n) {
    x >>= 1n;
    y >>= 1n;
    shift += 1n;
  }
  while ((x & 1n) === 0n) x >>= 1n;
  while (y !== 0n) {
    while ((y & 1n) === 0n) y >>= 1n;
    if (x > y) [x, y] = [y, x];
    y -= x;
  }
  return x << shift;
}

// Extended Euclid: returns [g, s, t] with g = s * a + t * b and g >= 0.
export function extendedGcd(a, b) {
  let [r0, r1] = [a, b];
  let [s0, s1] = [1n, 0n];
  let [t0, t1] = [0n, 1n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
    [t0, t1] = [t1, t0 - q * t1];
  }
  return r0 < 0n ? [-r0, -s0, -t0] : [r0, s0, t0];
}
