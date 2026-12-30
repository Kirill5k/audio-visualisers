// Text that may move. Every label is drawn once, on a canvas of its own, and from
// then on only placed, so a name can glide beside a picture without being redrawn.
import * as THREE from 'three';
import { clamp } from '../atlas-suite/suite-dsp.js';
import { titleScroll } from './mix-model.js';

const FONT = '"Inter", sans-serif';
const KEPT = 256;                         // labels that stay ready although nothing shows them
const PATCHES = 32;
const OVER = {
  transparent: true, depthTest: false, depthWrite: false,
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
};
const ON_SCREEN = 'vec4 onScreen(vec2 p) { return vec4(p.x / uRes.x * 2. - 1., 1. - p.y / uRes.y * 2., 0., 1.); }';

export function createTextBoard(scene) {
  const resolution = { value: new THREE.Vector2(1920, 1080) };
  const labels = new Map(), fitted = new Map(), pool = [], corners = new THREE.PlaneGeometry(1, 1);
  const ruler = document.createElement('canvas').getContext('2d');
  let scale = 1, used = 0, frame = 0, patches = 0;

  const setFont = (ctx, { size, weight = 500, spacing = 0 }) => { ctx.font = `${weight} ${size}px ${FONT}`; ctx.letterSpacing = `${spacing}px`; };
  /** Width of a label in design units, without the gap after its last letter. */
  function measure(label, style) {
    setFont(ruler, style);
    return ruler.measureText(label).width - (label ? style.spacing || 0 : 0);
  }

  /** Empty space before a label's first letter, which large text has to give up to
   * stand on a margin with small text. */
  function inset(label, style) {
    setFont(ruler, style);
    return label ? -ruler.measureText(label).actualBoundingBoxLeft : 0;
  }

  function labelOf(text, style) {
    const { size, color, weight = 500, spacing = 0 } = style, key = `${text}\u0001${color}|${size}|${weight}|${spacing}`;
    let label = labels.get(key);
    if (!label) {
      // Room for whatever reaches beyond the letters' own boxes.
      const width = measure(text, style), pad = size * .4 + 2, detail = Math.min(scale, 8192 / (width + pad * 2));
      const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
      const left = Math.ceil(pad * detail), base = Math.ceil((size * 1.1 + 2) * detail);
      canvas.width = left * 2 + Math.ceil(width * detail); canvas.height = base + Math.ceil((size * .45 + 2) * detail);
      ctx.setTransform(detail, 0, 0, detail, left, base);
      setFont(ctx, style);
      ctx.fillStyle = color; ctx.textBaseline = 'alphabetic';
      ctx.fillText(text, 0, 0);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.NoColorSpace; texture.premultiplyAlpha = true;
      texture.minFilter = THREE.LinearFilter; texture.generateMipmaps = false;
      label = { texture, width, left, base, across: canvas.width, down: canvas.height, stretch: scale / detail, frame };
    }
    // The longest unused label is the first in the map.
    labels.delete(key); labels.set(key, label);
    label.frame = frame;
    return label;
  }

  function sheet() {
    if (used < pool.length) return pool[used++];
    const uniforms = { uRes: resolution, uMap: { value: null }, uBox: { value: new THREE.Vector4() }, uAlpha: { value: 1 }, uCut: { value: new THREE.Vector4() } };
    const mesh = new THREE.Mesh(corners, new THREE.ShaderMaterial({
      uniforms, ...OVER, side: THREE.DoubleSide,
      vertexShader: `uniform vec2 uRes; uniform vec4 uBox; varying vec2 vUv; ${ON_SCREEN}
        void main() { vUv = uv; gl_Position = onScreen(uBox.xy + vec2(position.x + .5, .5 - position.y) * uBox.zw); }`,
      fragmentShader: `uniform sampler2D uMap; uniform float uAlpha; uniform vec4 uCut; varying vec2 vUv;
        void main() {
          float seen = min(clamp((gl_FragCoord.x - uCut.x) / uCut.z, 0., 1.), clamp((uCut.y - gl_FragCoord.x) / uCut.w, 0., 1.));
          gl_FragColor = texture2D(uMap, vUv) * uAlpha * seen;
        }`,
    }));
    mesh.frustumCulled = false; mesh.renderOrder = 100;
    scene.add(mesh);
    pool.push({ mesh, uniforms });
    return pool[used++];
  }

  // Soft dark patches that keep text readable where a picture runs behind it.
  const boxes = new THREE.InstancedBufferAttribute(new Float32Array(PATCHES * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const looks = new THREE.InstancedBufferAttribute(new Float32Array(PATCHES * 2), 2).setUsage(THREE.DynamicDrawUsage);
  const patchGeometry = new THREE.InstancedBufferGeometry();
  patchGeometry.setAttribute('position', corners.getAttribute('position').clone());
  patchGeometry.setIndex([...corners.index.array]);
  patchGeometry.setAttribute('aBox', boxes); patchGeometry.setAttribute('aLook', looks);
  const patchScale = { value: 1 };
  const patchMesh = new THREE.Mesh(patchGeometry, new THREE.ShaderMaterial({
    uniforms: { uRes: resolution, uScale: patchScale }, ...OVER, side: THREE.DoubleSide,
    vertexShader: `attribute vec4 aBox; attribute vec2 aLook; uniform vec2 uRes; uniform float uScale; varying vec2 vAway, vHalf, vLook; ${ON_SCREEN}
      void main() { vHalf = aBox.zw; vLook = aLook; vAway = position.xy * 2. * (aBox.zw + aLook.x); gl_Position = onScreen((aBox.xy + vAway) * uScale); }`,
    fragmentShader: `varying vec2 vAway, vHalf, vLook;
      void main() { gl_FragColor = vec4(0., 0., 0., vLook.y * (1. - smoothstep(0., 1., length(max(abs(vAway) - vHalf, 0.)) / vLook.x))); }`,
  }));
  patchMesh.frustumCulled = false; patchMesh.renderOrder = 70;
  scene.add(patchMesh);

  /** Darkens the picture around a line of text that starts at x and is `width` wide. */
  function patch(x, y, width, size, strength) {
    if (!(strength > 0) || patches === PATCHES) return;
    const soft = 44 + size * 1.1;
    boxes.setXYZW(patches, x + width / 2, y - size * .36, width / 2, size * .2);
    looks.setXY(patches++, soft, strength);
  }

  const startOf = (x, width, align) => align === 'right' ? x - width : align === 'center' ? x - width / 2 : x;

  /** Places a label with its baseline at y. Text that stands still sits on whole
   * device pixels, which keeps it as sharp as on a 2D canvas; `moves` lets it
   * glide between them. `patch` darkens what is behind it. */
  function text(label, x, y, { align = 'left', alpha = 1, moves = false, cut = null, patch: strength = 0, ...style }) {
    if (!label || !(alpha > 0)) return;
    const { texture, width, left, base, across, down, stretch } = labelOf(label, style), { mesh, uniforms } = sheet();
    const from = startOf(x, width, align), at = value => moves ? value * scale : Math.round(value * scale);
    patch(from, y, width, style.size, strength * clamp(alpha));
    uniforms.uMap.value = texture;
    uniforms.uBox.value.set(at(from) - left * stretch, at(y) - base * stretch, across * stretch, down * stretch);
    uniforms.uAlpha.value = clamp(alpha);
    if (cut) uniforms.uCut.value.set((cut.left - 1) * scale, cut.right * scale, Math.max(1e-3, cut.fadeLeft * scale), Math.max(1e-3, cut.fadeRight * scale));
    else uniforms.uCut.value.set(-1, 1e6, 1e-3, 1e-3);
    mesh.visible = true;
  }

  /** A name in a column `room` wide. One that is too long runs round, starting
   * some time after `since` seconds have passed (see titleScroll). */
  function running(label, x, y, room, since, { patch: strength = 0, alpha = 1, ...style }) {
    const width = measure(label, style), { offset, gap } = titleScroll(since, width, room);
    if (!gap) { text(label, x, y, { ...style, alpha, patch: strength }); return offset; }
    // Resting at its start, the name's first letters are not cut off.
    const fade = style.size * 1.6, cut = { left: x, right: x + room, fadeLeft: fade * clamp(Math.min(offset, width + gap - offset) / fade), fadeRight: fade };
    patch(x, y, room, style.size, strength * clamp(alpha));
    text(label, x - offset, y, { ...style, alpha, cut, moves: offset > 0 });
    text(label, x - offset + width + gap, y, { ...style, alpha, cut, moves: true });
    return offset;
  }

  /** Shortens a label with an ellipsis where it is wider than its column. */
  function fit(label, room, style) {
    const key = `${label}\u0001${style.size}|${style.weight || 500}|${style.spacing || 0}|${Math.round(room)}`;
    if (fitted.has(key)) return fitted.get(key);
    let short = label;
    if (measure(label, style) > room) {
      const letters = Array.from(label), cutAt = count => `${letters.slice(0, count).join('').trimEnd()}…`;
      let low = 0, high = letters.length - 1;
      while (low < high) { const middle = (low + high + 1) >> 1; if (measure(cutAt(middle), style) <= room) low = middle; else high = middle - 1; }
      short = cutAt(low);
    }
    if (fitted.size > 2000) fitted.clear();
    fitted.set(key, short);
    return short;
  }

  return {
    measure, inset, fit, text, running, patch,
    /** Starts a frame. `pixels` is device pixels per design unit. */
    begin(width, height, pixels) {
      if (pixels !== scale) { for (const label of labels.values()) label.texture.dispose(); labels.clear(); }
      scale = patchScale.value = pixels; resolution.value.set(width, height);
      used = 0; patches = 0; frame++;
    },
    end() {
      for (let i = used; i < pool.length; i++) pool[i].mesh.visible = false;
      patchGeometry.instanceCount = patches; patchMesh.visible = patches > 0;
      boxes.needsUpdate = looks.needsUpdate = patches > 0;
      for (const [key, label] of labels) {
        if (labels.size <= KEPT || label.frame === frame) break;
        label.texture.dispose(); labels.delete(key);
      }
    },
    getInfo: () => ({ labels: labels.size, shown: used, patches }),
    dispose() {
      for (const label of labels.values()) label.texture.dispose();
      for (const { mesh } of pool) mesh.material.dispose();
      corners.dispose(); patchGeometry.dispose(); patchMesh.material.dispose();
    },
  };
}
