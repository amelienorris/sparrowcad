import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { MeshData } from '@sparrowcad/protocol';

/**
 * The render button: one still picture of the part in a small studio, with a
 * few materials, soft light from a room environment, a key light and a
 * shadow on the floor. Settings live on the device, never in the file.
 */

export type RenderMaterial = 'plastic' | 'gloss' | 'aluminium' | 'steel' | 'brass' | 'clay';
export type RenderBackground = 'white' | 'studio' | 'dark' | 'clear';
export type RenderAngle = 'iso' | 'front' | 'top' | 'low';

export interface RenderSettings {
  material: RenderMaterial;
  /** Colour for plastics, as #rrggbb. */
  color: string;
  background: RenderBackground;
  angle: RenderAngle;
  edges: boolean;
  shadow: boolean;
}

export const RENDER_DEFAULTS: RenderSettings = {
  material: 'plastic',
  color: '#2f6fde',
  background: 'white',
  angle: 'iso',
  edges: false,
  shadow: true,
};

export const MATERIAL_LABEL: Record<RenderMaterial, string> = {
  plastic: 'Matte plastic',
  gloss: 'Glossy plastic',
  aluminium: 'Brushed aluminium',
  steel: 'Polished steel',
  brass: 'Brass',
  clay: 'Clay',
};

/** Whether the material takes the chosen colour. */
export const takesColor = (m: RenderMaterial) => m === 'plastic' || m === 'gloss';

export const SWATCHES = ['#2f6fde', '#e4572e', '#29a36a', '#f2b134', '#22262e', '#f4f4f2'];

const BACKGROUND: Record<RenderBackground, [string, string] | null> = {
  white: ['#ffffff', '#eef0f3'],
  studio: ['#d9dde3', '#9aa3ae'],
  dark: ['#3a3f47', '#15181c'],
  clear: null,
};

/** Unit direction from the part toward the camera, z up. */
export const ANGLES: Record<RenderAngle, [number, number, number]> = {
  iso: [0.62, -0.78, 0.55],
  front: [0.0001, -1, 0.12],
  top: [0.0001, -0.0001, 1],
  low: [0.85, -0.5, 0.18],
};

const STORE = 'sparrowcad.render.v1';

export function loadRenderSettings(): RenderSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Partial<RenderSettings>;
    return { ...RENDER_DEFAULTS, ...(saved ?? {}) };
  } catch {
    return RENDER_DEFAULTS;
  }
}

export function saveRenderSettings(s: RenderSettings) {
  try {
    localStorage.setItem(STORE, JSON.stringify(s));
  } catch {
    // Storage full or blocked: the settings just won't be remembered.
  }
}

function material(s: RenderSettings): THREE.MeshPhysicalMaterial {
  const base = { side: THREE.DoubleSide } as const;
  switch (s.material) {
    case 'plastic':
      return new THREE.MeshPhysicalMaterial({
        ...base,
        color: s.color,
        roughness: 0.55,
        metalness: 0,
      });
    case 'gloss':
      return new THREE.MeshPhysicalMaterial({
        ...base,
        color: s.color,
        roughness: 0.25,
        metalness: 0,
        clearcoat: 1,
        clearcoatRoughness: 0.08,
      });
    case 'aluminium':
      return new THREE.MeshPhysicalMaterial({
        ...base,
        color: '#c9ccd1',
        roughness: 0.35,
        metalness: 1,
      });
    case 'steel':
      return new THREE.MeshPhysicalMaterial({
        ...base,
        color: '#dfe2e6',
        roughness: 0.12,
        metalness: 1,
      });
    case 'brass':
      return new THREE.MeshPhysicalMaterial({
        ...base,
        color: '#d4a64a',
        roughness: 0.25,
        metalness: 1,
      });
    case 'clay':
      return new THREE.MeshPhysicalMaterial({
        ...base,
        color: '#e9e4dc',
        roughness: 0.9,
        metalness: 0,
      });
  }
}

/**
 * Where the camera goes to frame a box from `dir`, with a field of view of
 * `fov` degrees and a little room round the edge.
 */
export function frame(
  min: readonly number[],
  max: readonly number[],
  dir: readonly number[],
  fov = 30,
  aspect = 4 / 3,
): { position: [number, number, number]; target: [number, number, number]; distance: number } {
  const target = [0, 1, 2].map((k) => (min[k]! + max[k]!) / 2) as [number, number, number];
  const radius = Math.max(1e-3, Math.hypot(...[0, 1, 2].map((k) => max[k]! - min[k]!)) / 2);
  const half = (Math.min(fov, fov * aspect) * Math.PI) / 360;
  const distance = (radius / Math.sin(half)) * 1.08;
  const l = Math.hypot(dir[0]!, dir[1]!, dir[2]!) || 1;
  const position = [0, 1, 2].map((k) => target[k]! + (dir[k]! / l) * distance) as [
    number,
    number,
    number,
  ];
  return { position, target, distance };
}

/** Renders the mesh to a canvas of the given size and returns it. */
export function renderPicture(
  mesh: MeshData,
  s: RenderSettings,
  width: number,
  height: number,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: s.background === 'clear',
    preserveDrawingBuffer: true,
  });
  try {
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = s.shadow;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    const bg = BACKGROUND[s.background];
    if (bg) scene.background = gradient(bg[0], bg[1]);

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
    g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    g.computeBoundingBox();
    const box = g.boundingBox!;
    const part = new THREE.Mesh(g, material(s));
    part.castShadow = true;
    part.receiveShadow = true;
    scene.add(part);
    if (s.edges && mesh.edges.length) {
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.BufferAttribute(mesh.edges, 3));
      const dark = s.background === 'dark' ? '#e8ebef' : '#1b2230';
      scene.add(
        new THREE.LineSegments(
          eg,
          new THREE.LineBasicMaterial({ color: dark, transparent: true, opacity: 0.55 }),
        ),
      );
    }

    const min = box.min.toArray();
    const max = box.max.toArray();
    const size = Math.max(...[0, 1, 2].map((k) => max[k]! - min[k]!), 1);
    const cam = new THREE.PerspectiveCamera(30, width / height, size / 100, size * 50);
    cam.up.set(0, 0, 1);
    const f = frame(min, max, ANGLES[s.angle], 30, width / height);
    cam.position.set(...f.position);
    cam.lookAt(...f.target);

    // Key light up and to the side of the camera; the room gives the fill.
    const key = new THREE.DirectionalLight('#ffffff', 1.6);
    key.position.set(f.target[0] - size * 1.2, f.target[1] - size * 1.6, f.target[2] + size * 3);
    key.target.position.set(...f.target);
    scene.add(key, key.target);
    if (s.shadow) {
      key.castShadow = true;
      key.shadow.mapSize.set(2048, 2048);
      key.shadow.radius = 6;
      key.shadow.bias = -0.0005;
      key.shadow.normalBias = size * 0.002;
      const c = key.shadow.camera;
      c.left = c.bottom = -size * 1.5;
      c.right = c.top = size * 1.5;
      c.near = size * 0.1;
      c.far = size * 8;
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(size * 12, size * 12),
        new THREE.ShadowMaterial({ opacity: s.background === 'dark' ? 0.45 : 0.22 }),
      );
      floor.position.set(f.target[0], f.target[1], min[2]! - size * 0.001);
      floor.receiveShadow = true;
      scene.add(floor);
    }

    renderer.render(scene, cam);
    pmrem.dispose();
    env.dispose();
    // Copy out, so the WebGL context can go straight away.
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    out.getContext('2d')!.drawImage(canvas, 0, 0);
    return out;
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

/** A soft top-to-bottom gradient for the backdrop. */
function gradient(top: string, bottom: string): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 2;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, top);
  grad.addColorStop(1, bottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
