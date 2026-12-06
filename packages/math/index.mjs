export const add = (a, b) => a + b;
export const mul = (a, b) => a * b;
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const gcd = (a, b) => {
  let x = Math.abs(a), y = Math.abs(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return NaN;
  while (y !== 0) { const t = y; y = x % y; x = t; }
  return x;
};
export const sub = (a, b) => a - b;
