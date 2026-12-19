import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  IDENTITY,
  applyPlacement,
  axisAngle,
  explodeOffsets,
  faceFrame,
  faceStarting,
  findHardware,
  fixAssembly,
  type MateProblem,
  hardwarePart,
  seatPrefixOf,
  hasLength,
  insertHardware,
  rotationBetween,
  HARDWARE_LABEL,
  METRIC_LENGTHS,
  METRIC_SIZES,
  type HardwareKind,
  type HardwareSpec,
  newId,
  quatMul,
  rotate,
  solveMates,
  type Assembly,
  type Command,
  type Component,
  type Id,
  type Instance,
  type Mate,
  type MateStatus,
  type MateType,
  type Placement,
  type Rebuilder,
  type SparrowDocument,
  type V3,
} from '@sparrowcad/core';
import type { MeshData } from '@sparrowcad/protocol';
import type { Prefs } from '../prefs';
import { pickDocument } from '../files';
import { Icon, type IconName } from './Icon';
import { Check, NumberField, Select } from './Properties';
import { Viewport } from './Viewport';
import { BomPanel } from './PartProperties';
import { skinKey } from '../themes';

/** Joins an instance id and a face name into one name for the combined mesh. */
const SEP = '|';
const split = (name: string) => {
  const at = name.indexOf(SEP);
  return { instance: name.slice(0, at), face: name.slice(at + 1) };
};

const TYPE_LABEL: Record<MateType, string> = {
  planar: 'Planar',
  concentric: 'Concentric',
  fasten: 'Fasten',
  parallel: 'Parallel',
  perpendicular: 'Perpendicular',
  angle: 'Angle',
};

const STATUS_TEXT: Record<Exclude<MateStatus, 'ok'>, string> = {
  conflict: "Can't hold with the other mates",
  'missing-face': 'A face it used is gone',
  'wrong-face': 'Needs round faces for concentric, flat faces for the rest',
};

type Selection =
  | { kind: 'instance'; id: Id }
  | { kind: 'mate'; id: Id }
  | { kind: 'hardware' }
  | { kind: 'bom' }
  | { kind: 'fix' }
  | null;

/** Placing hardware: the round face it goes on, once picked, then the face it sits on. */
interface Placing {
  spec: HardwareSpec;
  on?: string;
}

/**
 * The assembly workspace: parts and mates on the left, the assembled view in
 * the middle, the selected part or mate on the right. Each part is rebuilt
 * from its own feature history; mates are solved from the faces' geometry.
 */
export function AssemblyMode({
  doc,
  run,
  rebuilder,
  ready,
  prefs,
  fitKey,
  onFit,
  insertKey,
  hardwareKey,
  bomKey,
  fixKey,
  overlays,
  onError,
  onEditPart,
}: {
  doc: SparrowDocument & { assembly: Assembly };
  run: (commands: Command | Command[], label?: string) => boolean;
  rebuilder: Rebuilder;
  ready: boolean;
  prefs: Prefs;
  fitKey: number;
  onFit: () => void;
  /** Bumped by the palette to insert a part. */
  insertKey: number;
  /** Bumped by the palette to open the hardware library. */
  hardwareKey: number;
  /** Bumped by the palette to open the parts list. */
  bomKey: number;
  /** Bumped by the palette to open Fix my assembly. */
  fixKey: number;
  /** Error and notice banners, shown over the view. */
  overlays: ReactNode;
  onError: (message: string) => void;
  /** Opens a part's own features to edit, inside this assembly. */
  onEditPart: (component: Id) => void;
}) {
  const asm = doc.assembly;
  const [selection, setSelection] = useState<Selection>(null);
  const [mating, setMating] = useState<string[] | null>(null);
  const [placing, setPlacing] = useState<Placing | null>(null);
  const [spec, setSpec] = useState<HardwareSpec>({ kind: 'hex-bolt', size: 'M6', length: 20 });
  const [explodePreview, setExplodePreview] = useState<number | null>(null);
  const meshes = useComponentMeshes(doc, rebuilder, ready, onError);

  const instance =
    selection?.kind === 'instance' ? asm.instances.find((i) => i.id === selection.id) : undefined;
  const mate =
    selection?.kind === 'mate' ? asm.mates.find((m) => m.id === selection.id) : undefined;

  const meshOf = (instanceId: Id): MeshData | undefined => {
    const inst = asm.instances.find((i) => i.id === instanceId);
    const comp = inst && asm.components.find((c) => c.id === inst.component);
    return comp ? meshes.get(comp.part) : undefined;
  };

  const world = useMemo(
    () => assemble(asm, (c) => meshes.get(c.part), explodePreview),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [asm, meshes, explodePreview],
  );

  const insert = async () => {
    try {
      const file = await pickDocument();
      if (!file) return;
      if (file.doc.assembly)
        return onError('An assembly cannot go inside another yet. Pick a part.');
      const component: Component = { id: newId(), name: file.doc.name, part: file.doc.part };
      const inst: Instance = {
        id: newId(),
        name: nextInstanceName(asm, file.doc.name),
        component: component.id,
        placement: { ...IDENTITY, position: [world.box ? world.box.max[0] + 40 : 0, 0, 0] },
        ...(asm.instances.length ? {} : { fixed: true }),
      };
      if (run({ type: 'assembly.insert', component, instance: inst }))
        setSelection({ kind: 'instance', id: inst.id });
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };
  const lastInsert = useRef(insertKey);
  useEffect(() => {
    if (insertKey === lastInsert.current) return;
    lastInsert.current = insertKey;
    void insert();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [insertKey]);

  const lastHardware = useRef(hardwareKey);
  useEffect(() => {
    if (hardwareKey === lastHardware.current) return;
    lastHardware.current = hardwareKey;
    setSelection({ kind: 'hardware' });
  }, [hardwareKey]);
  const lastBom = useRef(bomKey);
  useEffect(() => {
    if (bomKey === lastBom.current) return;
    lastBom.current = bomKey;
    setSelection({ kind: 'bom' });
  }, [bomKey]);
  const lastFix = useRef(fixKey);
  useEffect(() => {
    if (fixKey === lastFix.current) return;
    lastFix.current = fixKey;
    setSelection({ kind: 'fix' });
  }, [fixKey]);

  /**
   * Adds the hardware as one undo step. With a round face it is mated on
   * that face's axis; with a flat face too, it is seated against it.
   */
  const placeHardware = async (on?: string, seat?: string) => {
    setPlacing(null);
    try {
      const built = hardwarePart(spec);
      // A size already in the assembly reuses its part, so read its seat from that part.
      const used = findHardware(asm, spec)?.part ?? built.part;
      let seatFace: string | undefined;
      const prefix = seatPrefixOf(used);
      if (seat && prefix) {
        const r = await rebuilder.rebuild({ ...doc, assembly: undefined, part: used });
        seatFace = r.body ? faceStarting(r.body.mesh.faceNames, prefix) : undefined;
      }
      // Start it on the hole's axis so the mates only have a short way to go.
      let placement: Placement = {
        ...IDENTITY,
        position: [world.box ? world.box.max[0] + 20 : 0, 0, 0],
      };
      if (on) {
        const ref = split(on);
        const f = faceFrame(meshOf(ref.instance)!, ref.face);
        const p = world.placements.get(ref.instance);
        if (f?.kind === 'cylinder' && p)
          placement = {
            position: applyPlacement(p, f.origin),
            rotation: rotationBetween([0, 0, 1], rotate(p.rotation, f.axis)),
          };
      }
      const { commands, instance: inst } = insertHardware(asm, spec, {
        built,
        placement,
        ...(on ? { on: split(on) } : {}),
        ...(seat && seatFace ? { seat: split(seat), seatFace } : {}),
      });
      if (run(commands, `Insert ${inst.name}`)) setSelection({ kind: 'instance', id: inst.id });
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  const pickPlace = (name: string) => {
    if (!placing) return;
    const ref = split(name);
    const f = faceFrame(meshOf(ref.instance)!, ref.face);
    if (!placing.on) {
      if (f?.kind !== 'cylinder') return onError('Pick a round face: a hole or a shaft.');
      return setPlacing({ ...placing, on: name });
    }
    if (ref.instance !== split(placing.on).instance)
      return onError('Pick a flat face on the same part as the hole.');
    if (f?.kind !== 'plane') return onError('Pick a flat face, or Skip.');
    void placeHardware(placing.on, name);
  };

  const copy = (inst: Instance) => {
    const box = world.boxes.get(inst.id);
    const width = box ? box.max[0] - box.min[0] : 40;
    const next: Instance = {
      id: newId(),
      name: nextInstanceName(asm, componentName(asm, inst)),
      component: inst.component,
      placement: {
        ...inst.placement,
        position: [
          inst.placement.position[0] + width + 10,
          ...inst.placement.position.slice(1),
        ] as V3,
      },
    };
    if (run({ type: 'assembly.insert', instance: next }))
      setSelection({ kind: 'instance', id: next.id });
  };

  const pick = (name: string) => {
    if (!mating) return;
    if (mating.includes(name)) return setMating(mating.filter((n) => n !== name));
    const first = mating[0];
    if (!first) return setMating([name]);
    const a = split(first);
    const b = split(name);
    if (a.instance === b.instance) return onError('Pick the second face on another part.');
    const fa = faceFrame(meshOf(a.instance)!, a.face);
    const fb = faceFrame(meshOf(b.instance)!, b.face);
    const type: MateType | null =
      fa?.kind === 'plane' && fb?.kind === 'plane'
        ? 'planar'
        : fa?.kind === 'cylinder' && fb?.kind === 'cylinder'
          ? 'concentric'
          : null;
    setMating(null);
    if (!type) return onError('Pick two flat faces or two round faces.');
    const m: Mate = { id: newId(), name: nextMateName(asm), type, a, b };
    if (run({ type: 'mate.add', mate: m })) setSelection({ kind: 'mate', id: m.id });
  };

  // Escape stops picking.
  useEffect(() => {
    if (!mating && !placing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMating(null);
      setPlacing(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mating, placing]);

  const selectedFaces = useMemo(() => {
    if (instance) return (n: string) => n.startsWith(instance.id + SEP);
    if (mate) {
      const names = new Set([mate.a, mate.b].map((r) => r.instance + SEP + r.face));
      return (n: string) => names.has(n);
    }
    return null;
  }, [instance, mate]);

  const broken = [...world.status.values()].filter((st) => st !== 'ok').length;
  const problems = useMemo(
    () =>
      (selection?.kind === 'fix' || selection?.kind === 'mate') && broken
        ? fixAssembly(doc, meshOf)
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, meshes, selection?.kind, broken],
  );
  const repair = (p: MateProblem, i: number) => {
    const r = p.repairs[i]!;
    if (
      run(r.commands, `${r.label} (${p.name})`) &&
      r.commands.some((c) => c.type === 'mate.remove')
    )
      setSelection({ kind: 'fix' });
  };

  const explode = explodePreview ?? asm.explode ?? 0;
  const keyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const building = asm.components.some((c) => !meshes.has(c.part));

  return (
    <div style={{ flex: 1, display: 'flex', minHeight: 0, position: 'relative' }}>
      <AssemblyTree
        asm={asm}
        status={world.status}
        selection={selection}
        onSelect={setSelection}
        onRemove={(id) => {
          if (run({ type: 'instance.remove', id })) setSelection(null);
        }}
        onFix={(id, fixed) => run({ type: 'instance.update', id, params: { fixed } })}
        onRemoveMate={(id) => {
          if (run({ type: 'mate.remove', id })) setSelection(null);
        }}
      />
      <main
        style={{
          flex: 1,
          position: 'relative',
          minWidth: 0,
          background: 'radial-gradient(circle at 50% 40%, var(--vp1) 0, var(--vp2) 100%)',
        }}
      >
        <Viewport
          mesh={world.mesh}
          profiles={[]}
          theme={prefs.theme}
          skin={skinKey(prefs)}
          mouse={prefs.mouse}
          fitKey={fitKey}
          stale={building}
          picking={
            placing
              ? {
                  kind: 'faces',
                  picked: new Set(placing.on ? [placing.on] : []),
                  onToggle: pickPlace,
                }
              : mating && {
                  kind: 'faces',
                  picked: new Set(mating),
                  onToggle: pick,
                }
          }
          selectedFaces={selectedFaces}
          onFaceClick={(name) => setSelection({ kind: 'instance', id: split(name).instance })}
          onEmptyClick={() => setSelection(null)}
          keys={!mating && !placing}
        />
        <div
          role="toolbar"
          aria-label="Assembly tools"
          className="vp-toolbar"
          data-ui-id="toolbar"
          style={{
            // Docked along the top of the viewport, like the part toolbar.
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            zIndex: 1,
            overflowX: 'auto',
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            padding: 'var(--space-1) var(--space-2)',
            background: 'var(--surface)',
            borderBottom: '1px solid var(--line)',
          }}
        >
          <Tool id="insert" icon="insert" label="Insert part" onClick={() => void insert()} />
          <Tool
            id="mate"
            icon="mate"
            label="Mate"
            active={!!mating}
            disabled={asm.instances.length < 2 || building}
            title={asm.instances.length < 2 ? 'Insert two parts first' : 'Mate'}
            onClick={() => {
              setPlacing(null);
              setMating(mating ? null : []);
            }}
          />
          <Tool
            id="hardware"
            icon="bolt"
            label="Hardware"
            active={selection?.kind === 'hardware' || !!placing}
            title="Bolts, screws, nuts and washers"
            onClick={() => {
              setMating(null);
              setPlacing(null);
              setSelection(selection?.kind === 'hardware' ? null : { kind: 'hardware' });
            }}
          />
          <Tool
            id="bom"
            icon="list"
            label="Parts list"
            active={selection?.kind === 'bom'}
            disabled={!asm.instances.length}
            title="Part numbers, descriptions and materials"
            onClick={() => setSelection(selection?.kind === 'bom' ? null : { kind: 'bom' })}
          />
          <label
            title="Explode"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '0 10px',
              fontSize: 'var(--text-md)',
              fontWeight: 500,
            }}
          >
            <Icon name="explode" />
            <span>Explode</span>
            <input
              type="range"
              className="slider"
              data-ui-id="toolbar.explode"
              aria-label="Explode"
              min={0}
              max={1}
              step={0.05}
              value={explode}
              disabled={asm.instances.length < 2}
              onChange={(e) => setExplodePreview(Number(e.target.value))}
              onPointerUp={(e) => commitExplode(Number(e.currentTarget.value))}
              onKeyUp={(e) => {
                // Arrow keys settle into one undo step once they stop.
                const v = Number(e.currentTarget.value);
                clearTimeout(keyTimer.current);
                keyTimer.current = setTimeout(() => commitExplode(v), 500);
              }}
              style={{ width: 110, ['--fill' as string]: `${explode * 100}%` }}
            />
          </label>
        </div>
        {broken > 0 && !mating && !placing && selection?.kind !== 'fix' && (
          <button
            className="btn pop"
            data-ui-id="assembly.fix"
            onClick={() => setSelection({ kind: 'fix' })}
            style={{
              position: 'absolute',
              top: 72,
              left: 0,
              right: 0,
              width: 'max-content',
              margin: '0 auto',
              color: 'var(--redtext)',
              border: '1px solid var(--line)',
              background: 'var(--surface)',
              boxShadow: '0 6px 20px rgba(22,33,58,.08)',
            }}
          >
            <Icon name="alert" /> {broken === 1 ? '1 mate is broken' : `${broken} mates are broken`}
            . Fix my assembly
          </button>
        )}
        {placing && (
          <div
            role="status"
            data-ui-id="hardware.hint"
            className="pop"
            style={{
              position: 'absolute',
              top: 72,
              left: 0,
              right: 0,
              width: 'max-content',
              margin: '0 auto',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '8px 8px 8px 14px',
              borderRadius: 12,
              background: 'var(--ink)',
              color: 'var(--surface)',
              fontSize: 'var(--text-md)',
            }}
          >
            {placing.on ? 'Now the flat face it sits on' : 'Pick the hole or shaft it goes on'}
            {placing.on && (
              <button
                className="btn ghost"
                data-ui-id="hardware.skipSeat"
                style={{ color: 'inherit' }}
                onClick={() => void placeHardware(placing.on)}
              >
                Skip
              </button>
            )}
            <button
              className="btn ghost"
              style={{ color: 'inherit' }}
              onClick={() => setPlacing(null)}
            >
              Cancel
            </button>
          </div>
        )}
        {mating && (
          <div
            role="status"
            data-ui-id="mate.hint"
            className="pop"
            style={{
              position: 'absolute',
              top: 72,
              left: 0,
              right: 0,
              width: 'max-content',
              margin: '0 auto',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '8px 8px 8px 14px',
              borderRadius: 'var(--radius)',
              background: 'var(--ink)',
              color: 'var(--surface)',
              fontSize: 'var(--text-md)',
            }}
          >
            {mating.length
              ? 'Now a face on the part to move'
              : 'Pick a face on the part that stays'}
            <button
              className="btn ghost"
              style={{ color: 'inherit' }}
              onClick={() => setMating(null)}
            >
              Cancel
            </button>
          </div>
        )}
        <div
          className="vp-fit"
          style={{ position: 'absolute', right: 16, top: 'calc(var(--toolbar-h) + 12px)' }}
        >
          <button
            className="btn icon"
            data-ui-id="viewport.fit"
            aria-label="Zoom to fit"
            title="Zoom to fit (F)"
            onClick={onFit}
          >
            <Icon name="fit" />
          </button>
        </div>
        {!asm.instances.length && (
          <div
            data-ui-id="assembly.empty"
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              pointerEvents: 'none',
            }}
          >
            <span style={{ color: 'var(--muted)' }}>Insert a part to start.</span>
            <button
              className="btn cta"
              data-ui-id="assembly.insertFirst"
              style={{ pointerEvents: 'auto' }}
              onClick={() => void insert()}
            >
              <Icon name="insert" /> Insert part
            </button>
          </div>
        )}
        {overlays}
      </main>
      <aside
        aria-label="Properties"
        data-ui-id="properties"
        style={{
          width: 296,
          flex: 'none',
          background: 'var(--surface)',
          borderLeft: '1px solid var(--line)',
          overflowY: 'auto',
          padding: 'var(--space-4)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-4)',
        }}
      >
        {instance ? (
          <InstanceProps
            key={instance.id}
            asm={asm}
            inst={instance}
            mated={asm.mates.some(
              (m) => m.a.instance === instance.id || m.b.instance === instance.id,
            )}
            run={run}
            onCopy={() => copy(instance)}
            onEdit={() => onEditPart(instance.component)}
          />
        ) : mate ? (
          <MateProps
            key={mate.id}
            asm={asm}
            mate={mate}
            status={world.status.get(mate.id)}
            problem={problems.find((p) => p.mate === mate.id)}
            onRepair={repair}
            run={run}
            onDelete={() => run({ type: 'mate.remove', id: mate.id }) && setSelection(null)}
          />
        ) : selection?.kind === 'fix' ? (
          <FixPanel
            problems={problems}
            building={building}
            onRepair={repair}
            onSelect={(id) => setSelection({ kind: 'mate', id })}
          />
        ) : selection?.kind === 'bom' ? (
          <BomPanel asm={asm} docName={doc.name} run={run} onError={onError} />
        ) : selection?.kind === 'hardware' ? (
          <HardwarePanel
            spec={spec}
            onChange={setSpec}
            canPlace={asm.instances.length > 0 && !building}
            placing={!!placing}
            onPlace={() => {
              setMating(null);
              setPlacing({ spec });
            }}
            onLoose={() => void placeHardware()}
          />
        ) : (
          <p style={{ color: 'var(--muted)', margin: 0, fontSize: 'var(--text-md)' }}>
            Select a part or a mate to edit it.
          </p>
        )}
      </aside>
    </div>
  );

  function commitExplode(v: number) {
    setExplodePreview(null);
    if (v !== (asm.explode ?? 0)) run({ type: 'assembly.explode', amount: v });
  }
}

function Tool({
  id,
  icon,
  label,
  onClick,
  disabled,
  active,
  title,
}: {
  id: string;
  icon: IconName;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  title?: string;
}) {
  return (
    <button
      className="btn ghost toolbar-tool"
      data-ui-id={`toolbar.${id}`}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      title={title ?? label}
      aria-label={label}
      style={{
        flex: 'none',
        whiteSpace: 'nowrap',
        background: active ? 'var(--minttint)' : undefined,
      }}
    >
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
}

/** Rebuilds each component's part once, keyed by the part object, so unchanged parts are reused. */
function useComponentMeshes(
  doc: SparrowDocument & { assembly: Assembly },
  rebuilder: Rebuilder,
  ready: boolean,
  onError: (m: string) => void,
) {
  const [meshes, setMeshes] = useState(() => new Map<object, MeshData>());
  const asked = useRef(new Set<object>());
  useEffect(() => {
    if (!ready) return;
    for (const c of doc.assembly.components) {
      if (asked.current.has(c.part)) continue;
      asked.current.add(c.part);
      const partDoc: SparrowDocument = { ...doc, part: c.part };
      delete partDoc.assembly;
      void rebuilder.rebuild(partDoc).then(
        (r) => {
          if (!r.body) return onError(`${c.name} has no solid to show.`);
          setMeshes((m) => new Map(m).set(c.part, r.body!.mesh));
        },
        (e: unknown) => onError(`${c.name} could not be rebuilt: ${String(e)}`),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.assembly.components, ready, rebuilder]);
  return meshes as Map<Component['part'], MeshData>;
}

interface World {
  mesh: MeshData | null;
  placements: Map<Id, Placement>;
  status: Map<Id, MateStatus>;
  boxes: Map<Id, { min: V3; max: V3 }>;
  box: { min: V3; max: V3 } | null;
}

/** Solves the mates, applies the explode and joins every part into one mesh in world space. */
function assemble(
  asm: Assembly,
  meshOf: (c: Component) => MeshData | undefined,
  explodePreview: number | null,
): World {
  const comp = new Map(asm.components.map((c) => [c.id, c]));
  const instMesh = (id: Id) => {
    const inst = asm.instances.find((i) => i.id === id);
    const c = inst && comp.get(inst.component);
    return c ? meshOf(c) : undefined;
  };
  const solved = solveMates(asm, (r) => {
    const m = instMesh(r.instance);
    return m ? faceFrame(m, r.face) : null;
  });
  // Only mates whose parts have meshes can be judged yet.
  for (const m of asm.mates)
    if (!instMesh(m.a.instance) || !instMesh(m.b.instance)) solved.status.delete(m.id);

  const boxes = new Map<Id, { min: V3; max: V3 }>();
  for (const inst of asm.instances) {
    const m = instMesh(inst.id);
    if (m) boxes.set(inst.id, worldBox(m, solved.placements.get(inst.id)!));
  }
  const all = [...boxes.values()];
  const box = all.length
    ? {
        min: [0, 1, 2].map((k) => Math.min(...all.map((b) => b.min[k]!))) as V3,
        max: [0, 1, 2].map((k) => Math.max(...all.map((b) => b.max[k]!))) as V3,
      }
    : null;
  const size = box ? Math.hypot(...box.max.map((v, k) => v - box.min[k]!)) : 0;
  const centres = new Map(
    [...boxes].map(([id, b]) => [id, b.min.map((v, k) => (v + b.max[k]!) / 2) as V3]),
  );
  const offsets = explodeOffsets(asm, centres, size * 0.6, explodePreview ?? asm.explode ?? 0);

  const parts: { prefix: string; mesh: MeshData; placement: Placement }[] = [];
  for (const inst of asm.instances) {
    const m = instMesh(inst.id);
    if (!m) continue;
    const p = solved.placements.get(inst.id)!;
    const o = offsets.get(inst.id);
    parts.push({
      prefix: inst.id + SEP,
      mesh: m,
      placement: o ? { ...p, position: p.position.map((v, k) => v + o[k]!) as V3 } : p,
    });
  }
  return {
    mesh: parts.length ? combine(parts) : null,
    placements: solved.placements,
    status: solved.status,
    boxes,
    box,
  };
}

function worldBox(m: MeshData, p: Placement) {
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3) {
    const w = applyPlacement(p, [m.positions[i]!, m.positions[i + 1]!, m.positions[i + 2]!]);
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, w[k]!);
      max[k] = Math.max(max[k]!, w[k]!);
    }
  }
  return { min, max };
}

/** One mesh from many, moved into place, with names prefixed by their instance. */
export function combine(
  parts: { prefix: string; mesh: MeshData; placement: Placement }[],
): MeshData {
  let nv = 0;
  let ni = 0;
  let ne = 0;
  for (const { mesh } of parts) {
    nv += mesh.positions.length;
    ni += mesh.indices.length;
    ne += mesh.edges.length;
  }
  const positions = new Float32Array(nv);
  const normals = new Float32Array(nv);
  const indices = new Uint32Array(ni);
  const edges = new Float32Array(ne);
  const faceRanges: number[] = [];
  const faceNames: string[] = [];
  const edgeRanges: number[] = [];
  const edgeNames: string[] = [];
  let v = 0;
  let i = 0;
  let e = 0;
  for (const { prefix, mesh, placement } of parts) {
    const base = v / 3;
    for (let k = 0; k < mesh.positions.length; k += 3) {
      const p = applyPlacement(placement, [
        mesh.positions[k]!,
        mesh.positions[k + 1]!,
        mesh.positions[k + 2]!,
      ]);
      const n = rotate(placement.rotation, [
        mesh.normals[k]!,
        mesh.normals[k + 1]!,
        mesh.normals[k + 2]!,
      ]);
      positions.set(p, v + k);
      normals.set(n, v + k);
    }
    for (let k = 0; k < mesh.indices.length; k++) indices[i + k] = mesh.indices[k]! + base;
    for (let k = 0; k < mesh.edges.length; k += 3)
      edges.set(
        applyPlacement(placement, [mesh.edges[k]!, mesh.edges[k + 1]!, mesh.edges[k + 2]!]),
        e + k,
      );
    for (let f = 0; f < mesh.faceNames.length; f++) {
      faceRanges.push(mesh.faceRanges[f * 2]! + i, mesh.faceRanges[f * 2 + 1]!);
      faceNames.push(prefix + mesh.faceNames[f]);
    }
    for (let f = 0; f < mesh.edgeNames.length; f++) {
      edgeRanges.push(mesh.edgeRanges[f * 2]! + e / 6, mesh.edgeRanges[f * 2 + 1]!);
      edgeNames.push(prefix + mesh.edgeNames[f]);
    }
    v += mesh.positions.length;
    i += mesh.indices.length;
    e += mesh.edges.length;
  }
  return {
    positions,
    normals,
    indices,
    edges,
    faceRanges: new Uint32Array(faceRanges),
    faceNames,
    edgeRanges: new Uint32Array(edgeRanges),
    edgeNames,
  };
}

const componentName = (asm: Assembly, inst: Instance) =>
  asm.components.find((c) => c.id === inst.component)?.name ?? 'Part';

function nextInstanceName(asm: Assembly, base: string) {
  const taken = new Set(asm.instances.map((i) => i.name));
  for (let n = 1; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

function nextMateName(asm: Assembly) {
  const taken = new Set(asm.mates.map((m) => m.name));
  for (let n = 1; ; n++) if (!taken.has(`Mate ${n}`)) return `Mate ${n}`;
}

function AssemblyTree({
  asm,
  status,
  selection,
  onSelect,
  onRemove,
  onFix,
  onRemoveMate,
}: {
  asm: Assembly;
  status: Map<Id, MateStatus>;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onRemove: (id: Id) => void;
  onFix: (id: Id, fixed: boolean) => void;
  onRemoveMate: (id: Id) => void;
}) {
  // Sorting and the filter are view choices, kept out of the file.
  const [byName, setByName] = useState(false);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const match = (name: string) => !q || name.toLowerCase().includes(q);
  const instances = asm.instances.filter((i) => match(i.name) || match(componentName(asm, i)));
  if (byName) instances.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const mates = asm.mates.filter((m) => match(m.name));
  return (
    <aside
      aria-label="Assembly"
      data-ui-id="tree"
      style={{
        width: 268,
        flex: 'none',
        background: 'var(--surface)',
        borderRight: '1px solid var(--line)',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        overflowY: 'auto',
      }}
    >
      <Heading
        text="Parts"
        count={asm.instances.length}
        extra={
          <button
            type="button"
            className="btn ghost"
            data-ui-id="tree.sort"
            aria-pressed={byName}
            title={byName ? 'Show in the order added' : 'Sort by name'}
            onClick={() => setByName((b) => !b)}
            style={{ height: 24, padding: '0 6px', fontSize: 'var(--text-xs)' }}
          >
            A–Z
          </button>
        }
      />
      {asm.instances.length + asm.mates.length > 0 && (
        <div style={{ padding: '0 var(--space-2) var(--space-2)' }}>
          <input
            type="search"
            className="tree-search"
            data-ui-id="tree.search"
            aria-label="Find parts and mates"
            placeholder="Find parts and mates"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
          />
        </div>
      )}
      <div style={{ padding: '0 var(--space-2)' }}>
        {instances.map((inst) => (
          <Row
            key={inst.id}
            uiId={`tree.part:${inst.name}`}
            icon={inst.fixed ? 'pin' : 'extrude'}
            name={inst.name}
            sub={componentName(asm, inst) + (inst.fixed ? ' · fixed' : '')}
            on={selection?.kind === 'instance' && selection.id === inst.id}
            onSelect={() => onSelect({ kind: 'instance', id: inst.id })}
            onDelete={() => onRemove(inst.id)}
            extra={
              <button
                type="button"
                className="btn ghost icon"
                data-ui-id={`tree.fix:${inst.name}`}
                style={{ width: 30, height: 30 }}
                aria-label={inst.fixed ? `Free ${inst.name}` : `Fix ${inst.name}`}
                title={inst.fixed ? 'Free' : 'Fix in place'}
                onClick={() => onFix(inst.id, !inst.fixed)}
              >
                <Icon name="pin" />
              </button>
            }
          />
        ))}
      </div>
      <Heading text="Mates" count={asm.mates.length} />
      <div style={{ padding: '0 var(--space-2) var(--space-3)' }}>
        {mates.map((m) => {
          const st = status.get(m.id);
          const bad = st && st !== 'ok';
          return (
            <Row
              key={m.id}
              uiId={`tree.mate:${m.name}`}
              icon={bad ? 'alert' : 'mate'}
              name={m.name}
              sub={bad ? STATUS_TEXT[st] : TYPE_LABEL[m.type]}
              bad={!!bad}
              on={selection?.kind === 'mate' && selection.id === m.id}
              onSelect={() => onSelect({ kind: 'mate', id: m.id })}
              onDelete={() => onRemoveMate(m.id)}
            />
          );
        })}
        {!asm.mates.length && asm.instances.length > 1 && (
          <p style={{ margin: '4px 10px', color: 'var(--muted)', fontSize: 'var(--text-sm)' }}>
            Mates hold parts together. Pick Mate, then a face on each part.
          </p>
        )}
      </div>
    </aside>
  );
}

function Heading({ text, count, extra }: { text: string; count: number; extra?: ReactNode }) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '14px 16px 8px',
      }}
    >
      <h2 className="eyebrow">{text}</h2>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {extra}
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>{count}</span>
      </span>
    </div>
  );
}

function Row({
  uiId,
  icon,
  name,
  sub,
  on,
  bad,
  onSelect,
  onDelete,
  extra,
}: {
  uiId: string;
  icon: IconName;
  name: string;
  sub: string;
  on: boolean;
  bad?: boolean;
  onSelect: () => void;
  onDelete: () => void;
  extra?: ReactNode;
}) {
  return (
    <div
      className={on ? 'tree-row on' : 'tree-row'}
      style={{
        display: 'flex',
        alignItems: 'center',
        borderRadius: 'var(--radius)',
        background: on ? 'var(--bluetint)' : 'transparent',
        boxShadow: on ? 'inset 0 0 0 1px var(--sel)' : 'none',
      }}
    >
      <button
        type="button"
        data-ui-id={uiId}
        aria-pressed={on}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault();
            onDelete();
          }
        }}
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: '7px 10px',
          border: 0,
          background: 'transparent',
          textAlign: 'left',
          color: bad ? 'var(--red)' : 'var(--ink)',
        }}
      >
        <Icon name={icon} size={18} />
        <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25, minWidth: 0 }}>
          <span style={{ fontSize: 'var(--text-md)', fontWeight: 500 }}>{name}</span>
          <span
            style={{
              fontSize: 'var(--text-xs)',
              color: bad ? 'var(--redtext)' : 'var(--muted)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {sub}
          </span>
        </span>
      </button>
      <span className="row-actions" style={{ display: 'flex', paddingRight: 'var(--space-1)' }}>
        {extra}
        <button
          type="button"
          className="btn ghost icon"
          style={{ width: 30, height: 30 }}
          data-ui-id={`${uiId.replace(/:.*/, '')}.delete:${name}`}
          aria-label={`Delete ${name}`}
          title="Delete (Del)"
          onClick={onDelete}
        >
          <Icon name="trash" />
        </button>
      </span>
    </div>
  );
}

function Title({ eyebrow, name }: { eyebrow: string; name: string }) {
  return (
    <div>
      <div className="eyebrow">{eyebrow}</div>
      <div style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 600 }}>{name}</div>
    </div>
  );
}

const AXIS_TURNS: [string, V3][] = [
  ['X', [1, 0, 0]],
  ['Y', [0, 1, 0]],
  ['Z', [0, 0, 1]],
];

function InstanceProps({
  asm,
  inst,
  mated,
  run,
  onCopy,
  onEdit,
}: {
  asm: Assembly;
  inst: Instance;
  mated: boolean;
  run: (c: Command, label?: string) => boolean;
  onCopy: () => void;
  onEdit: () => void;
}) {
  const place = (placement: Placement) =>
    run({ type: 'instance.update', id: inst.id, params: { placement } }, `Move ${inst.name}`);
  const pos = inst.placement.position;
  return (
    <>
      <Title eyebrow="Part" name={inst.name} />
      <div style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)', marginTop: -8 }}>
        Copy of {componentName(asm, inst)}
      </div>
      <button
        className="btn"
        data-ui-id="properties.editpart"
        title="Change this part's sketches and features"
        onClick={onEdit}
      >
        <Icon name="sketch" /> Edit part
      </button>
      <Check
        label="Fixed in place"
        uiId="fixed"
        checked={!!inst.fixed}
        onChange={(fixed) => run({ type: 'instance.update', id: inst.id, params: { fixed } })}
      />
      {mated && !inst.fixed && (
        <div style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}>
          Mates set where this part sits. Moving it changes where they start from.
        </div>
      )}
      {(['X', 'Y', 'Z'] as const).map((axis, k) => (
        <NumberField
          key={axis}
          label={axis}
          uiId={`position.${axis.toLowerCase()}`}
          unit="mm"
          value={Number(pos[k]!.toFixed(3))}
          min={-100000}
          max={100000}
          onCommit={(v) =>
            place({ ...inst.placement, position: pos.map((p, j) => (j === k ? v : p)) as V3 })
          }
        />
      ))}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          fontSize: 'var(--text-md)',
          fontWeight: 500,
        }}
      >
        Turn 90°
        <div style={{ display: 'flex', gap: 6 }}>
          {AXIS_TURNS.map(([name, axis]) => (
            <button
              key={name}
              className="btn ghost"
              data-ui-id={`properties.turn.${name.toLowerCase()}`}
              style={{ flex: 1, border: '1px solid var(--line)' }}
              onClick={() =>
                place({
                  ...inst.placement,
                  rotation: quatMul(axisAngle(axis, 90), inst.placement.rotation),
                })
              }
            >
              About {name}
            </button>
          ))}
        </div>
      </div>
      <button
        className="btn ghost"
        data-ui-id="properties.copy"
        style={{ border: '1px solid var(--line)' }}
        onClick={onCopy}
      >
        <Icon name="plus" /> Add another copy
      </button>
    </>
  );
}

const KINDS = Object.keys(HARDWARE_LABEL) as HardwareKind[];

/** The hardware library: pick a kind and size, then put it on a hole. */
function HardwarePanel({
  spec,
  onChange,
  canPlace,
  placing,
  onPlace,
  onLoose,
}: {
  spec: HardwareSpec;
  onChange: (s: HardwareSpec) => void;
  canPlace: boolean;
  placing: boolean;
  onPlace: () => void;
  onLoose: () => void;
}) {
  const t = METRIC_SIZES[spec.size]!;
  const long = hasLength(spec.kind);
  return (
    <>
      <Title eyebrow="Hardware" name={HARDWARE_LABEL[spec.kind]} />
      <Select
        label="Type"
        uiId="hardware.kind"
        value={spec.kind}
        options={KINDS.map((k) => [k, HARDWARE_LABEL[k]])}
        onChange={(kind) =>
          onChange({ ...spec, kind, ...(hasLength(kind) ? { length: spec.length ?? 20 } : {}) })
        }
      />
      <Select
        label="Size"
        uiId="hardware.size"
        value={spec.size}
        options={Object.keys(METRIC_SIZES).map((s) => [s, s])}
        onChange={(size) => onChange({ ...spec, size })}
      />
      {long && (
        <Select
          label="Length"
          uiId="hardware.length"
          value={String(spec.length ?? 20)}
          options={METRIC_LENGTHS.map((l) => [String(l), `${l} mm`])}
          onChange={(l) => onChange({ ...spec, length: Number(l) })}
        />
      )}
      <div style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)' }}>
        {spec.kind === 'washer'
          ? `${t.washD1} mm hole, ${t.washD2} mm across, ${t.washH} mm thick.`
          : `${t.pitch} mm pitch. ` +
            (spec.kind === 'socket-screw' ? `${t.capS} mm hex key.` : `${t.hexS} mm spanner.`)}
      </div>
      <button
        className="btn cta"
        data-ui-id="hardware.place"
        disabled={!canPlace || placing}
        title={canPlace ? 'Pick a hole or shaft for it' : 'Insert a part first'}
        onClick={onPlace}
      >
        <Icon name="mate" /> Put on a hole
      </button>
      <button
        className="btn ghost"
        data-ui-id="hardware.loose"
        style={{ border: '1px solid var(--line)' }}
        onClick={onLoose}
      >
        <Icon name="insert" /> Insert loose
      </button>
    </>
  );
}

function RepairButtons({
  problem,
  onRepair,
}: {
  problem: MateProblem;
  onRepair: (p: MateProblem, i: number) => void;
}) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {problem.repairs.map((r, i) => (
        <button
          key={i}
          className={i === 0 ? 'btn cta' : 'btn ghost'}
          data-ui-id={`fix.repair:${problem.name}:${i}`}
          style={i ? { border: '1px solid var(--line)' } : undefined}
          onClick={() => onRepair(problem, i)}
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}

/** Fix my assembly: each broken mate, why, and repairs that were tried first. */
function FixPanel({
  problems,
  building,
  onRepair,
  onSelect,
}: {
  problems: MateProblem[];
  building: boolean;
  onRepair: (p: MateProblem, i: number) => void;
  onSelect: (mate: Id) => void;
}) {
  return (
    <>
      <Title
        eyebrow="Fix my assembly"
        name={problems.length ? `${problems.length} broken` : 'All mates hold'}
      />
      {building && <span style={{ color: 'var(--muted)' }}>Waiting for parts to build…</span>}
      {problems.map((p) => (
        <div
          key={p.mate}
          data-ui-id={`fix.mate:${p.name}`}
          style={{
            display: 'grid',
            gap: 8,
            padding: 12,
            border: '1px solid var(--line)',
            borderRadius: 10,
          }}
        >
          <button
            className="btn ghost"
            style={{ justifyContent: 'flex-start', padding: 0, height: 'auto', fontWeight: 600 }}
            onClick={() => onSelect(p.mate)}
          >
            <Icon name="alert" /> {p.name}
          </button>
          <span style={{ fontSize: 'var(--text-sm)' }}>{p.why}</span>
          <RepairButtons problem={p} onRepair={onRepair} />
        </div>
      ))}
    </>
  );
}

function MateProps({
  asm,
  mate,
  status,
  problem,
  onRepair,
  run,
  onDelete,
}: {
  asm: Assembly;
  mate: Mate;
  status: MateStatus | undefined;
  problem: MateProblem | undefined;
  onRepair: (p: MateProblem, i: number) => void;
  run: (c: Command, label?: string) => boolean;
  onDelete: () => void;
}) {
  const update = (params: Extract<Command, { type: 'mate.update' }>['params']) =>
    run({ type: 'mate.update', id: mate.id, params }, `Edit ${mate.name}`);
  const partName = (id: Id) => asm.instances.find((i) => i.id === id)?.name ?? 'missing';
  return (
    <>
      <Title eyebrow="Mate" name={mate.name} />
      <div style={{ color: 'var(--muted)', fontSize: 'var(--text-sm)', marginTop: -8 }}>
        {partName(mate.a.instance)} → {partName(mate.b.instance)}
      </div>
      {status && status !== 'ok' && (
        <div role="alert" style={{ color: 'var(--redtext)', fontSize: 'var(--text-md)' }}>
          {problem?.why ?? STATUS_TEXT[status]}
        </div>
      )}
      {problem && <RepairButtons problem={problem} onRepair={onRepair} />}
      <Select
        label="Type"
        value={mate.type}
        options={(Object.keys(TYPE_LABEL) as MateType[]).map((t) => [t, TYPE_LABEL[t]])}
        onChange={(type) => update({ type })}
      />
      {mate.type === 'angle' && (
        <NumberField
          label="Angle"
          unit="°"
          value={mate.angle ?? 0}
          min={0}
          max={180}
          onCommit={(v) => update({ angle: v })}
        />
      )}
      {(mate.type === 'planar' || mate.type === 'fasten') && (
        <NumberField
          label="Offset"
          unit="mm"
          value={mate.offset ?? 0}
          min={-100000}
          max={100000}
          onCommit={(v) => update({ offset: v || undefined })}
        />
      )}
      <Check
        label={mate.type === 'concentric' ? 'Flip direction' : 'Faces point the same way'}
        uiId="flip"
        checked={!!mate.flip}
        onChange={(flip) => update({ flip: flip || undefined })}
      />
      <button
        className="btn ghost"
        data-ui-id="properties.delete"
        style={{ border: '1px solid var(--line)' }}
        onClick={onDelete}
      >
        <Icon name="trash" /> Delete mate
      </button>
    </>
  );
}
