import { useEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import {
  PLANE_FRAMES,
  planeToWorld,
  type MeshData,
  type PolygonProfile,
  type Vec3,
} from '@sparrowcad/protocol';
import { pointCandidates, pointKey } from '@sparrowcad/core';
import type { MousePreset, Theme } from '../prefs';
import {
  choosePick,
  cornersOf,
  samePick,
  toSegment2D,
  EDGE_PICK_PX,
  type Candidate,
  type MeasurePick,
} from '../measure';

/** A dimension line drawn over the model, with its label at the middle. */
export interface MeasureLine {
  key: string;
  from: readonly [number, number, number];
  to: readonly [number, number, number];
  label: string;
  /** Kept on screen until removed, drawn in the brand colour. */
  pinned?: boolean;
}

interface Props {
  mesh: MeshData | null;
  /** Sketch curves to draw as polylines, for example the selected sketch. */
  profiles: PolygonProfile[];
  theme: Theme;
  /** Changes when the theme's colours do (dark style, accent, light viewport). */
  skin?: string;
  mouse: MousePreset;
  /** Changes to this value re-fit the camera. */
  fitKey: number;
  /** The shown body is out of date while a rebuild runs. */
  stale?: boolean;
  /** A click (not a drag) on empty space, outside the part. */
  onEmptyClick?: () => void;
  /** View keys: F fit, 1 front, 2 top, 3 right, 0 iso, arrows orbit, +/- zoom. */
  keys?: boolean;
  /** A panel that can slide over the right of the view; the context bar stays clear of it. */
  cover?: RefObject<HTMLElement | null>;
  /**
   * When set, edges or faces can be clicked to pick them by generated name;
   * points are corners and edge middles, picked as `edge@start|mid|end`.
   */
  picking?: {
    kind: 'edges' | 'faces' | 'points';
    picked: ReadonlySet<string>;
    onToggle: (name: string) => void;
  } | null;
  /**
   * What the context bar sits over: faces whose generated names match, or the
   * drawn sketches. Null hides the bar.
   */
  anchor?: { faces: (name: string) => boolean } | { sketches: true } | null;
  /** The context bar: kept just above the anchor as the view moves. */
  contextBar?: ReactNode;
  /** Outside picking, a click on the body reports the face under it. */
  onFaceClick?: (name: string) => void;
  /** Edges a failed feature blames, by generated name, drawn in red. */
  blamed?: readonly string[] | null;
  /** The part's axes to draw through the origin. */
  axes?: readonly ('X' | 'Y' | 'Z')[];
  /**
   * Outside picking, a click near an edge reports the edge instead of the
   * face behind it, and edges light up as the cursor nears them.
   */
  onEdgeClick?: (name: string) => void;
  /** An edge drawn as selected outside picking. */
  selectedEdge?: string | null;
  /** Faces drawn as selected outside picking, for example one part of an assembly. */
  selectedFaces?: ((name: string) => boolean) | null;
  /** RGB per mesh vertex, 0..1, to colour the body (stress results); null for the plain look. */
  colors?: Float32Array | null;
  /** Tool paths as line segments, pairs of xyz points; the body goes see-through under them. */
  paths?: Float32Array | null;
  /** Cut planes to show, as quads: four xyz corners each, in order round the edge. */
  planes?: Float32Array | null;
  /**
   * The measure tool: faces, edges and corners can be clicked, a corner or
   * edge near the cursor winning over the face behind it.
   */
  measure?: {
    picks: readonly MeasurePick[];
    onPick: (p: MeasurePick) => void;
  } | null;
  /** Dimension lines to draw, live or pinned. */
  lines?: readonly MeasureLine[];
}

interface Scene {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  model: THREE.Group;
  sketches: THREE.Group;
  grid: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;
  materials: {
    face: THREE.MeshStandardMaterial;
    /** The body coloured per vertex, for stress results. */
    tinted: THREE.MeshStandardMaterial;
    /** The body faded so tool paths show through. */
    ghost: THREE.MeshStandardMaterial;
    path: THREE.LineBasicMaterial;
    /** Cut planes, see-through. */
    plane: THREE.MeshBasicMaterial;
    edge: THREE.LineBasicMaterial;
    sketch: THREE.LineBasicMaterial;
    hover: LineMaterial;
    picked: LineMaterial;
    blamed: LineMaterial;
    faceHover: THREE.MeshBasicMaterial;
    facePicked: THREE.MeshBasicMaterial;
    faceSelected: THREE.MeshBasicMaterial;
    corner: THREE.PointsMaterial;
    cornerPicked: THREE.PointsMaterial;
    dimension: LineMaterial;
    dimensionPinned: LineMaterial;
  };
  /** Thick overlays for picked and hovered edges. */
  highlights: THREE.Group;
  /** Edges a failed feature blames. */
  blamedEdges: THREE.Group;
  /** The part's X, Y and Z axes, when shown. */
  datum: THREE.Group;
  /** A camera move in progress, eased in the render loop. */
  move: CameraMove | null;
  /** One object per named edge, for picking. */
  edges: THREE.LineSegments[];
  /** The body, and the face name of each of its triangles, for face picking. */
  body: THREE.Mesh | null;
  faceOfTriangle: string[];
  /** World box the context bar follows. */
  anchorBox: THREE.Box3 | null;
  /** Ends of open edges, for picking corners. */
  corners: Vec3[];
  /** Picks, hover and dimension lines of the measure tool. */
  measureMarks: THREE.Group;
  /** Asks for a frame. The view only draws when something changed. */
  invalidate: () => void;
}

/** three.js viewport. Z is up, units are mm. */
export function Viewport({
  mesh,
  profiles,
  theme,
  skin,
  mouse,
  fitKey,
  picking,
  stale,
  anchor,
  contextBar,
  onEmptyClick,
  cover,
  keys = true,
  onFaceClick,
  onEdgeClick,
  selectedEdge = null,
  selectedFaces,
  blamed = null,
  axes = [],
  colors = null,
  paths = null,
  planes = null,
  measure = null,
  lines = [],
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const triad = useRef<SVGSVGElement>(null);
  const s = useRef<Scene | null>(null);
  // The points that can be picked, while picking points.
  const pickingPoints = picking?.kind === 'points';
  const spotList = useMemo(
    () =>
      pickingPoints && mesh
        ? pointCandidates(mesh).map((p) => ({
            key: pointKey(p.ref),
            at: new THREE.Vector3(...p.at),
          }))
        : [],
    [pickingPoints, mesh],
  );
  const spots = useRef(spotList);
  spots.current = spotList;
  const hasFit = useRef(false);
  const coverRef = useRef(cover);
  coverRef.current = cover;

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

    const helper = new THREE.GridHelper(400, 40);
    const grid = new THREE.LineSegments(helper.geometry, gridMaterial());
    (helper.material as THREE.Material).dispose();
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
      tinted: new THREE.MeshStandardMaterial({
        roughness: 0.6,
        metalness: 0,
        vertexColors: true,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      }),
      ghost: new THREE.MeshStandardMaterial({
        roughness: 0.55,
        metalness: 0.05,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
      path: new THREE.LineBasicMaterial(),
      plane: new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
      edge: new THREE.LineBasicMaterial(),
      sketch: new THREE.LineBasicMaterial(),
      hover: new LineMaterial({ linewidth: 3 }),
      picked: new LineMaterial({ linewidth: 4 }),
      blamed: new LineMaterial({ linewidth: 4 }),
      faceHover: overlay(0.35),
      facePicked: overlay(0.6),
      faceSelected: overlay(0.22),
      corner: new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, depthTest: false }),
      cornerPicked: new THREE.PointsMaterial({
        size: 12,
        sizeAttenuation: false,
        depthTest: false,
      }),
      dimension: new LineMaterial({ linewidth: 2, depthTest: false }),
      dimensionPinned: new LineMaterial({ linewidth: 2, depthTest: false }),
    };
    const highlights = new THREE.Group();
    const measureMarks = new THREE.Group();
    measureMarks.renderOrder = 10;
    scene.add(highlights, measureMarks);
    const blamedEdges = new THREE.Group();
    scene.add(blamedEdges);
    const datum = new THREE.Group();
    scene.add(datum);
    const model = new THREE.Group();
    const sketches = new THREE.Group();
    scene.add(model, sketches);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    // Grabbing the view cancels any camera move in progress.
    controls.addEventListener('start', () => {
      if (s.current) s.current.move = null;
    });

    // Draw on demand: an idle view costs nothing. Scene changes, pointer
    // input and resizes ask for a frame; camera moves are caught in the loop.
    let dirty = true;
    const invalidate = () => {
      dirty = true;
    };
    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      if (!w || !h) return;
      invalidate();
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      materials.hover.resolution.set(w, h);
      materials.picked.resolution.set(w, h);
      materials.blamed.resolution.set(w, h);
      materials.dimension.resolution.set(w, h);
      materials.dimensionPinned.resolution.set(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    for (const type of ['pointermove', 'pointerdown', 'pointerup', 'pointerleave', 'wheel'])
      el.addEventListener(type, invalidate, { passive: true });
    const lastPos = new THREE.Vector3(NaN, NaN, NaN);
    const lastQuat = new THREE.Quaternion();

    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      const v = s.current;
      if (v?.move) step(v, performance.now());
      controls.update();
      const moved = !camera.position.equals(lastPos) || !camera.quaternion.equals(lastQuat);
      if (!dirty && !moved) return;
      dirty = false;
      lastPos.copy(camera.position);
      lastQuat.copy(camera.quaternion);
      if (v) {
        // Fade the grid from 1.5x to 3x the viewing distance.
        const d = camera.position.distanceTo(controls.target);
        v.grid.material.uniforms.fadeFrom!.value = d * 1.5;
        v.grid.material.uniforms.fadeTo!.value = d * 3;
      }
      renderer.render(scene, camera);
      if (v) placeBar(v, bar.current, el, coverRef.current?.current ?? null);
      if (v) placeLabels(v, labels.current, linesRef.current, el);
      drawTriad(camera, triad.current);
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
      body: null,
      faceOfTriangle: [],
      highlights,
      blamedEdges,
      datum,
      move: null,
      anchorBox: null,
      corners: [],
      measureMarks,
      invalidate,
    };
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      for (const type of ['pointermove', 'pointerdown', 'pointerup', 'pointerleave', 'wheel'])
        el.removeEventListener(type, invalidate);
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
    v.materials.ghost.color = c('--model');
    v.materials.path.color = c('--brand');
    v.materials.plane.color = c('--brand');
    v.materials.edge.color = c('--model-edge');
    v.materials.sketch.color = c('--sel');
    v.materials.hover.color = c('--sel');
    v.materials.picked.color = c('--brand');
    v.materials.blamed.color = c('--red');
    v.materials.faceHover.color = c('--sel');
    v.materials.facePicked.color = c('--brand');
    v.materials.faceSelected.color = c('--sel');
    v.materials.corner.color = c('--sel');
    v.materials.cornerPicked.color = c('--brand');
    v.materials.dimension.color = c('--sel');
    v.materials.dimensionPinned.color = c('--brand');
    const gridMat = v.grid.material;
    gridMat.uniforms.color!.value = c('--grid');
    gridMat.uniforms.opacity!.value = theme === 'dark' ? 0.9 : 0.8;
  }, [theme, skin]);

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
      v.body = new THREE.Mesh(g, v.materials.face);
      v.model.add(v.body);
      v.faceOfTriangle = [];
      for (let i = 0; i < mesh.faceNames.length; i++) {
        const first = mesh.faceRanges[i * 2]! / 3;
        const count = mesh.faceRanges[i * 2 + 1]! / 3;
        for (let t = 0; t < count; t++) v.faceOfTriangle[first + t] = mesh.faceNames[i]!;
      }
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
      v.corners = cornersOf(mesh);
      if (!hasFit.current) {
        fit(v, v.model);
        hasFit.current = true;
      }
    } else {
      v.corners = [];
    }
  }, [mesh]);

  useEffect(() => {
    const body = s.current?.body;
    if (!body || !mesh) return;
    const g = body.geometry;
    if (colors && colors.length === mesh.positions.length) {
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      body.material = s.current!.materials.tinted;
    } else {
      g.deleteAttribute('color');
      body.material = paths ? s.current!.materials.ghost : s.current!.materials.face;
    }
  }, [mesh, colors, paths]);

  useEffect(() => {
    const v = s.current;
    if (!v || !paths) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(paths, 3));
    const lines = new THREE.LineSegments(g, v.materials.path);
    v.scene.add(lines);
    return () => {
      v.scene.remove(lines);
      g.dispose();
    };
  }, [paths]);

  useEffect(() => {
    const v = s.current;
    if (!v || !planes) return;
    const quads = planes.length / 12;
    const fill = new THREE.BufferGeometry();
    fill.setAttribute('position', new THREE.BufferAttribute(planes, 3));
    fill.setIndex(
      Array.from({ length: quads }, (_, q) => [0, 1, 2, 0, 2, 3].map((i) => q * 4 + i)).flat(),
    );
    const rim = new THREE.BufferGeometry();
    rim.setAttribute('position', new THREE.BufferAttribute(planes, 3));
    rim.setIndex(
      Array.from({ length: quads }, (_, q) =>
        [0, 1, 1, 2, 2, 3, 3, 0].map((i) => q * 4 + i),
      ).flat(),
    );
    const group = new THREE.Group();
    group.add(
      new THREE.Mesh(fill, v.materials.plane),
      new THREE.LineSegments(rim, v.materials.path),
    );
    v.scene.add(group);
    return () => {
      v.scene.remove(group);
      fill.dispose();
      rim.dispose();
    };
  }, [planes]);

  useEffect(() => {
    const v = s.current;
    if (!v) return;
    clear(v.sketches);
    for (const p of profiles) {
      const n = PLANE_FRAMES[p.plane].normal;
      const k = p.offset ?? 0;
      const pts = p.points.map((pt) => {
        const [x, y, z] = planeToWorld(p.plane, pt);
        return new THREE.Vector3(x + n[0] * k, y + n[1] * k, z + n[2] * k);
      });
      v.sketches.add(
        new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), v.materials.sketch),
      );
    }
    if (!mesh && profiles.length && !hasFit.current) fit(v, v.sketches);
  }, [profiles, mesh]);

  // Datum axes: long thin lines through the origin, as far out as the part and then some.
  const axesKey = axes.join('');
  useEffect(() => {
    const v = s.current;
    if (!v || !host.current) return;
    const g = v.datum;
    for (const child of [...g.children]) {
      g.remove(child);
      const line = child as THREE.Line;
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
    }
    const box = new THREE.Box3().setFromObject(v.model);
    const reach = box.isEmpty()
      ? 50
      : Math.max(
          50,
          1.25 * Math.max(...box.min.toArray().map(Math.abs), ...box.max.toArray().map(Math.abs)),
        );
    const css = getComputedStyle(host.current);
    for (const a of AXES) {
      if (!axesKey.includes(a.name)) continue;
      const color = new THREE.Color(css.getPropertyValue(a.color.slice(4, -1)).trim() || '#888');
      const geo = new THREE.BufferGeometry().setFromPoints([
        a.dir.clone().multiplyScalar(-reach),
        a.dir.clone().multiplyScalar(reach),
      ]);
      const line = new THREE.Line(
        geo,
        new THREE.LineDashedMaterial({ color, dashSize: reach / 40, gapSize: reach / 80 }),
      );
      line.computeLineDistances();
      line.userData.axis = a.name;
      g.add(line);
    }
    host.current.dataset.axes = axesKey;
  }, [axesKey, mesh, theme, skin]);

  // Measure: picks and dimension lines, drawn over everything.
  const labels = useRef<HTMLDivElement>(null);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const measureRef = useRef(measure);
  measureRef.current = measure;
  const measureHover = useRef<MeasurePick | null>(null);
  const paintMeasureRef = useRef(() => {});
  paintMeasureRef.current = () => {
    const v = s.current;
    if (!v) return;
    paintMeasure(v, measureRef.current?.picks ?? [], measureHover.current, linesRef.current);
  };
  useEffect(() => {
    if (!measure) measureHover.current = null;
    paintMeasureRef.current();
  }, [measure, lines, mesh]);

  // Edge picking: hover highlights, a click without a drag toggles.
  const pickRef = useRef(picking);
  pickRef.current = picking;
  const emptyRef = useRef(onEmptyClick);
  emptyRef.current = onEmptyClick;
  const faceClickRef = useRef(onFaceClick);
  faceClickRef.current = onFaceClick;
  const selectedRef = useRef(selectedFaces);
  selectedRef.current = selectedFaces;
  const edgeClickRef = useRef(onEdgeClick);
  edgeClickRef.current = onEdgeClick;
  const selectedEdgeRef = useRef(selectedEdge);
  selectedEdgeRef.current = selectedEdge;
  useEffect(() => {
    const v = s.current;
    if (!v) return;
    highlight(
      v,
      picking ?? null,
      null,
      selectedFaces ?? null,
      null,
      selectedEdge ?? null,
      spots.current,
    );
    host.current!.dataset.picking = picking ? 'on' : 'off';
  }, [picking, mesh, selectedFaces, selectedEdge]);
  useEffect(() => {
    const v = s.current;
    if (!v) return;
    clear(v.blamedEdges);
    const want = new Set(blamed ?? []);
    for (const e of v.edges) {
      if (!want.has(e.userData.name as string)) continue;
      const g = new LineSegmentsGeometry().setPositions(
        e.geometry.getAttribute('position').array as Float32Array,
      );
      v.blamedEdges.add(new LineSegments2(g, v.materials.blamed));
    }
    host.current!.dataset.blamed = String(v.blamedEdges.children.length);
  }, [blamed, mesh]);
  useEffect(() => {
    const v = s.current;
    const el = host.current;
    if (!v || !el) return;
    const ray = new THREE.Raycaster();
    const onBody = (e: PointerEvent) => {
      if (!v.body) return false;
      const r = el.getBoundingClientRect();
      ray.setFromCamera(
        new THREE.Vector2(
          ((e.clientX - r.left) / r.width) * 2 - 1,
          -((e.clientY - r.top) / r.height) * 2 + 1,
        ),
        v.camera,
      );
      return ray.intersectObject(v.body, false).length > 0;
    };
    /**
     * What is at and near the cursor, in screen space: the face under it, and
     * the visible edges and corners within reach with their pixel distance.
     */
    const around = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const cursor = [e.clientX - r.left, e.clientY - r.top] as const;
      ray.setFromCamera(
        new THREE.Vector2((cursor[0] / r.width) * 2 - 1, -(cursor[1] / r.height) * 2 + 1),
        v.camera,
      );
      const bodyHit = v.body ? ray.intersectObject(v.body, false)[0] : undefined;
      const face: Candidate | null =
        bodyHit?.faceIndex != null && v.faceOfTriangle[bodyHit.faceIndex]
          ? {
              kind: 'face',
              name: v.faceOfTriangle[bodyHit.faceIndex],
              at: bodyHit.point.toArray() as [number, number, number],
              px: 0,
            }
          : null;
      const screen = (p: THREE.Vector3) => {
        const q = p.clone().project(v.camera);
        return [((q.x + 1) / 2) * r.width, ((1 - q.y) / 2) * r.height, q.z] as const;
      };
      // Hidden behind the body: something else is hit first on the way to it.
      const eye = v.camera.position;
      const look = new THREE.Raycaster();
      const visible = (p: THREE.Vector3) => {
        if (!v.body) return true;
        const d = p.distanceTo(eye);
        look.set(eye, p.clone().sub(eye).normalize());
        look.far = d;
        const h = look.intersectObject(v.body, false)[0];
        return !h || h.distance > d - Math.max(1e-3, d * 2e-3);
      };
      const points: Candidate[] = [];
      for (const c of v.corners) {
        const p = new THREE.Vector3(...c);
        const [x, y, z] = screen(p);
        if (z > 1) continue;
        const px = Math.hypot(x - cursor[0], y - cursor[1]);
        if (px < 24) points.push({ kind: 'point', at: c, px });
      }
      const edges: Candidate[] = [];
      for (const line of v.edges) {
        const pos = line.geometry.getAttribute('position');
        let best: Candidate | null = null;
        for (let i = 0; i + 1 < pos.count; i += 2) {
          const a = new THREE.Vector3().fromBufferAttribute(pos, i);
          const b = new THREE.Vector3().fromBufferAttribute(pos, i + 1);
          const sa = screen(a);
          const sb = screen(b);
          if (sa[2] > 1 || sb[2] > 1) continue;
          const { d, t } = toSegment2D(cursor, [sa[0], sa[1]], [sb[0], sb[1]]);
          if (d < 16 && (!best || d < best.px))
            best = {
              kind: 'edge',
              name: line.userData.name as string,
              at: a.lerp(b, t).toArray() as [number, number, number],
              px: d,
            };
        }
        if (best) edges.push(best);
      }
      const shown = (c: Candidate) => visible(new THREE.Vector3(...c.at));
      return { face, edges: edges.filter(shown), points: points.filter(shown) };
    };
    const strip = (c: Candidate | null): MeasurePick | null =>
      c && { kind: c.kind, ...(c.name ? { name: c.name } : {}), at: c.at };
    /** What the measure tool would pick at the cursor. */
    const measureHit = (e: PointerEvent): MeasurePick | null => {
      const a = around(e);
      return strip(choosePick(a.face, a.edges, a.points));
    };
    /**
     * Picking mode: the face under the cursor, or the nearest visible edge
     * within EDGE_PICK_PX, so a short edge is as easy to hit as a long one.
     */
    const hit = (e: PointerEvent): string | null => {
      if (pickRef.current?.kind === 'points') {
        // The nearest point on screen, within about 10 px.
        const r = el.getBoundingClientRect();
        let best: string | null = null;
        let bestD = 10;
        for (const p of spots.current) {
          const q = p.at.clone().project(v.camera);
          const d = Math.hypot(
            ((q.x + 1) / 2) * r.width - (e.clientX - r.left),
            ((1 - q.y) / 2) * r.height - (e.clientY - r.top),
          );
          if (d < bestD) [best, bestD] = [p.key, d];
        }
        return best;
      }
      const a = around(e);
      if (pickRef.current?.kind === 'faces' || !pickRef.current) return a.face?.name ?? null;
      return nearestEdge(a.edges)?.name ?? null;
    };
    /** Outside picking: an edge near the cursor wins over the face behind it. */
    const clickHit = (e: PointerEvent) => {
      const a = around(e);
      return choosePick(a.face, edgeClickRef.current ? a.edges : [], []);
    };
    let hovered: string | null = null;
    let hoverEdge: string | null = null;
    let down: { x: number; y: number } | null = null;
    const paint = () => {
      const p = pickRef.current;
      highlight(
        v,
        p ?? null,
        p ? hovered : null,
        selectedRef.current ?? null,
        null,
        null,
        spots.current,
      );
      el.style.cursor = p && hovered ? 'pointer' : '';
      el.dataset.hoverEdge = p?.kind === 'edges' ? (hovered ?? '') : '';
      el.dataset.hoverFace = p?.kind === 'faces' ? (hovered ?? '') : '';
      el.dataset.hoverPoint = p?.kind === 'points' ? (hovered ?? '') : '';
    };
    const onMove = (e: PointerEvent) => {
      if (measureRef.current && !pickRef.current) {
        const h = measureHit(e);
        const same =
          h && measureHover.current
            ? samePick(h, measureHover.current)
            : h === measureHover.current;
        if (!same) {
          measureHover.current = h;
          el.style.cursor = h ? 'crosshair' : '';
          el.dataset.hoverMeasure = h ? `${h.kind}:${h.name ?? h.at.join(',')}` : '';
          paintMeasureRef.current();
        }
        return;
      }
      if (!pickRef.current) {
        if (!edgeClickRef.current) return;
        const c = clickHit(e);
        const h = c?.kind === 'edge' ? c.name! : null;
        if (h !== hoverEdge) {
          hoverEdge = h;
          highlight(v, null, null, selectedRef.current ?? null, h, selectedEdgeRef.current);
          el.style.cursor = h ? 'pointer' : '';
          el.dataset.hoverEdge = h ?? '';
        }
        return;
      }
      const h = hit(e);
      if (h !== hovered) {
        hovered = h;
        paint();
      }
    };
    const onDown = (e: PointerEvent) => {
      // Presses on the context bar or the triad are their own, not the scene's.
      const onBar =
        bar.current?.contains(e.target as Node) || triad.current?.contains(e.target as Node);
      down = e.button === 0 && !onBar ? { x: e.clientX, y: e.clientY } : null;
    };
    const onUp = (e: PointerEvent) => {
      const p = pickRef.current;
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      down = null;
      if (!p && measureRef.current) {
        const h = measureHit(e);
        if (h) measureRef.current.onPick(h);
        else emptyRef.current?.();
        return;
      }
      if (!p) {
        const c = faceClickRef.current || edgeClickRef.current ? clickHit(e) : null;
        if (c?.kind === 'edge') edgeClickRef.current?.(c.name!);
        else if (c?.kind === 'face' && faceClickRef.current) faceClickRef.current(c.name!);
        else if (!onBody(e)) emptyRef.current?.();
        return;
      }
      const h = hit(e);
      if (h) p.onToggle(h);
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
    if (!keys) return;
    const onKey = (e: KeyboardEvent) => {
      const v = s.current;
      const t = e.target as HTMLElement | null;
      if (!v || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (t?.closest('input, select, textarea, [contenteditable="true"]')) return;
      // Arrows belong to whatever has focus (tree rows, sliders), unless that is the view itself.
      const free = !t || t === document.body || t === host.current;
      const target = () => (v.model.children.length ? v.model : v.sketches);
      const step = e.shiftKey ? 45 : 15;
      let done = true;
      switch (e.key) {
        case 'f':
        case 'F':
          fit(v, target(), { keepView: true, animate: true });
          break;
        case '0':
          fit(v, target(), { dir: ISO, animate: true });
          break;
        case '1':
          fit(v, target(), { dir: new THREE.Vector3(0, -1, 0), animate: true });
          break;
        case '2':
          fit(v, target(), { dir: new THREE.Vector3(0, -1e-3, 1), animate: true });
          break;
        case '3':
          fit(v, target(), { dir: new THREE.Vector3(1, 0, 0), animate: true });
          break;
        case '+':
        case '=':
          zoom(v, 0.8);
          break;
        case '-':
        case '_':
          zoom(v, 1.25);
          break;
        case 'ArrowLeft':
        case 'ArrowRight':
        case 'ArrowUp':
        case 'ArrowDown':
          if (!free) return;
          orbit(
            v,
            e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0,
            e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0,
          );
          break;
        default:
          done = false;
      }
      if (done) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keys]);

  useEffect(() => {
    const v = s.current;
    if (!v || fitKey === 0) return;
    fit(v, v.model.children.length ? v.model : v.sketches, { keepView: true, animate: true });
  }, [fitKey]);

  // The context bar follows the selected feature's faces, or the drawn sketch.
  useEffect(() => {
    const v = s.current;
    if (!v) return;
    v.anchorBox = null;
    if (!anchor) return;
    if ('sketches' in anchor) {
      const box = new THREE.Box3().setFromObject(v.sketches);
      v.anchorBox = box.isEmpty() ? null : box;
      return;
    }
    if (!v.body) return;
    const geo = v.body.geometry;
    const index = geo.getIndex()!;
    const pos = geo.getAttribute('position');
    const box = new THREE.Box3();
    const p = new THREE.Vector3();
    v.faceOfTriangle.forEach((n, t) => {
      if (!anchor.faces(n)) return;
      for (let k = 0; k < 3; k++)
        box.expandByPoint(p.fromBufferAttribute(pos, index.getX(t * 3 + k)));
    });
    v.anchorBox = box.isEmpty() ? new THREE.Box3().setFromObject(v.body) : box;
  }, [anchor, mesh, profiles]);

  // Every commit may have changed the scene or the overlays: draw once more.
  // Declared last so it runs after the effects above.
  useEffect(() => {
    s.current?.invalidate();
  });

  return (
    <div
      ref={host}
      data-ui-id="viewport"
      tabIndex={0}
      role="application"
      aria-label="3D view"
      aria-keyshortcuts="F 0 1 2 3 ArrowLeft ArrowRight ArrowUp ArrowDown + -"
      className={stale ? 'viewport stale' : 'viewport'}
      style={{ position: 'absolute', inset: 0 }}
    >
      <div
        ref={labels}
        aria-live="polite"
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}
      >
        {lines.map((l) => (
          <div
            key={l.key}
            className={l.pinned ? 'measure-label pinned' : 'measure-label'}
            data-ui-id={`viewport.measure.${l.key}`}
          >
            {l.label}
          </div>
        ))}
      </div>
      {contextBar && (
        <div
          ref={bar}
          style={{ position: 'absolute', left: 0, top: 0, visibility: 'hidden', zIndex: 2 }}
        >
          {contextBar}
        </div>
      )}
      <svg
        ref={triad}
        className="triad"
        data-ui-id="viewport.triad"
        viewBox="-34 -34 68 68"
        width={80}
        height={80}
        aria-hidden
      >
        {AXES.map((a) => (
          <g
            key={a.name}
            data-axis={a.name}
            onClick={() => {
              const v = s.current;
              if (v)
                fit(v, v.model.children.length ? v.model : v.sketches, {
                  // Straight down the z axis needs a nudge so "up" stays defined.
                  dir: a.name === 'Z' ? new THREE.Vector3(0, -1e-3, 1) : a.dir,
                  animate: true,
                });
            }}
          >
            <title>{`View from ${a.name}`}</title>
            <line x1={0} y1={0} x2={0} y2={0} stroke={a.color} />
            <circle r={8} fill={a.color} />
            <text textAnchor="middle" dominantBaseline="central">
              {a.name}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

const AXES = [
  { name: 'X', dir: new THREE.Vector3(1, 0, 0), color: 'var(--ax)' },
  { name: 'Y', dir: new THREE.Vector3(0, 1, 0), color: 'var(--ay)' },
  { name: 'Z', dir: new THREE.Vector3(0, 0, 1), color: 'var(--az)' },
] as const;

const inv = new THREE.Quaternion();
const tmp = new THREE.Vector3();
/** Points the triad's axes the way the camera sees them. */
function drawTriad(camera: THREE.Camera, svg: SVGSVGElement | null) {
  if (!svg) return;
  inv.copy(camera.quaternion).invert();
  const groups = [...svg.querySelectorAll<SVGGElement>('g[data-axis]')];
  AXES.forEach((a, i) => {
    const g = groups[i];
    if (!g) return;
    tmp.copy(a.dir).applyQuaternion(inv);
    const x = (tmp.x * 22).toFixed(1);
    const y = (-tmp.y * 22).toFixed(1);
    const line = g.querySelector('line')!;
    line.setAttribute('x2', x);
    line.setAttribute('y2', y);
    g.querySelector('circle')!.setAttribute('transform', `translate(${x} ${y})`);
    g.querySelector('text')!.setAttribute('transform', `translate(${x} ${y})`);
    // Axes pointing away fade back.
    g.style.opacity = tmp.z < -0.2 ? '0.45' : '1';
  });
}

/**
 * Puts the context bar just above the anchor's top on screen, kept inside the
 * view. Hidden when there is no anchor or it is behind the camera.
 */
function placeBar(
  v: Scene,
  bar: HTMLDivElement | null,
  host: HTMLElement,
  cover: HTMLElement | null,
) {
  if (!bar) return;
  const box = v.anchorBox;
  if (!box) {
    bar.style.visibility = 'hidden';
    return;
  }
  // Project the box's corners and sit centred over the highest one on screen.
  let top = Infinity;
  let left = Infinity;
  let right = -Infinity;
  const p = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    p.set(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    );
    p.project(v.camera);
    if (p.z > 1) continue;
    const x = ((p.x + 1) / 2) * host.clientWidth;
    const y = ((1 - p.y) / 2) * host.clientHeight;
    top = Math.min(top, y);
    left = Math.min(left, x);
    right = Math.max(right, x);
  }
  if (!Number.isFinite(top)) {
    bar.style.visibility = 'hidden';
    return;
  }
  const w = bar.offsetWidth;
  const h = bar.offsetHeight;
  // A drawer over the right of the view narrows the room. In normal flow the
  // wrapper is display: contents and has no box, so it is ignored.
  const c = cover?.getBoundingClientRect();
  const room = c?.width
    ? Math.min(host.clientWidth, c.left - host.getBoundingClientRect().left)
    : host.clientWidth;
  const x = Math.min(Math.max((left + right) / 2 - w / 2, 8), room - w - 8);
  // Below the floating toolbar, above the anchor.
  const y = Math.min(Math.max(top - h - 12, 72), host.clientHeight - h - 8);
  bar.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  bar.style.visibility = 'visible';
}

/** A see-through colour laid over picked or hovered faces. */
function overlay(opacity: number) {
  return new THREE.MeshBasicMaterial({
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

/** Marks the picked edges or faces and the hovered one. */
function highlight(
  v: Scene,
  picking: { kind: 'edges' | 'faces' | 'points'; picked: ReadonlySet<string> } | null,
  hovered: string | null,
  selected: ((name: string) => boolean) | null = null,
  hoverEdge: string | null = null,
  selectedEdge: string | null = null,
  spots: readonly { key: string; at: THREE.Vector3 }[] = [],
) {
  clear(v.highlights);
  if (!picking) {
    for (const e of v.edges) {
      const name = e.userData.name as string;
      if (name !== hoverEdge && name !== selectedEdge) continue;
      const g = new LineSegmentsGeometry().setPositions(
        e.geometry.getAttribute('position').array as Float32Array,
      );
      v.highlights.add(
        new LineSegments2(g, name === selectedEdge ? v.materials.picked : v.materials.hover),
      );
    }
  }
  if (!picking && !selected) return;
  const picked = picking?.picked ?? new Set<string>();
  if (picking?.kind === 'points') {
    // Every point as a dot over the body; picked ones larger, in the pick colour.
    for (const [want, size, color] of [
      [(k: string) => !picked.has(k) && k !== hovered, 7, v.materials.edge.color],
      [(k: string) => k === hovered && !picked.has(k), 11, v.materials.hover.color],
      [(k: string) => picked.has(k), 12, v.materials.picked.color],
    ] as const) {
      const pts = spots.filter((p) => want(p.key)).flatMap((p) => [p.at.x, p.at.y, p.at.z]);
      if (!pts.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const mat = new THREE.PointsMaterial({
        size,
        sizeAttenuation: false,
        color,
        depthTest: false,
      });
      const dots = new THREE.Points(g, mat);
      dots.renderOrder = 10;
      v.highlights.add(dots);
    }
    return;
  }
  if (!picking || picking.kind === 'faces') {
    if (!v.body) return;
    const geo = v.body.geometry;
    const index = geo.getIndex()!;
    for (const [mat, want] of [
      [v.materials.facePicked, (n: string) => picked.has(n)],
      [v.materials.faceHover, (n: string) => n === hovered && !picked.has(n)],
      [v.materials.faceSelected, (n: string) => !picking && !!selected?.(n)],
    ] as const) {
      // Own copy of the positions: disposing a shared attribute would drop the body's buffer.
      const pos = geo.getAttribute('position');
      const out: number[] = [];
      v.faceOfTriangle.forEach((n, t) => {
        if (!want(n)) return;
        for (let k = 0; k < 3; k++) {
          const i = index.getX(t * 3 + k);
          out.push(pos.getX(i), pos.getY(i), pos.getZ(i));
        }
      });
      if (!out.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
      v.highlights.add(new THREE.Mesh(g, mat));
    }
    return;
  }
  for (const e of v.edges) {
    const name = e.userData.name as string;
    const isPicked = picked.has(name);
    if (!isPicked && name !== hovered) continue;
    const g = new LineSegmentsGeometry().setPositions(
      e.geometry.getAttribute('position').array as Float32Array,
    );
    v.highlights.add(new LineSegments2(g, isPicked ? v.materials.picked : v.materials.hover));
  }
}

/** Measure picks, the hovered pick and dimension lines. */
function paintMeasure(
  v: Scene,
  picks: readonly MeasurePick[],
  hovered: MeasurePick | null,
  lines: readonly MeasureLine[],
) {
  clear(v.measureMarks);
  const faces = (want: (n: string) => boolean, mat: THREE.Material) => {
    if (!v.body) return;
    const geo = v.body.geometry;
    const index = geo.getIndex()!;
    const pos = geo.getAttribute('position');
    const out: number[] = [];
    v.faceOfTriangle.forEach((n, t) => {
      if (!want(n)) return;
      for (let k = 0; k < 3; k++) {
        const i = index.getX(t * 3 + k);
        out.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      }
    });
    if (!out.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    v.measureMarks.add(new THREE.Mesh(g, mat));
  };
  const edge = (name: string, mat: LineMaterial) => {
    for (const e of v.edges) {
      if (e.userData.name !== name) continue;
      const g = new LineSegmentsGeometry().setPositions(
        e.geometry.getAttribute('position').array as Float32Array,
      );
      v.measureMarks.add(new LineSegments2(g, mat));
    }
  };
  const point = (p: readonly number[], mat: THREE.PointsMaterial) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...p], 3));
    v.measureMarks.add(new THREE.Points(g, mat));
  };
  const mark = (p: MeasurePick, isPicked: boolean) => {
    if (p.kind === 'face')
      faces((n) => n === p.name, isPicked ? v.materials.facePicked : v.materials.faceHover);
    else if (p.kind === 'edge') edge(p.name!, isPicked ? v.materials.picked : v.materials.hover);
    else point(p.at, isPicked ? v.materials.cornerPicked : v.materials.corner);
  };
  for (const p of picks) mark(p, true);
  if (hovered && !picks.some((p) => samePick(p, hovered))) mark(hovered, false);
  for (const l of lines) {
    const g = new LineSegmentsGeometry().setPositions([...l.from, ...l.to]);
    v.measureMarks.add(
      new LineSegments2(g, l.pinned ? v.materials.dimensionPinned : v.materials.dimension),
    );
    point(l.from, l.pinned ? v.materials.cornerPicked : v.materials.corner);
    point(l.to, l.pinned ? v.materials.cornerPicked : v.materials.corner);
  }
}

/** Keeps each dimension label at the middle of its line. */
function placeLabels(
  v: Scene,
  host: HTMLDivElement | null,
  lines: readonly MeasureLine[],
  el: HTMLElement,
) {
  if (!host) return;
  const p = new THREE.Vector3();
  lines.forEach((l, i) => {
    const label = host.children[i] as HTMLElement | undefined;
    if (!label) return;
    p.set((l.from[0] + l.to[0]) / 2, (l.from[1] + l.to[1]) / 2, (l.from[2] + l.to[2]) / 2);
    p.project(v.camera);
    if (p.z > 1) {
      label.style.visibility = 'hidden';
      return;
    }
    const x = ((p.x + 1) / 2) * el.clientWidth;
    const y = ((1 - p.y) / 2) * el.clientHeight;
    label.style.visibility = 'visible';
    label.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -50%)`;
  });
}

/** The nearest edge within EDGE_PICK_PX of the cursor. */
function nearestEdge(edges: readonly Candidate[]): Candidate | undefined {
  return edges.filter((c) => c.px <= EDGE_PICK_PX).sort((a, b) => a.px - b.px)[0];
}

function clear(g: THREE.Group) {
  for (const child of [...g.children]) {
    g.remove(child);
    (child as THREE.Mesh).geometry?.dispose();
    if (child instanceof THREE.Points) (child.material as THREE.Material).dispose();
  }
}

/** Frames an object from an isometric-ish direction. */
/**
 * Grid lines that fade with distance from the camera, so the far lines don't
 * crowd into a dense, shimmering band near the horizon.
 */
function gridMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      color: { value: new THREE.Color('#888') },
      opacity: { value: 0.8 },
      fadeFrom: { value: 60 },
      fadeTo: { value: 190 },
    },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      uniform vec3 color;
      uniform float opacity;
      uniform float fadeFrom;
      uniform float fadeTo;
      varying vec3 vWorld;
      void main() {
        float d = distance(vWorld, cameraPosition);
        float a = opacity * (1.0 - smoothstep(fadeFrom, fadeTo, d));
        if (a <= 0.0) discard;
        gl_FragColor = vec4(color, a);
      }`,
  });
}

interface CameraMove {
  t0: number;
  fromPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toPos: THREE.Vector3;
  toTarget: THREE.Vector3;
}

const MOVE_MS = 350;
const ISO = new THREE.Vector3(1, -1.3, 0.9).normalize();

/**
 * Frames an object. The first fit uses the default iso view; later fits keep
 * the direction the person is looking from and ease the camera there.
 */
function fit(
  v: Scene,
  obj: THREE.Object3D,
  opts: { keepView?: boolean; animate?: boolean; dir?: THREE.Vector3 } = {},
) {
  const box = new THREE.Box3().setFromObject(obj);
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 5);
  const dist = (radius / Math.sin(THREE.MathUtils.degToRad(v.camera.fov / 2))) * 1.5;
  const dir = opts.dir
    ? opts.dir.clone().normalize()
    : opts.keepView
      ? v.camera.position.clone().sub(v.controls.target).normalize()
      : ISO.clone();
  if (!Number.isFinite(dir.x) || dir.lengthSq() === 0) dir.copy(ISO);
  const toPos = center.clone().addScaledVector(dir, dist);
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (opts.animate && !reduce) {
    v.move = {
      t0: performance.now(),
      fromPos: v.camera.position.clone(),
      fromTarget: v.controls.target.clone(),
      toPos,
      toTarget: center,
    };
    return;
  }
  v.move = null;
  v.camera.position.copy(toPos);
  v.controls.target.copy(center);
  v.controls.update();
}

/** Eases the camera to a new position around the same target. */
function moveTo(v: Scene, toPos: THREE.Vector3) {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduce) {
    v.move = null;
    v.camera.position.copy(toPos);
    v.controls.update();
    return;
  }
  // Callers aim from where a running move is headed, so repeated presses add up.
  const target = v.move ? v.move.toTarget : v.controls.target;
  v.move = {
    t0: performance.now(),
    fromPos: v.camera.position.clone(),
    fromTarget: v.controls.target.clone(),
    toPos: toPos.clone(),
    toTarget: target.clone(),
  };
}

/** Orbits by degrees: yaw around the up axis, pitch over the top. */
function orbit(v: Scene, yaw: number, pitch: number) {
  const target = v.move ? v.move.toTarget : v.controls.target;
  const from = v.move ? v.move.toPos : v.camera.position;
  const offset = from.clone().sub(target);
  // Spherical is y-up; the scene is z-up, so work in (x, z, y) and map back.
  const s2 = new THREE.Spherical().setFromCartesianCoords(offset.x, offset.z, -offset.y);
  s2.theta += THREE.MathUtils.degToRad(yaw);
  s2.phi = THREE.MathUtils.clamp(s2.phi - THREE.MathUtils.degToRad(pitch), 0.01, Math.PI - 0.01);
  const c = new THREE.Vector3().setFromSpherical(s2);
  moveTo(v, target.clone().add(new THREE.Vector3(c.x, -c.z, c.y)));
}

/** Moves the camera toward (factor below 1) or away from the target. */
function zoom(v: Scene, factor: number) {
  const target = v.move ? v.move.toTarget : v.controls.target;
  const from = v.move ? v.move.toPos : v.camera.position;
  moveTo(v, target.clone().add(from.clone().sub(target).multiplyScalar(factor)));
}

function step(v: Scene, now: number) {
  const m = v.move!;
  const t = Math.min(1, (now - m.t0) / MOVE_MS);
  const e = 1 - (1 - t) ** 3;
  v.camera.position.lerpVectors(m.fromPos, m.toPos, e);
  v.controls.target.lerpVectors(m.fromTarget, m.toTarget, e);
  if (t === 1) v.move = null;
}
