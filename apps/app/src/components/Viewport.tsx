import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { planeToWorld, type MeshData, type Profile } from '@sparrowcad/protocol';
import type { MousePreset, Theme } from '../prefs';

interface Props {
  mesh: MeshData | null;
  /** Sketch outlines to draw, for example the selected sketch. */
  profiles: Profile[];
  theme: Theme;
  mouse: MousePreset;
  /** Changes to this value re-fit the camera. */
  fitKey: number;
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
  };
}

/** three.js viewport. Z is up, units are mm. */
export function Viewport({ mesh, profiles, theme, mouse, fitKey }: Props) {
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
    };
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

    s.current = { renderer, scene, camera, controls, model, sketches, grid, materials };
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
      const e = new THREE.BufferGeometry();
      e.setAttribute('position', new THREE.BufferAttribute(mesh.edges, 3));
      v.model.add(new THREE.LineSegments(e, v.materials.edge));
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
      pts.push(pts[0]!.clone());
      v.sketches.add(
        new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), v.materials.sketch),
      );
    }
    if (!mesh && profiles.length && !hasFit.current) fit(v, v.sketches);
  }, [profiles, mesh]);

  useEffect(() => {
    const v = s.current;
    if (!v || fitKey === 0) return;
    fit(v, v.model.children.length ? v.model : v.sketches);
  }, [fitKey]);

  return <div ref={host} data-ui-id="viewport" style={{ position: 'absolute', inset: 0 }} />;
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
