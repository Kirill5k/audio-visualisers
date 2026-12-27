// Text and guides on 2D canvases, each shown as one textured rectangle that is
// redrawn only when what it shows changes. Shared by the Atlas and Atlas Mix scenes.
import * as THREE from 'three';
import { rectToWorld } from '../monitor-charts.js';
import { W, H } from './suite-draw.js';

/** `sources` are `{ name, rect: [x, y, w, h], order, key(state), draw(ctx, state) }`
 * in design units. "under" layers sit beneath the painted geometry, "over" above
 * it. A source may also have `place(state)`, which moves or fades the finished
 * layer without redrawing it: `{ dy, alpha }`. */
export function createLabelLayers(scene, renderer, sources) {
  let aspect = W / H;
  const layers = sources.map(source => {
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
    const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    mesh.renderOrder = source.order === 'under' ? 5 : 100;
    scene.add(mesh);
    return { source, canvas, ctx, material, mesh, texture: null, key: null, uploads: 0, left: 0, top: 0, box: null };
  });

  function resize(nextAspect) {
    aspect = nextAspect;
    const deviceWidth = renderer.domElement.width, deviceHeight = renderer.domElement.height;
    for (const layer of layers) {
      const { canvas, mesh, material } = layer, [x, y, w, h] = layer.source.rect;
      // Snap to whole device pixels so text is as sharp as on a 2D canvas.
      const left = Math.floor(x / W * deviceWidth), top = Math.floor(y / H * deviceHeight);
      const width = Math.max(1, Math.ceil((x + w) / W * deviceWidth) - left), height = Math.max(1, Math.ceil((y + h) / H * deviceHeight) - top);
      if (width !== canvas.width || height !== canvas.height || !layer.texture) {
        canvas.width = width; canvas.height = height;
        layer.texture?.dispose();
        layer.texture = new THREE.CanvasTexture(canvas);
        layer.texture.colorSpace = THREE.SRGBColorSpace;
        layer.texture.minFilter = THREE.LinearFilter;
        layer.texture.generateMipmaps = false;
        material.map = layer.texture;
        material.needsUpdate = true;
      }
      layer.left = left; layer.top = top;
      layer.box = rectToWorld({ x: left / deviceWidth, y: top / deviceHeight, w: width / deviceWidth, h: height / deviceHeight }, aspect, 0);
      mesh.scale.set(layer.box.width, layer.box.height, 1);
      mesh.position.set(layer.box.cx, layer.box.cy, 0);
      layer.key = null;
    }
  }

  /** Redraws the layers whose key changed. `settingsKey` holds what they all depend on. */
  function update(settingsKey, state) {
    for (const layer of layers) {
      const { source, canvas, ctx, mesh, material, box } = layer, key = `${settingsKey}|${source.key(state)}`;
      if (key !== layer.key) {
        layer.key = key;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.setTransform(renderer.domElement.width / W, 0, 0, renderer.domElement.height / H, -layer.left, -layer.top);
        ctx.globalAlpha = 1;
        source.draw(ctx, state);
        layer.texture.needsUpdate = true;
        layer.uploads++;
      }
      if (!source.place) continue;
      const { dy = 0, alpha = 1 } = source.place(state) || {};
      mesh.position.y = box.cy - dy * 100 / W;
      material.opacity = Math.max(0, Math.min(1, alpha));
      mesh.visible = alpha > 0;
    }
  }

  return {
    resize, update,
    /** Redraws everything on the next update. */
    invalidate() { for (const layer of layers) layer.key = null; },
    getInfo: () => layers.map(({ source, canvas, uploads }) => ({ name: source.name, order: source.order, width: canvas.width, height: canvas.height, uploads })),
    dispose() { for (const layer of layers) { layer.mesh.geometry.dispose(); layer.material.dispose(); layer.texture?.dispose(); } },
  };
}
