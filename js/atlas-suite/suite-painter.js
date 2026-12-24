// An immediate-mode painter for the suite variations: every frame they describe
// their moving geometry as rectangles, lines, discs and curves in the 1920 × 1080
// design space, and it all lands in one dynamic mesh, one draw call, in the
// order it was painted.
import * as THREE from 'three';

const STRIDE = 7;                 // x, y, premultiplied r g b, a, clip index
const MAX_CLIPS = 8;
const TAU = Math.PI * 2;
// How a bloom fades: share of its radius, share of its brightness.
const BLOOM = [[.18, .82], [.36, .5], [.56, .24], [.78, .07], [1, 0]];
// Unit circle, for discs and round caps.
const CIRCLE = 96, COS = new Float32Array(CIRCLE + 1), SIN = new Float32Array(CIRCLE + 1);
for (let i = 0; i <= CIRCLE; i++) { COS[i] = Math.cos(i / CIRCLE * TAU); SIN[i] = Math.sin(i / CIRCLE * TAU); }

const vertexShader = `
  attribute vec4 aColor;
  attribute float aClip;
  uniform vec4 uClips[${MAX_CLIPS}];
  varying vec4 vColor;
  varying vec4 vClip;
  varying vec2 vPoint;
  void main() {
    vColor = aColor;
    vClip = uClips[int(aClip + .5)];
    vPoint = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy, 0.0, 1.0);
  }
`;
// Colours arrive premultiplied and already in display (sRGB) space, so shapes
// composite exactly as they would on a 2D canvas. Alpha 0 with colour left in
// makes a vertex additive, which is how glows share the draw call.
const fragmentShader = `
  varying vec4 vColor;
  varying vec4 vClip;
  varying vec2 vPoint;
  void main() {
    if (vPoint.x < vClip.x || vPoint.y < vClip.y || vPoint.x > vClip.z || vPoint.y > vClip.w) discard;
    gl_FragColor = vColor;
  }
`;

/** @param capacity most vertices one frame may use; later shapes are dropped. */
export function createPainter(capacity = 1 << 17) {
  const data = new Float32Array(capacity * STRIDE);
  const indices = new Uint32Array(capacity * 3);
  const buffer = new THREE.InterleavedBuffer(data, STRIDE).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 2, 0));
  geometry.setAttribute('aColor', new THREE.InterleavedBufferAttribute(buffer, 4, 2));
  geometry.setAttribute('aClip', new THREE.InterleavedBufferAttribute(buffer, 1, 6));
  const index = new THREE.BufferAttribute(indices, 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  const clips = new Float32Array(MAX_CLIPS * 4);
  const material = new THREE.ShaderMaterial({
    uniforms: { uClips: { value: clips } }, vertexShader, fragmentShader,
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;

  let v = 0, n = 0;                       // vertices and indices used this frame
  let clip = 0, clipCount = 1, additive = false, scale = 1, dropped = 0, peakVertices = 0;
  let cr = 0, cg = 0, cb = 0, ca = 0;     // current premultiplied colour

  const room = (vertices, triangles) => {
    if (v + vertices <= capacity && n + triangles * 3 <= indices.length) return true;
    dropped++;
    return false;
  };
  function ink(color, alpha) {
    const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    cr = color[0] * a; cg = color[1] * a; cb = color[2] * a; ca = additive ? 0 : a;
  }
  function vertex(x, y) {
    const k = v * STRIDE;
    data[k] = x; data[k + 1] = y; data[k + 2] = cr; data[k + 3] = cg; data[k + 4] = cb; data[k + 5] = ca; data[k + 6] = clip;
    return v++;
  }
  function triangle(a, b, c) { indices[n++] = a; indices[n++] = b; indices[n++] = c; }
  function quadOf(x0, y0, x1, y1, x2, y2, x3, y3) {
    const a = vertex(x0, y0), b = vertex(x1, y1), c = vertex(x2, y2), d = vertex(x3, y3);
    triangle(a, b, c); triangle(a, c, d);
  }
  /** Lines thinner than a device pixel keep one pixel of width and fade instead. */
  let lineWidth = 0, lineAlpha = 0;
  function hairline(width, alpha) {
    const pixels = width * scale;
    if (pixels < 1) { lineWidth = 1 / scale; lineAlpha = alpha * Math.max(0, pixels); }
    else { lineWidth = width; lineAlpha = alpha; }
  }
  const segmentsFor = radius => Math.max(8, Math.min(48, Math.round(6 + radius * scale)));

  function fan(x, y, radius, from, to, segments) {
    // `from` and `to` are steps of the 96-step unit circle.
    if (!room(segments + 2, segments)) return;
    const centre = vertex(x, y);
    let previous = -1;
    for (let i = 0; i <= segments; i++) {
      const at = from + (to - from) * i / segments, low = Math.floor(at), t = at - low;
      const a = ((low % CIRCLE) + CIRCLE) % CIRCLE, b = a + 1;
      const current = vertex(x + (COS[a] + (COS[b] - COS[a]) * t) * radius, y + (SIN[a] + (SIN[b] - SIN[a]) * t) * radius);
      if (previous >= 0) triangle(centre, previous, current);
      previous = current;
    }
  }

  const painter = {
    mesh,
    /** Starts a frame. `pixelScale` is device pixels per design unit. */
    begin(pixelScale) {
      v = 0; n = 0; clip = 0; clipCount = 1; additive = false; dropped = 0;
      scale = pixelScale > 0 ? pixelScale : 1;
      clips[0] = -1e6; clips[1] = -1e6; clips[2] = 1e6; clips[3] = 1e6;
    },
    /** Uploads what was painted. */
    end() {
      buffer.clearUpdateRanges(); index.clearUpdateRanges();
      if (v) { buffer.addUpdateRange(0, v * STRIDE); buffer.needsUpdate = true; }
      if (n) { index.addUpdateRange(0, n); index.needsUpdate = true; }
      geometry.setDrawRange(0, n);
      mesh.visible = n > 0;
      peakVertices = Math.max(peakVertices, v);
    },
    get scale() { return scale; },
    /** Restricts what follows to a rectangle, until `unclip`. */
    clip(x, y, w, h) {
      if (clipCount >= MAX_CLIPS) { clip = 0; return; }
      clip = clipCount++;
      clips.set([x, y, x + w, y + h], clip * 4);
    },
    unclip() { clip = 0; },
    /** Additive ("lighter") compositing for what follows. */
    glow(on) { additive = Boolean(on); },

    rect(x, y, w, h, color, alpha = 1) {
      if (!(w > 0 && h > 0) || !room(4, 2)) return;
      ink(color, alpha);
      quadOf(x, y, x + w, y, x + w, y + h, x, y + h);
    },
    /** Rectangle outline, drawn inside its bounds like a 2D-canvas stroke centred on them. */
    frame(x, y, w, h, width, color, alpha = 1) {
      hairline(width, alpha);
      const t = lineWidth / 2;
      painter.rect(x - t, y - t, w + t * 2, t * 2, color, lineAlpha);
      painter.rect(x - t, y + h - t, w + t * 2, t * 2, color, lineAlpha);
      painter.rect(x - t, y + t, t * 2, h - t * 2, color, lineAlpha);
      painter.rect(x + w - t, y + t, t * 2, h - t * 2, color, lineAlpha);
    },
    quad(x0, y0, x1, y1, x2, y2, x3, y3, color, alpha = 1) {
      if (!room(4, 2)) return;
      ink(color, alpha);
      quadOf(x0, y0, x1, y1, x2, y2, x3, y3);
    },
    /** Quad whose first two corners have one opacity and the last two another. */
    fade(x0, y0, x1, y1, x2, y2, x3, y3, color, alphaStart, alphaEnd) {
      if (!room(4, 2)) return;
      ink(color, alphaStart);
      const a = vertex(x0, y0), b = vertex(x1, y1);
      ink(color, alphaEnd);
      const c = vertex(x2, y2), d = vertex(x3, y3);
      triangle(a, b, c); triangle(a, c, d);
    },
    triangle(x0, y0, x1, y1, x2, y2, color, alpha = 1) {
      if (!room(3, 1)) return;
      ink(color, alpha);
      triangle(vertex(x0, y0), vertex(x1, y1), vertex(x2, y2));
    },
    disk(x, y, radius, color, alpha = 1) {
      if (!(radius > 0)) return;
      ink(color, alpha);
      fan(x, y, radius, 0, CIRCLE, segmentsFor(radius));
    },
    /** Round light that fades out towards `radius` instead of ending at an edge. */
    bloom(x, y, radius, color, alpha = 1) {
      const segments = segmentsFor(radius), stops = BLOOM.length;
      if (!(radius > 0) || !room(1 + segments * stops, segments * (stops * 2 - 1))) return;
      ink(color, alpha);
      const centre = vertex(x, y), start = v;
      for (const [reach, share] of BLOOM) {
        ink(color, alpha * share);
        for (let i = 0; i < segments; i++) { const angle = i / segments * TAU; vertex(x + Math.cos(angle) * radius * reach, y + Math.sin(angle) * radius * reach); }
      }
      for (let i = 0; i < segments; i++) {
        const next = (i + 1) % segments;
        triangle(centre, start + i, start + next);
        for (let k = 0; k < stops - 1; k++) {
          const a = start + k * segments, b = a + segments;
          triangle(a + i, b + i, b + next); triangle(a + i, b + next, a + next);
        }
      }
    },
    ring(x, y, radius, width, color, alpha = 1) {
      if (!(radius > 0)) return;
      hairline(width, alpha);
      const segments = Math.max(24, Math.min(160, Math.round(16 + radius * scale * .6)));
      if (!room(segments * 2 + 2, segments * 2)) return;
      ink(color, lineAlpha);
      const inner = Math.max(0, radius - lineWidth / 2), outer = radius + lineWidth / 2;
      let a = -1, b = -1;
      for (let i = 0; i <= segments; i++) {
        const angle = i / segments * TAU, c = Math.cos(angle), s = Math.sin(angle);
        const p = vertex(x + c * inner, y + s * inner), q = vertex(x + c * outer, y + s * outer);
        if (a >= 0) { triangle(a, b, q); triangle(a, q, p); }
        a = p; b = q;
      }
    },
    /** Straight stroke; `round` adds semicircular caps. */
    line(x1, y1, x2, y2, width, color, alpha = 1, round = false) {
      const dx = x2 - x1, dy = y2 - y1, length = Math.hypot(dx, dy);
      hairline(width, alpha);
      const half = lineWidth / 2;
      ink(color, lineAlpha);
      if (length < 1e-4) { if (round) fan(x1, y1, half, 0, CIRCLE, segmentsFor(half)); return; }
      if (!room(4, 2)) return;
      const nx = -dy / length * half, ny = dx / length * half;
      quadOf(x1 + nx, y1 + ny, x2 + nx, y2 + ny, x2 - nx, y2 - ny, x1 - nx, y1 - ny);
      if (!round || half * scale < .75) return;
      const turn = Math.atan2(dy, dx) / TAU * CIRCLE, caps = Math.max(4, segmentsFor(half) >> 1);
      fan(x2, y2, half, turn - CIRCLE / 4, turn + CIRCLE / 4, caps);
      fan(x1, y1, half, turn + CIRCLE / 4, turn + CIRCLE * 3 / 4, caps);
    },
    /** Dashed stroke, `on` units drawn then `off` skipped. */
    dash(x1, y1, x2, y2, width, color, alpha, on, off) {
      const dx = x2 - x1, dy = y2 - y1, length = Math.hypot(dx, dy);
      if (length < 1e-4 || !(on > 0) || !(off >= 0)) return;
      hairline(width, alpha);
      ink(color, lineAlpha);
      const ux = dx / length, uy = dy / length, nx = -uy * lineWidth / 2, ny = ux * lineWidth / 2;
      for (let at = 0; at < length; at += on + off) {
        if (!room(4, 2)) return;
        const end = Math.min(length, at + on);
        const ax = x1 + ux * at, ay = y1 + uy * at, bx = x1 + ux * end, by = y1 + uy * end;
        quadOf(ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny);
      }
    },
    /** Strokes points `from` … `to − 1` of parallel coordinate arrays. Gentle
     * corners are mitred; sharp ones are split and bevelled. `fades` and `widths`
     * hold a share of the opacity and of the width for each point. */
    polyline(xs, ys, from, to, width, color, alpha = 1, fades = null, widths = null) {
      if (to - from < 2) return;
      let h = 0, at = from;                 // half the width at the point being drawn
      const pen = () => { hairline(widths ? width * widths[at] : width, fades ? alpha * fades[at] : alpha); ink(color, lineAlpha); h = lineWidth / 2; };
      pen();
      let px = xs[from], py = ys[from], dx0 = 0, dy0 = 0, started = false, a = -1, b = -1;
      for (let i = from + 1; i <= to; i++) {
        let dx1 = 0, dy1 = 0, continues = false;
        if (i < to) {
          dx1 = xs[i] - px; dy1 = ys[i] - py;
          const length = Math.sqrt(dx1 * dx1 + dy1 * dy1);     // much faster than hypot
          if (length < 1e-4) continue;
          dx1 /= length; dy1 /= length; continues = true;
        }
        if (!room(6, 3)) return;
        if (fades || widths) pen();
        if (started && continues) {
          const dot = dx0 * dx1 + dy0 * dy1;
          if (dot > .1) {
            const k = h / (1 + dot), mx = -(dy0 + dy1) * k, my = (dx0 + dx1) * k;
            const p = vertex(px + mx, py + my), q = vertex(px - mx, py - my);
            triangle(a, b, q); triangle(a, q, p);
            a = p; b = q;
          } else {
            const p = vertex(px - dy0 * h, py + dx0 * h), q = vertex(px + dy0 * h, py - dx0 * h);
            triangle(a, b, q); triangle(a, q, p);
            a = vertex(px - dy1 * h, py + dx1 * h); b = vertex(px + dy1 * h, py - dx1 * h);
            // Fill the wedge on the outside of the turn.
            if (dx0 * dy1 - dy0 * dx1 > 0) triangle(q, b, vertex(px, py)); else triangle(p, a, vertex(px, py));
          }
        } else if (continues) {
          a = vertex(px - dy1 * h, py + dx1 * h); b = vertex(px + dy1 * h, py - dx1 * h);
        } else if (started) {
          const p = vertex(px - dy0 * h, py + dx0 * h), q = vertex(px + dy0 * h, py - dx0 * h);
          triangle(a, b, q); triangle(a, q, p);
        }
        if (continues) { dx0 = dx1; dy0 = dy1; started = true; px = xs[i]; py = ys[i]; at = i; }
      }
    },
    /** Fills between a curve and the horizontal line `base`. */
    area(xs, ys, from, to, base, color, alpha = 1) {
      if (to - from < 2) return;
      ink(color, alpha);
      for (let i = from; i < to - 1; i++) {
        if (!room(6, 2)) return;
        const x0 = xs[i], y0 = ys[i], x1 = xs[i + 1], y1 = ys[i + 1], d0 = y0 - base, d1 = y1 - base;
        if (d0 * d1 < 0) {
          const cross = x0 + (x1 - x0) * d0 / (d0 - d1), c = vertex(cross, base);
          triangle(vertex(x0, y0), c, vertex(x0, base));
          triangle(vertex(x1, y1), vertex(x1, base), c);
        } else quadOf(x0, y0, x1, y1, x1, base, x0, base);
      }
    },
    getInfo: () => ({ vertices: v, indices: n, peakVertices, capacity, dropped, clips: clipCount - 1 }),
    dispose() { geometry.dispose(); material.dispose(); },
  };
  return painter;
}

/** '#rrggbb' → [r, g, b] in display space, as the painter takes colours. */
export function rgb(hex) {
  const value = parseInt(String(hex).slice(1), 16);
  return [(value >> 16 & 255) / 255, (value >> 8 & 255) / 255, (value & 255) / 255];
}
export const WHITE = Object.freeze([1, 1, 1]);
export const BLACK = Object.freeze([0, 0, 0]);
