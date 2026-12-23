/** The butterflies of an in-place radix-2 FFT, for input already in bit-reversed
 * order. Two stages are taken per pass and their twiddles are stored in the
 * order they are read, which runs about twice as fast as stage by stage. */
export function createButterflies(size) {
  const levels = Math.log2(size), passes = [];
  if (!Number.isInteger(levels) || levels < 1) throw new Error('FFT size must be a power of two');
  for (let quarter = levels & 1 ? 2 : 1; quarter * 4 <= size; quarter *= 4) {
    const twiddles = new Float64Array(quarter * 4);
    for (let j = 0; j < quarter; j++) {
      const inner = -2 * Math.PI * j / (quarter * 2), outer = -2 * Math.PI * j / (quarter * 4);
      twiddles[j * 4] = Math.cos(inner); twiddles[j * 4 + 1] = Math.sin(inner);
      twiddles[j * 4 + 2] = Math.cos(outer); twiddles[j * 4 + 3] = Math.sin(outer);
    }
    passes.push({ quarter, twiddles });
  }

  function pass(re, im, quarter, twiddles) {
    for (let start = 0; start < size; start += quarter * 4) {
      for (let j = 0, k = 0; j < quarter; j++, k += 4) {
        const a = start + j, b = a + quarter, c = b + quarter, d = c + quarter;
        const ur = twiddles[k], ui = twiddles[k + 1], vr = twiddles[k + 2], vi = twiddles[k + 3];
        // Inner stage: a with b, c with d.
        const br = re[b] * ur - im[b] * ui, bi = re[b] * ui + im[b] * ur;
        const dr = re[d] * ur - im[d] * ui, di = re[d] * ui + im[d] * ur;
        const a0 = re[a] + br, a1 = im[a] + bi, b0 = re[a] - br, b1 = im[a] - bi;
        const c0 = re[c] + dr, c1 = im[c] + di, d0 = re[c] - dr, d1 = im[c] - di;
        // Outer stage: a with c, b with d, whose twiddle is −i times c's.
        const er = c0 * vr - c1 * vi, ei = c0 * vi + c1 * vr;
        const fr = d0 * vi + d1 * vr, fi = d1 * vi - d0 * vr;
        re[a] = a0 + er; im[a] = a1 + ei; re[c] = a0 - er; im[c] = a1 - ei;
        re[b] = b0 + fr; im[b] = b1 + fi; re[d] = b0 - fr; im[d] = b1 - fi;
      }
    }
  }

  return (re, im) => {
    if (levels & 1) for (let i = 0; i < size; i += 2) {
      const r = re[i + 1], m = im[i + 1];
      re[i + 1] = re[i] - r; im[i + 1] = im[i] - m;
      re[i] += r; im[i] += m;
    }
    for (const { quarter, twiddles } of passes) pass(re, im, quarter, twiddles);
  };
}
