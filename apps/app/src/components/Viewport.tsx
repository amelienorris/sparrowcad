import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { planeToWorld, type MeshData, type PolygonProfile } from '@sparrowcad/protocol';
import type { MousePreset, Theme } from '../prefs';

interface Props {
  mesh: MeshData | null;
  /** Sketch curves to draw as polylines, for example the selected sketch. */
  profiles: PolygonProfile[];
  theme: Theme;
  mouse: MousePreset;
  /** Changes to this value re-fit the camera. */
  fitKey: number;
  /** The shown body is out of date while a rebuild runs. */
  stale?: boolean;
  /** When set, edges can be clicked to pick them by generated name. */
  picking?: { picked: ReadonlySet<string>; onToggle: (name: string) => void } | null;
}

interface Scene {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  model: THREE.Group;
  sketches: THREE.Group;
  grid: THREE.GridHelper;
  materials: {
    face: THREE.MeshStandardMaterial;
    edge: THREE.LineBasicMaterial;
    sketch: THREE.LineBasicMaterial;
    hover: LineMaterial;
    picked: LineMaterial;
  };
  /** Thick overlays for picked and hovered edges. */
  highlights: THREE.Group;
  /** One object per named edge, for picking. */
  edges: THREE.LineSegments[];
}

/** three.js viewport. Z is up, units are mm. */
export function Viewport({ mesh, profiles, theme, mouse, fitKey, picking, stale }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const s = useRef<Scene | null>(null);
  const hasFit = useRef(false);

  useEffect(() => {
    const el = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      el.dataset.webgl = 'unavailable';
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';

    const scene = new THREE.Scene();
    THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100000);
    camera.up.set(0, 0, 1);
    camera.position.set(90, -120, 80);

    scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, -2, 3);
    camera.add(key);
    scene.add(camera);

    const grid = new THREE.GridHelper(400, 40);
    grid.rotation.x = Math.PI / 2; // GridHelper lies on XZ; turn it onto XY.
    scene.add(grid);

    const materials = {
      face: new THREE.MeshStandardMaterial({
        roughness: 0.55,
        metalness: 0.05,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
      edge: new THREE.LineBasicMaterial(),
      sketch: new THREE.LineBasicMaterial(),
      hover: new LineMaterial({ linewidth: 3 }),
      picked: new LineMaterial({ linewidth: 4 }),
    };
    const highlights = new THREE.Group();
    scene.add(highlights);
    const model = new THREE.Group();
    const sketches = new THREE.Group();
    scene.add(model, sketches);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      materials.hover.resolution.set(w, h);
      materials.picked.resolution.set(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    s.current = {
      renderer,
      scene,
      camera,
      controls,
      model,
      sketches,
      grid,
      materials,
      edges: [],
      highlights,
    };
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      s.current = null;
    };
  }, []);

  // Colours follow the theme tokens.
  useEffect(() => {
    const v = s.current;
    if (!v || !host.current) return;
    const css = getComputedStyle(host.current);
    const c = (name: string) => new THREE.Color(css.getPropertyValue(name).trim() || '#888');
    v.materials.face.color = c('--model');
    v.materials.edge.color = c('--model-edge');
    v.materials.sketch.color = c('--sel');
    v.materials.hover.color = c('--sel');
    v.materials.picked.color = c('--brand');
    const gridMat = v.grid.material as THREE.LineBasicMaterial;
    gridMat.color = c('--grid');
    gridMat.transparent = true;
    gridMat.opacity = theme === 'dark' ? 0.9 : 0.8;
  }, [theme]);

  // Mouse preset: which button orbits and which pans.
  useEffect(() => {
    const v = s.current;
    if (!v) return;
    v.controls.mouseButtons =
      mouse === 'classic'
        ? { LEFT: null, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN }
        : { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  }, [mouse]);

  useEffect(() => {
    const v = s.current;
    if (!v) return;
    clear(v.model);
    if (mesh) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
      g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
      v.model.add(new THREE.Mesh(g, v.materials.face));
      v.edges = [];
      for (let i = 0; i < mesh.edgeNames.length; i++) {
        const first = mesh.edgeRanges[i * 2]!;
        const count = mesh.edgeRanges[i * 2 + 1]!;
        if (!count) continue;
        const e = new THREE.BufferGeometry();
        const pts = mesh.edges.subarray(first * 6, (first + count) * 6);
        e.setAttribute('position', new THREE.BufferAttribute(pts, 3));
        const line = new THREE.LineSegments(e, v.materials.edge);
        line.userData.name = mesh.edgeNames[i];
        v.edges.push(line);
        v.model.add(line);
      }
      if (!hasFit.current) {
        fit(v, v.model);
        hasFit.current = true;
      }
    }
  }, [mesh]);

  useEffect(() => {
    const v = s.current;
    if (!v) return;
    clear(v.sketches);
    for (const p of profiles) {
      const pts = p.points.map((pt) => new THREE.Vector3(...planeToWorld(p.plane, pt)));
      v.sketches.add(
        new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), v.materials.sketch),
      );
    }
    if (!mesh && profiles.length && !hasFit.current) fit(v, v.sketches);
  }, [profiles, mesh]);

  // Edge picking: hover highlights, a click without a drag toggles.
  const pickRef = useRef(picking);
  pickRef.current = picking;
  useEffect(() => {
    const v = s.current;
    if (!v) return;
    highlight(v, picking ? picking.picked : new Set(), null);
    host.current!.dataset.picking = picking ? 'on' : 'off';
  }, [picking, mesh]);
  useEffect(() => {
    const v = s.current;
    const el = host.current;
    if (!v || !el) return;
    const ray = new THREE.Raycaster();
    const hit = (e: PointerEvent): THREE.LineSegments | null => {
      const r = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - r.left) / r.width) * 2 - 1,
        -((e.clientY - r.top) / r.height) * 2 + 1,
      );
      ray.setFromCamera(ndc, v.camera);
      // About 6 px of slack at the target distance.
      const dist = v.camera.position.distanceTo(v.controls.target);
      const px = (2 * dist * Math.tan(THREE.MathUtils.degToRad(v.camera.fov / 2))) / r.height;
      ray.params.Line = { threshold: px * 6 };
      const hits = ray.intersectObjects(v.edges, false);
      return (hits[0]?.object as THREE.LineSegments | undefined) ?? null;
    };
    let hovered: THREE.LineSegments | null = null;
    let down: { x: number; y: number } | null = null;
    const paint = () => {
      const p = pickRef.current;
      highlight(v, p ? p.picked : new Set(), p ? hovered : null);
      el.style.cursor = p && hovered ? 'pointer' : '';
      el.dataset.hoverEdge = (hovered?.userData.name as string | undefined) ?? '';
    };
    const onMove = (e: PointerEvent) => {
      if (!pickRef.current) return;
      const h = hit(e);
      if (h !== hovered) {
        hovered = h;
        paint();
      }
    };
    const onDown = (e: PointerEvent) => {
      down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    };
    const onUp = (e: PointerEvent) => {
      const p = pickRef.current;
      if (!p || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      down = null;
      const h = hit(e);
      if (h) p.onToggle(h.userData.name as string);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    return () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
    };
  }, []);

  useEffect(() => {
    const v = s.current;
    if (!v || fitKey === 0) return;
    fit(v, v.model.children.length ? v.model : v.sketches);
  }, [fitKey]);

  return (
    <div
      ref={host}
      data-ui-id="viewport"
      className={stale ? 'viewport stale' : 'viewport'}
      style={{ position: 'absolute', inset: 0 }}
    />
  );
}

/** Draws thick lines over the picked edges and the hovered one. */
function highlight(v: Scene, picked: ReadonlySet<string>, hovered: THREE.LineSegments | null) {
  clear(v.highlights);
  for (const e of v.edges) {
    const isPicked = picked.has(e.userData.name as string);
    if (!isPicked && e !== hovered) continue;
    const g = new LineSegmentsGeometry().setPositions(
      e.geometry.getAttribute('position').array as Float32Array,
    );
    v.highlights.add(new LineSegments2(g, isPicked ? v.materials.picked : v.materials.hover));
  }
}

function clear(g: THREE.Group) {
  for (const child of [...g.children]) {
    g.remove(child);
    (child as THREE.Mesh).geometry?.dispose();
  }
}

/** Frames an object from an isometric-ish direction. */
function fit(v: Scene, obj: THREE.Object3D) {
  const box = new THREE.Box3().setFromObject(obj);
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 5);
  const dist = (radius / Math.sin(THREE.MathUtils.degToRad(v.camera.fov / 2))) * 1.5;
  const dir = new THREE.Vector3(1, -1.3, 0.9).normalize();
  v.camera.position.copy(center).addScaledVector(dir, dist);
  v.controls.target.copy(center);
  v.controls.update();
}
