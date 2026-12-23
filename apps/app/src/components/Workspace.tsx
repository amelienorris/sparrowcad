import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type MouseEvent,
} from 'react';
import { GeometryClient, PLANE_FRAMES, type MeshData } from '@sparrowcad/protocol';
import {
  IDENTITY,
  bodyAsPart,
  createAssembly,
  deleteBody,
  hideFaces,
  holeOnPoints,
  parsePointKey,
  pointKey,
  mirroredPart,
  newId,
  chamfer as makeChamfer,
  shell as makeShell,
  draft as makeDraft,
  thread as makeThread,
  bulge as makeBulge,
  offsetFace as makeOffset,
  alignFace as makeAlign,
  usesFaces,
  cut as makeCut,
  hole as makeHole,
  pattern as makePattern,
  holeCenters,
  mirror as makeMirror,
  PATTERNABLE,
  extrude as makeExtrude,
  revolve as makeRevolve,
  loft as makeLoft,
  sweep as makeSweep,
  sheet as makeSheet,
  sheetProfile,
  flatPatternDxf,
  type FlatPattern,
  sketchesOf,
  sketchPath,
  sketchRegions,
  fillet as makeFillet,
  pointOf,
  sketch as makeSketch,
  type Command,
  type Feature,
  type Id,
  type SketchFeature,
  type SketchSolver,
  usesEdges,
  stlTo3mf,
  THREEMF_MIME,
  findRepairs,
  branchesOf,
  createBranch,
  deleteBranch,
  mergeBranch,
  switchBranch,
  skillsShown,
  CHALLENGES,
  COURSES,
  courseProgress,
  switchVariant,
  createDocument,
  challengeDone,
  checkChallenge,
  type Challenge,
  type FeaResult,
  FeaError,
  MATERIALS,
  CAM_DEFAULTS,
  CamError,
  PEG_DEFAULTS,
  SplitError,
  cutPieces,
  write3mfObjects,
  type SplitAdvice,
  type CamResult,
  type CamSettings,
  type Course,
  type CourseState,
  type Skill,
  type SkillId,
  type Repair,
  type SparrowDocument,
  type BusSnapshot,
  type Part,
  intentsFor,
  checkMakeable,
  DEFAULT_CNC,
  DEFAULT_PRINT,
  variantDocument,
  zipFiles,
  densityOf,
  importDxf,
  importStep,
  DATUM_DIRECTIONS,
  type DatumAxis,
} from '@sparrowcad/core';
import type { PolygonProfile, Vec2 } from '@sparrowcad/protocol';
import { getSolver } from '../solver';
import type { Engine } from '../geometry';
import { SketchEditor } from './SketchEditor';
import { arcAngles } from './sketchMath';
import { useDocument } from '../useDocument';
import {
  EXPORT_TYPES,
  pickDocument,
  pickFile,
  safeName,
  saveDocument,
  saveFile,
  type FileHandle,
} from '../files';
import { isLearner, type Prefs } from '../prefs';
import { CoachMark } from './CoachMark';
import { DONE_HINT, tourStep, type CoachTip } from '../coach';
import { FeatureTree } from './FeatureTree';
import { Bodies } from './Bodies';
import { Icon, type IconName } from './Icon';
import { Properties } from './Properties';
import { SIGN_IN_AND_RETURN, hasAccounts, signInResult } from '../account';
import { BuildSync, buildsApi, type BuildLink } from '../builds';
import { BuildsMenu, BuildsSheet, type BuildsProps } from './BuildsMenu';
import { Logo, ThemeToggle } from './ThemeToggle';
import { Viewport } from './Viewport';
import { CommandPalette } from './CommandPalette';
import { AssemblyMode } from './AssemblyMode';
import { DrawingView } from './DrawingView';
import { RenderView } from './RenderView';
import { ClassroomView } from './ClassroomView';
import { PluginsView, type PluginRun } from './PluginsView';
import { pinnedActions, togglePin } from '../plugins/pins';
import { TutorPanel } from './TutorPanel';
import { IntentCards } from './IntentCards';
import { describeScene } from '../tutor/context';
import { SKILLS } from '@sparrowcad/core';
import { runPlugin, usePlugins } from '../plugins/host';
import { hasClassLink, readClassLink, useJoinedClass } from '../classroom';
import { BranchMenu } from './BranchMenu';
import { SkillToast } from './SkillToast';
import { SkillTree, type LearnTab } from './SkillTree';
import { ChallengeTracker } from './ChallengeTracker';
import { useActiveChallenge, useActiveCourse, useSkills } from '../skills';
import { CoursePanel } from './CoursePanel';
import { MobileViewer } from './MobileViewer';
import { DIRECTIONS, StrengthPanel, type StrengthSetup } from './StrengthPanel';
import { cancelFea, runFea, stressColors } from '../fea';
import { CncPanel } from './CncPanel';
import { SplitPanel } from './SplitPanel';
import { MakeablePanel, findingColors, type MakeRules } from './MakeablePanel';
import { PartPropsForm } from './PartProperties';
import { cancelSplit, runSplit, usePrinters } from '../split';
import { CoeditPanel } from './CoeditPanel';
import { useCoedit } from '../coedit';
import { cancelCam, runCam } from '../cam';

const CNC_KEY = 'sparrowcad.cnc.v1';
/** Tool and feed settings belong to the machine, so they stay on this device. */
function loadCnc(): CamSettings {
  try {
    const saved = JSON.parse(
      localStorage.getItem(CNC_KEY) ?? 'null',
    ) as Partial<CamSettings> | null;
    return { ...CAM_DEFAULTS, ...(saved ?? {}) };
  } catch {
    return CAM_DEFAULTS;
  }
}
import type { PaletteAction } from '../palette';
import {
  clearStash,
  listSnapshots,
  readAutosave,
  readSnapshot,
  readStart,
  readStash,
  stashAutosave,
  startSession,
  writeAutosave,
} from '../autosave';
import type { SnapshotMeta } from '../recovery';
import { RecoverBar } from './RecoverBar';
import { MeasurePanel, type Pin } from './MeasurePanel';
import { FeatureComments } from './FeatureComments';
import { faceCentre, readPicks, samePick, type MeasurePick, type Reading } from '../measure';
import type { MeasureLine } from './Viewport';
import { canShare, hasSharedPart, readSharedPart, shareLink } from '../share';
import { install, useCanInstall } from '../pwa/register';
import { ExplainCard, hasExplain } from './Explain';
import { skinKey } from '../themes';
import { AppearanceMenu } from './AppearanceMenu';

const PLA_DENSITY = 1.24; // g/cm³

/**
 * The feature that made a face. Faces are named "<feature id>/…", and the
 * copies a pattern or mirror makes "<seed>.<feature id>.<n>/…".
 */
function featureOfFace(part: { features: { id: string }[] }, name: string): string | null {
  const head = name.split('/')[0]!;
  if (part.features.some((f) => f.id === head)) return head;
  const copy = head.split('.')[1];
  return copy && part.features.some((f) => f.id === copy) ? copy : null;
}
/** Screens this small get the viewer instead of the editor. */
const PHONE = '(max-width: 640px)';

const COACH_KEY = 'sparrowcad.coach.done';

/** Plain words people search the palette with, and what each tool needs first. */
const TOOL_KEYWORDS: Record<string, { words: string[]; needs?: 'sketch' | 'feature' }> = {
  extrude: { words: ['solid', 'pull', 'thicken', 'pad', '3d'], needs: 'sketch' },
  revolve: { words: ['spin', 'lathe', 'turn', 'rotate', 'axis'], needs: 'sketch' },
  loft: { words: ['blend', 'transition', 'between', 'profiles'], needs: 'sketch' },
  sweep: { words: ['path', 'pipe', 'tube', 'rail', 'follow'], needs: 'sketch' },
  sheet: { words: ['sheet metal', 'bend', 'bracket', 'flange', 'fold', 'laser'], needs: 'sketch' },
  cut: { words: ['remove', 'pocket', 'subtract', 'carve'], needs: 'sketch' },
  hole: { words: ['drill', 'bore', 'screw'], needs: 'sketch' },
  pattern: { words: ['repeat', 'array', 'copy', 'grid'], needs: 'feature' },
  mirror: { words: ['flip', 'symmetry', 'reflect', 'copy'], needs: 'feature' },
  fillet: { words: ['round', 'edges', 'smooth', 'corner'] },
  shell: { words: ['hollow', 'wall', 'thickness', 'box'] },
  draft: { words: ['taper', 'mould', 'mold', 'tilt', 'angle', 'cast'] },
  thread: { words: ['screw', 'bolt', 'tap', 'metric', 'helix', 'nut'] },
  bulge: { words: ['dome', 'curve', 'surface', 'pillow', 'dish', 'organic', 'fill'] },
  chamfer: { words: ['bevel', 'edges', 'angle', 'corner'] },
};

const accounts = hasAccounts(location.hostname);

export function Workspace({
  geometry,
  engine,
  prefs,
  onPrefs,
  onReopenWelcome,
}: {
  geometry: GeometryClient;
  engine: Promise<Engine>;
  prefs: Prefs;
  onPrefs: (p: Partial<Prefs>) => void;
  onReopenWelcome: () => void;
}) {
  const {
    bus,
    doc,
    shown,
    result,
    service,
    error,
    setError,
    run,
    open: openDoc,
    restore: restoreBus,
    rebuilder,
    setPreview,
  } = useDocument(geometry);
  // The account build this document saves to, if someone chose to save it there.
  const sync = useMemo(() => new BuildSync(), []);
  const synced = useSyncExternalStore(sync.subscribe, () => sync.state);
  const [buildsOpen, setBuildsOpen] = useState(false);
  // Co-editing: off until the person starts or joins a session.
  const coedit = useCoedit(bus);
  const [coeditOpen, setCoeditOpen] = useState(false);
  /** Shows another document; a co-editing session can't follow, so it ends. */
  const show = (next: SparrowDocument) => {
    if (coedit.status !== 'off') {
      coedit.leave();
      setNotice('Left the co-editing session.');
    }
    openDoc(next);
  };
  /** Opens another document, which saves to `build` in the account when given. */
  const open = (next: SparrowDocument, build?: BuildLink) => {
    if (build) sync.attach(build, next, true);
    else sync.detach();
    show(next);
  };
  // Editing one part of an assembly: the assembly waits here, undo and all.
  const [editingIn, setEditingIn] = useState<{
    outside: BusSnapshot;
    component: Id;
    name: string;
    assembly: string;
    start: Part;
  } | null>(null);
  const [selected, setSelectedFeature] = useState<Id | null>(null);
  /** The face last clicked on the model, for pinning a comment to it. */
  const [clickedFace, setClickedFace] = useState<string | null>(null);
  /** An edge clicked on the model, for the context bar's Fillet and Chamfer. */
  const [edgeSel, setEdgeSel] = useState<string | null>(null);
  const setSelected = (id: Id | null) => {
    setSelectedFeature(id);
    setEdgeSel(null);
  };
  // Any edit can rename or remove the edge.
  useEffect(() => setEdgeSel(null), [doc]);
  // Bodies hidden from the view; this is a view setting, not part of the document.
  const [hiddenBodies, setHiddenBodies] = useState<ReadonlySet<string>>(new Set());
  const [fitKey, setFitKey] = useState(0);
  const [savedDoc, setSavedDoc] = useState(doc);
  const inAccount = !!synced.link && synced.savedDoc === doc;
  const unsaved = savedDoc !== doc && !inAccount;
  /** Set when leaving for sign-in, after the part is kept for the way back. */
  const leaving = useRef(false);
  // Only a part that has been saved or opened has a file to be in step with.
  const [onDisk, setOnDisk] = useState(false);
  useEffect(() => {
    if (!unsaved) return;
    // The browser shows its own "Leave site?" prompt; the text can't be customized.
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!leaving.current) e.preventDefault();
    };
    // Coming back with the browser's Back button shows this same page again.
    const onShow = () => (leaving.current = false);
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pageshow', onShow);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pageshow', onShow);
    };
  }, [unsaved]);
  const [exportOpen, setExportOpen] = useState(false);
  const [drawingOpen, setDrawingOpen] = useState(false);
  const [renderOpen, setRenderOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState<LearnTab | false>(false);
  const closeSkills = useCallback(() => setSkillsOpen(false), []);
  const { progress, record, complete } = useSkills();
  const [activeId, setActiveId] = useActiveChallenge();
  const [courseId, setCourseId] = useActiveCourse();
  const [exported, setExported] = useState(false);
  // Phones get a viewer; the full editor stays one tap away.
  const [phone, setPhone] = useState(() => matchMedia(PHONE).matches);
  useEffect(() => {
    const q = matchMedia(PHONE);
    const on = () => setPhone(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  const [fullEditor, setFullEditor] = useState(false);
  // Strength check: the setup, the run and its result.
  const [strengthOpen, setStrengthOpen] = useState(false);
  const [strength, setStrength] = useState<StrengthSetup>(() => ({
    material: MATERIALS[0]!,
    fixed: [],
    loaded: [],
    force: 10,
    direction: 'down',
  }));
  const [fea, setFea] = useState<{
    running: boolean;
    result: FeaResult | null;
    error: { message: string; hint: string } | null;
  }>({ running: false, result: null, error: null });
  const [stressShown, setStressShown] = useState(true);
  // CNC toolpaths: settings, and paths remade as they change.
  const [cncOpen, setCncOpen] = useState(false);
  const [cnc, setCnc] = useState<CamSettings>(loadCnc);
  const [cam, setCam] = useState<{
    running: boolean;
    result: CamResult | null;
    error: { message: string; hint: string } | null;
  }>({ running: false, result: null, error: null });
  // Split for printing: the printers, the plans for this body, and which is picked.
  const [splitOpen, setSplitOpen] = useState(false);
  const [makeOpen, setMakeOpen] = useState(false);
  const [makeRules, setMakeRules] = useState<MakeRules>(() => ({
    process: 'print',
    print: DEFAULT_PRINT,
    cnc: { ...DEFAULT_CNC, tool: loadCnc().tool },
  }));
  const [makeChosen, setMakeChosen] = useState<number | null>(null);
  const [printers, setPrinters] = usePrinters();
  const [pegsOn, setPegsOn] = useState(true);
  const [split, setSplit] = useState<{
    running: boolean;
    advice: SplitAdvice | null;
    error: { message: string; hint: string } | null;
  }>({ running: false, advice: null, error: null });
  const [splitPlan, setSplitPlan] = useState(0);
  const [splitExporting, setSplitExporting] = useState(false);
  const [joinedClass, joinClass] = useJoinedClass();
  const [classroomOpen, setClassroomOpen] = useState(false);
  const closeClassroom = useCallback(() => setClassroomOpen(false), []);
  // Plugins: null is closed; 'list' is the panel; a run opens one action's form.
  const { plugins, install: installPlugin, remove: removePlugin } = usePlugins();
  const [pluginsOpen, setPluginsOpen] = useState<null | 'list' | PluginRun>(null);
  const pinnedTools = useMemo(
    () => pinnedActions(plugins, prefs.pinned ?? []),
    [plugins, prefs.pinned],
  );
  const closePlugins = useCallback(() => setPluginsOpen(null), []);
  const [tutorOpen, setTutorOpen] = useState(false);
  const closeTutor = useCallback(() => setTutorOpen(false), []);
  const challenge = CHALLENGES.find((c) => c.id === activeId) ?? null;
  const checks = useMemo(
    () =>
      challenge && result && result.doc === doc
        ? checkChallenge(challenge, doc, result.status, result.body?.measure ?? null)
        : null,
    [challenge, doc, result],
  );
  const challengeMet = !!checks && challengeDone(checks);
  useEffect(() => {
    if (challenge && challengeMet) complete(challenge.id);
  }, [challenge, challengeMet, complete]);
  // Newly earned skills, shown to learners for a moment.
  const [earnedNow, setEarnedNow] = useState<SkillId[]>([]);
  const learn = useCallback(
    (ids: Iterable<SkillId>) => {
      const fresh = record(ids);
      if (fresh.length) setEarnedNow(fresh);
    },
    [record],
  );
  // Skills shown by the part, once it has rebuilt.
  useEffect(() => {
    if (doc.assembly) learn(skillsShown(doc));
    else if (result && result.doc === doc) learn(skillsShown(doc, result.status));
  }, [doc, result, learn]);
  // Checked repairs for the broken feature, for the document they were found on.
  const [repairs, setRepairs] = useState<{
    doc: SparrowDocument;
    feature: string;
    list: Repair[] | 'loading';
  } | null>(null);
  const closeDrawing = useCallback(() => setDrawingOpen(false), []);
  const [exporting, setExporting] = useState(false);
  const exportRef = useRef<HTMLDivElement>(null);
  const exportTrigger = () =>
    exportRef.current?.querySelector<HTMLButtonElement>('[data-ui-id="header.export"]')?.focus();
  useEffect(() => {
    if (!exportOpen) return;
    const onPointer = (e: PointerEvent) => {
      if (!exportRef.current?.contains(e.target as Node)) setExportOpen(false);
    };
    const items = () => [
      ...(exportRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []),
    ];
    items()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportOpen(false);
        exportTrigger();
        return;
      }
      if (e.key === 'Tab') return setExportOpen(false);
      const all = items();
      const i = all.indexOf(document.activeElement as HTMLButtonElement);
      const to =
        e.key === 'ArrowDown'
          ? (i + 1) % all.length
          : e.key === 'ArrowUp'
            ? (i - 1 + all.length) % all.length
            : e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? all.length - 1
                : -1;
      if (to < 0) return;
      e.preventDefault();
      all[to]?.focus();
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [exportOpen]);
  const [editing, setEditing] = useState<Id | null>(null);
  const [solver, setSolver] = useState<SketchSolver | null>(null);
  const [engineName, setEngineName] = useState<Engine | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  useEffect(() => {
    void engine.then(setEngineName);
  }, [engine]);
  /** Edge or face picking for a feature: shows the body it starts from. */
  const [picking, setPicking] = useState<{
    id: Id;
    kind: 'edges' | 'faces' | 'points';
    picked: Set<string>;
    mesh: MeshData | null;
  } | null>(null);
  useEffect(() => {
    getSolver().then(setSolver, () => setError('The sketch solver could not start.'));
  }, [setError]);
  const part = doc.part;
  const feature = part.features.find((f) => f.id === selected) ?? null;
  const status = result?.doc === shown ? result.status : undefined;
  const building = service === 'ready' && result?.doc !== shown;
  // Edges the failed feature blames, marked in red on the last good body.
  const failedStatus = result?.failed ? status?.get(result.failed) : undefined;
  const blamedEdges = failedStatus?.state === 'error' ? (failedStatus.edges ?? null) : null;

  // Context tools: only what makes sense right now.
  const active = part.rollback === null ? part.features : part.features.slice(0, part.rollback);
  const used = new Set(active.flatMap(sketchesOf));
  // A loft goes through every unused sketch, in tree order.
  const loftable = active.filter(
    (f): f is SketchFeature => f.type === 'sketch' && !f.suppressed && !used.has(f.id),
  );
  // A sweep moves a one-outline sketch along a sketch that holds only a path.
  const outlines = loftable.filter((f) => sketchRegions(f.sketch, f.plane).regions.length === 1);
  const paths = loftable.filter(
    (f) => sketchPath(f.sketch) && !sketchRegions(f.sketch, f.plane).regions.length,
  );
  const pick = <T,>(list: T[]) =>
    list.find((f) => f === (feature as unknown)) ?? list[list.length - 1];
  const sweepOutline = pick(outlines);
  const sweepPath = pick(paths.filter((f) => f !== sweepOutline));
  const sheetSide = pick(paths);
  // The selected sheet's flat pattern, for its properties and DXF export.
  const sheetFlat = useMemo((): FlatPattern | null => {
    if (feature?.type !== 'sheet') return null;
    const side = part.features.find((f) => f.id === feature.sketch);
    const path = side?.type === 'sketch' ? sketchPath(side.sketch) : null;
    if (!path) return null;
    try {
      return sheetProfile(path, feature).flat;
    } catch {
      return null;
    }
  }, [feature, part]);
  const exportFlat = async () => {
    if (feature?.type !== 'sheet' || !sheetFlat) return;
    const name = `${safeName(doc.name)}-${safeName(feature.name)}-flat.dxf`;
    const saved = await saveFile(
      flatPatternDxf(sheetFlat, feature.width),
      name,
      'image/vnd.dxf',
      EXPORT_TYPES.dxf,
    );
    if (saved) setNotice(`Exported ${saved.name}`);
  };
  const freeSketch =
    (feature?.type === 'sketch' && !used.has(feature.id) ? feature : undefined) ??
    [...active].reverse().find((f): f is SketchFeature => f.type === 'sketch' && !used.has(f.id));
  const hasBody = !!result?.body;

  // Measure: up to two picks, measured exactly by the service; pins stay on screen.
  const [measuring, setMeasuring] = useState(false);
  const [measurePicks, setMeasurePicks] = useState<MeasurePick[]>([]);
  const [reading, setReading] = useState<Reading | null>(null);
  const [pins, setPins] = useState<Pin[]>([]);
  const measuredBody = result?.body ?? null;
  useEffect(() => {
    if (!measuredBody || !measurePicks.length) return setReading(null);
    let live = true;
    void readPicks(
      (r) => geometry.request(r),
      measuredBody.shape,
      measuredBody.mesh,
      measurePicks,
    ).then((r) => live && setReading(r));
    return () => {
      live = false;
    };
  }, [geometry, measuredBody, measurePicks]);
  // A pinned measurement follows the model: measured again after every rebuild.
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  useEffect(() => {
    if (!measuredBody || !pinsRef.current.length) return;
    let live = true;
    const now = pinsRef.current;
    void Promise.all(
      now.map((p) =>
        readPicks((r) => geometry.request(r), measuredBody.shape, measuredBody.mesh, p.picks),
      ),
    ).then((rs) => {
      if (!live) return;
      setPins((ps) =>
        ps.map((p) => {
          const i = now.findIndex((n) => n.key === p.key);
          return i >= 0 ? { ...p, reading: rs[i]! } : p;
        }),
      );
    });
    return () => {
      live = false;
    };
  }, [geometry, measuredBody]);
  useEffect(() => {
    if (!measuring) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (measurePicks.length) setMeasurePicks([]);
      else setMeasuring(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [measuring, measurePicks]);
  const pickMeasure = (p: MeasurePick) =>
    setMeasurePicks((ps) =>
      ps.some((q) => samePick(p, q))
        ? ps.filter((q) => !samePick(p, q))
        : ps.length >= 2
          ? [p]
          : [...ps, p],
    );
  const pinMeasure = () => {
    if (!reading?.line) return;
    setPins((ps) => [...ps, { key: `m${Date.now().toString(36)}`, picks: measurePicks, reading }]);
    setMeasurePicks([]);
  };
  const measureLines: MeasureLine[] = [
    ...pins.flatMap((p) =>
      p.reading?.line ? [{ key: p.key, ...p.reading.line, pinned: true }] : [],
    ),
    ...(measuring && reading?.line ? [{ key: 'live', ...reading.line }] : []),
    // Open comments pinned to faces of the selected feature.
    ...(part.comments ?? []).flatMap((c) => {
      if (c.resolved || !c.face || c.feature !== selected || !measuredBody) return [];
      const at = faceCentre(measuredBody.mesh, c.face);
      if (!at) return [];
      const label = c.text.length > 28 ? `${c.text.slice(0, 27)}…` : c.text;
      return [{ key: `comment-${c.id}`, from: at, to: at, label, pinned: true }];
    }),
  ];
  // The course under way: its progress is read from the rebuilt part, and
  // holds still while a rebuild is pending so steps don't flicker back.
  const course = COURSES.find((c) => c.id === courseId) ?? null;
  const courseState: CourseState | null =
    course && result && result.doc === doc
      ? {
          doc,
          status: result.status,
          measure: result.body?.measure ?? null,
          editing,
          selected,
          exported,
        }
      : null;
  const lastCourseAt = useRef(0);
  const [courseHintOff, setCourseHintOff] = useState<string | null>(null);
  // A step made by a tool waits for its settings to close, so what to do stays
  // on screen while they are being set.
  const settingsOpen = !!feature && feature.type !== 'sketch';
  let courseHeld = false;
  if (course && courseState) {
    const next = courseProgress(course, courseState);
    courseHeld = settingsOpen && next > lastCourseAt.current && next < course.steps.length;
    if (!courseHeld) lastCourseAt.current = next;
  }
  const courseAt = course ? lastCourseAt.current : 0;
  const courseStep =
    course && courseState && courseAt < course.steps.length ? course.steps[courseAt] : null;
  const courseDone = !!course && courseAt >= course.steps.length;
  useEffect(() => {
    if (course && courseDone) complete(course.id);
  }, [course, courseDone, complete]);
  // Intent cards for a fresh sketch, until the learner hides them for it.
  const [hiddenIntents, setHiddenIntents] = useState<Set<Id>>(() => new Set());
  const intents = useMemo(() => {
    if (!feature || feature.type !== 'sketch' || editing || hiddenIntents.has(feature.id))
      return [];
    const m = result?.doc === doc ? result.body?.measure : undefined;
    const size = m ? Math.max(...[0, 1, 2].map((i) => m.bbox.max[i]! - m.bbox.min[i]!)) : undefined;
    return intentsFor(doc, feature.id, size);
  }, [feature, editing, hiddenIntents, result, doc]);
  const canDraw = doc.assembly ? doc.assembly.instances.length > 0 : hasBody;
  const revolveSketch =
    feature?.type === 'revolve' ? part.features.find((f) => f.id === feature.sketch) : undefined;
  let lineCount = 0;
  const axisLines =
    revolveSketch?.type === 'sketch'
      ? revolveSketch.sketch.geometry.flatMap((g) =>
          g.kind === 'line'
            ? [
                {
                  id: g.id,
                  label: `${g.construction ? 'Construction line' : 'Line'} ${++lineCount}`,
                },
              ]
            : [],
        )
      : [];

  // The part's axes a revolve can turn round: those in its sketch's plane.
  const datumAxes: DatumAxis[] =
    revolveSketch?.type === 'sketch' && !revolveSketch.offset
      ? (['X', 'Y', 'Z'] as const).filter(
          (a) =>
            Math.abs(
              DATUM_DIRECTIONS[a].reduce(
                (s, v, i) => s + v * PLANE_FRAMES[revolveSketch.plane].normal[i]!,
                0,
              ),
            ) < 1e-9,
        )
      : [];

  // Axes in the view: all three when switched on, else the one the selected feature turns round.
  const usedAxis =
    feature?.type === 'revolve' && feature.axis.kind === 'datum'
      ? feature.axis.axis
      : feature?.type === 'pattern' && feature.kind === 'circular'
        ? feature.axis
        : undefined;
  const shownAxes: DatumAxis[] = prefs.axes ? ['X', 'Y', 'Z'] : usedAxis ? [usedAxis] : [];

  // A pattern repeats the selected feature, or else the last one it can repeat.
  const seed =
    (feature && PATTERNABLE.includes(feature.type) && active.includes(feature)
      ? feature
      : undefined) ?? [...active].reverse().find((f) => PATTERNABLE.includes(f.type));

  const add = (f: Feature) => {
    if (!run({ type: 'feature.add', feature: f }, `Add ${f.name}`)) return;
    setSelected(f.id);
    if (f.type === 'sketch') setEditing(f.id);
    // Off the toolbar button, so Enter means Done and not the same tool again.
    else propsDrawer.current?.querySelector<HTMLElement>('[data-ui-id="properties"]')?.focus();
  };
  const tools: { id: string; icon: IconName; label: string; enabled: boolean; act: () => void }[] =
    [
      {
        id: 'sketch',
        icon: 'sketch',
        label: 'Sketch',
        enabled: true,
        act: () => add(makeSketch(doc, 'XY')),
      },
      {
        id: 'extrude',
        icon: 'extrude',
        label: 'Extrude',
        enabled: !!freeSketch,
        act: () => freeSketch && add(makeExtrude(doc, freeSketch)),
      },
      {
        id: 'revolve',
        icon: 'revolve',
        label: 'Revolve',
        enabled: !!freeSketch,
        act: () => freeSketch && add(makeRevolve(doc, freeSketch)),
      },
      {
        id: 'loft',
        icon: 'loft',
        label: 'Loft',
        enabled: loftable.length >= 2,
        act: () => loftable.length >= 2 && add(makeLoft(doc, loftable)),
      },
      {
        id: 'sweep',
        icon: 'sweep',
        label: 'Sweep',
        enabled: !!sweepOutline && !!sweepPath,
        act: () => sweepOutline && sweepPath && add(makeSweep(doc, sweepOutline, sweepPath)),
      },
      {
        id: 'sheet',
        icon: 'sheet',
        label: 'Sheet metal',
        enabled: !!sheetSide,
        act: () => sheetSide && add(makeSheet(doc, sheetSide)),
      },
      {
        id: 'cut',
        icon: 'cut',
        label: 'Cut',
        enabled: !!freeSketch && hasBody,
        act: () => freeSketch && add(makeCut(doc, freeSketch)),
      },
      {
        id: 'hole',
        icon: 'hole',
        label: 'Hole',
        enabled: !!freeSketch && hasBody,
        act: () => freeSketch && add(makeHole(doc, freeSketch)),
      },
      {
        id: 'pattern',
        icon: 'pattern',
        label: 'Pattern',
        enabled: !!seed && hasBody,
        act: () => seed && add(makePattern(doc, [seed])),
      },
      {
        id: 'mirror',
        icon: 'mirror',
        label: 'Mirror',
        enabled: !!seed && hasBody,
        act: () => seed && add(makeMirror(doc, [seed])),
      },
      {
        id: 'fillet',
        icon: 'fillet',
        label: 'Fillet',
        enabled: hasBody,
        act: () => add(makeFillet(doc)),
      },
      {
        id: 'shell',
        icon: 'shell',
        label: 'Shell',
        enabled: hasBody,
        act: () => {
          const f = makeShell(doc);
          add(f);
          // A shell needs open faces, so start picking them straight away.
          setPendingPick(f.id);
        },
      },
      {
        id: 'draft',
        icon: 'draft',
        label: 'Draft',
        enabled: hasBody,
        act: () => {
          const f = makeDraft(doc);
          add(f);
          // A draft needs faces to tilt, so start picking them straight away.
          setPendingPick(f.id);
        },
      },
      {
        id: 'thread',
        icon: 'thread',
        label: 'Thread',
        enabled: hasBody,
        act: () => {
          const f = makeThread(doc);
          add(f);
          // A thread needs round faces, so start picking them straight away.
          setPendingPick(f.id);
        },
      },
      {
        id: 'bulge',
        icon: 'bulge',
        label: 'Bulge',
        enabled: hasBody,
        act: () => {
          const f = makeBulge(doc);
          add(f);
          // A bulge needs flat faces, so start picking them straight away.
          setPendingPick(f.id);
        },
      },
      {
        id: 'holePoints',
        icon: 'hole',
        label: 'Hole on points',
        enabled: hasBody,
        act: () => {
          const f = holeOnPoints(doc);
          add(f);
          // It has no sketch: the points are picked on the body straight away.
          setPendingPick(f.id);
        },
      },
      {
        id: 'offset',
        icon: 'offset',
        label: 'Offset face',
        enabled: hasBody,
        act: () => {
          const f = makeOffset(doc);
          add(f);
          // Nothing moves until faces are picked, so start picking straight away.
          setPendingPick(f.id);
        },
      },
      {
        id: 'align',
        icon: 'align',
        label: 'Align face',
        enabled: hasBody,
        act: () => {
          const f = makeAlign(doc);
          add(f);
          // Nothing moves until faces are picked, so start picking straight away.
          setPendingPick(f.id);
        },
      },
      {
        id: 'chamfer',
        icon: 'chamfer',
        label: 'Chamfer',
        enabled: hasBody,
        act: () => add(makeChamfer(doc)),
      },
    ];

  // Explain mode: hovering a tool shows what it does, for everyone but experts.
  const explainOn = prefs.experience !== 'expert';
  const [explain, setExplain] = useState<{ id: string; at: DOMRect; blocked: boolean } | null>(
    null,
  );
  const explainTimer = useRef(0);
  const explainProps = (id: string, blocked = false) =>
    explainOn && hasExplain(id)
      ? {
          onMouseEnter: (e: MouseEvent<HTMLElement>) => {
            const at = e.currentTarget.getBoundingClientRect();
            window.clearTimeout(explainTimer.current);
            explainTimer.current = window.setTimeout(() => setExplain({ id, at, blocked }), 400);
          },
          onFocus: (e: FocusEvent<HTMLElement>) =>
            setExplain({ id, at: e.currentTarget.getBoundingClientRect(), blocked }),
          onMouseLeave: () => {
            window.clearTimeout(explainTimer.current);
            setExplain(null);
          },
          onBlur: () => setExplain(null),
        }
      : { title: undefined };
  useEffect(() => () => window.clearTimeout(explainTimer.current), []);

  // Context bar: the few tools that make sense for what is selected, next to it.
  const byId = (id: string) => tools.find((t) => t.id === id)!;
  const context: typeof tools =
    edgeSel && hasBody && !editing && !picking
      ? [
          {
            ...byId('fillet'),
            label: 'Fillet edge',
            act: () => add({ ...makeFillet(doc), edges: { kind: 'names', names: [edgeSel] } }),
          },
          {
            ...byId('chamfer'),
            label: 'Chamfer edge',
            act: () => add({ ...makeChamfer(doc), edges: { kind: 'names', names: [edgeSel] } }),
          },
        ]
      : !feature || editing || picking || feature.suppressed || !active.includes(feature)
        ? []
        : feature.type === 'sketch'
          ? [
              {
                id: 'editSketch',
                icon: 'sketch',
                label: 'Edit',
                enabled: true,
                act: () => setEditing(feature.id),
              },
              { ...byId('extrude'), enabled: true, act: () => add(makeExtrude(doc, feature)) },
              { ...byId('revolve'), enabled: true, act: () => add(makeRevolve(doc, feature)) },
              ...(loftable.length >= 2 && loftable.includes(feature) ? [byId('loft')] : []),
              ...(sweepOutline && sweepPath && (feature === sweepOutline || feature === sweepPath)
                ? [byId('sweep')]
                : []),
              ...(paths.includes(feature)
                ? [{ ...byId('sheet'), enabled: true, act: () => add(makeSheet(doc, feature)) }]
                : []),
              ...(hasBody
                ? [
                    { ...byId('cut'), enabled: true, act: () => add(makeCut(doc, feature)) },
                    ...(holeCenters(feature).length
                      ? [{ ...byId('hole'), enabled: true, act: () => add(makeHole(doc, feature)) }]
                      : []),
                  ]
                : []),
            ]
          : PATTERNABLE.includes(feature.type) ||
              feature.type === 'revolve' ||
              feature.type === 'loft' ||
              feature.type === 'sweep'
            ? [
                ...(PATTERNABLE.includes(feature.type) ? [byId('pattern'), byId('mirror')] : []),
                byId('fillet'),
                byId('chamfer'),
                byId('shell'),
                byId('draft'),
                byId('thread'),
                byId('bulge'),
                byId('offset'),
                byId('align'),
                byId('holePoints'),
              ].filter((t) => t.enabled)
            : [];
  const anchor = useMemo(() => {
    if (edgeSel) {
      // An edge is named after the two faces either side of it.
      const sides = new Set(edgeSel.split('|'));
      return { faces: (n: string) => sides.has(n) };
    }
    if (!feature) return null;
    if (feature.type === 'sketch') return { sketches: true as const };
    const id = feature.id;
    // A feature's faces are named "<id>/…"; a pattern's or mirror's copies "<seed>.<id>.<n>/…".
    return { faces: (n: string) => n.startsWith(`${id}/`) || n.includes(`.${id}.`) };
  }, [feature, edgeSel]);

  // Sketch outlines to show: the selected sketch, and sketches nothing uses yet.
  const profiles = useMemo(
    () =>
      active
        .filter(
          (f): f is SketchFeature =>
            f.type === 'sketch' && !f.suppressed && (f.id === selected || !used.has(f.id)),
        )
        .flatMap(sketchOutlines),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, selected],
  );

  // Bumped to make the assembly workspace insert a part.
  const [insertKey, setInsertKey] = useState(0);
  // Bumped to open the hardware library in the assembly workspace.
  const [hardwareKey, setHardwareKey] = useState(0);
  // Bumped to open the parts list in the assembly workspace.
  const [bomKey, setBomKey] = useState(0);
  // Bumped to open Fix my assembly.
  const [fixKey, setFixKey] = useState(0);
  /** A short confirmation, such as a finished save. Clears itself. */
  const [notice, setNotice] = useState<string | null>(null);
  // Below 1000 px the side panels slide over the viewport instead of squeezing it.
  const [treeOpen, setTreeOpen] = useState(false);
  const propsDrawer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!treeOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setTreeOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [treeOpen]);
  useEffect(() => {
    if (editing) setTreeOpen(false);
  }, [editing]);

  // Autosave: restore the last session once at start, unless work has begun,
  // then keep the browser's copy current a moment after each change.
  const restored = useRef(false);
  // Set when opening a share link put the previous session aside.
  const [stashed, setStashed] = useState(false);
  const openShared = async () => {
    if (hasClassLink(location.hash)) {
      const hash = location.hash;
      history.replaceState(null, '', location.pathname + location.search);
      await Promise.resolve();
      try {
        const pack = readClassLink(hash);
        joinClass(pack);
        setSkillsOpen('challenges');
        setNotice(`Joined ${pack.name}`);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
      return false;
    }
    if (!hasSharedPart(location.hash)) return false;
    const hash = location.hash;
    history.replaceState(null, '', location.pathname + location.search);
    // Wait a tick so the document's own "clear stale errors" effect runs first.
    await Promise.resolve();
    try {
      const shared = readSharedPart(hash);
      if (await stashAutosave()) setStashed(true);
      restored.current = true;
      open(shared);
      fileHandle.current = null;
      setOnDisk(false);
      setSelected(null);
      setFitKey((k) => k + 1);
      setNotice('Opened a shared part');
    } catch (e) {
      // Keep the last session open behind the message.
      if (!restored.current) restore(await readAutosave());
      setError(e instanceof Error ? e.message : String(e));
    }
    return true;
  };
  useEffect(() => {
    const onHash = () => void openShared();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => startSession(), []);
  useEffect(() => {
    void openShared().then((shared) => {
      if (shared) return;
      void readStart().then((start) => {
        if (start.kind === 'restore') return restore(start.file, start.build);
        if (start.kind === 'offer' && !restored.current && !bus.doc.part.features.length)
          setRecover({ list: start.list, crashed: true });
        restored.current = true;
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const restore = (file: Awaited<ReturnType<typeof readAutosave>>, build?: BuildLink) => {
    if (restored.current) return;
    restored.current = true;
    if (!file || bus.doc.part.features.length) return;
    if (!file.doc.part.features.length && !file.doc.assembly?.components.length) return;
    open(file.doc);
    // It may hold edits the account doesn't have yet, so it is saved again.
    if (accounts && build) sync.attach(build, file.doc, false);
    setFitKey((k) => k + 1);
    setNotice('Restored your last session');
  };
  // Autosaves on offer: after a crash at start, or from the palette.
  const [recover, setRecover] = useState<{ list: SnapshotMeta[]; crashed: boolean } | null>(null);
  const recoverSnapshot = async (s: SnapshotMeta) => {
    const file = await readSnapshot(s.key);
    setRecover(null);
    if (!file) return setError('That autosave could not be read. Try an earlier one.');
    open(file.doc);
    fileHandle.current = null;
    setOnDisk(false);
    setSelected(null);
    setFitKey((k) => k + 1);
    setNotice(`Recovered ${file.doc.name}`);
  };
  const showAutosaves = async () => {
    const list = await listSnapshots();
    if (!list.length) return setNotice('No autosaves yet');
    setRecover({ list, crashed: false });
  };
  const reopenStash = async () => {
    const file = await readStash();
    setStashed(false);
    if (!file) return;
    open(file.doc);
    fileHandle.current = null;
    setOnDisk(false);
    setSelected(null);
    setFitKey((k) => k + 1);
    setNotice('Reopened your last session');
    void clearStash();
  };
  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(shareLink(doc, location.href));
      setNotice('Link copied. Anyone with it can open this part.');
    } catch {
      setError('Could not copy the link. Allow clipboard access and try again.');
    }
  };
  useEffect(() => {
    // Inside a part of an assembly, the assembly's last autosave stands.
    if (!restored.current || editingIn) return;
    const t = setTimeout(
      () => void writeAutosave(doc, bus.history, synced.link).catch(() => {}),
      400,
    );
    return () => clearTimeout(t);
  }, [doc, bus, editingIn, synced.link]);
  // Inside a part of an assembly, the document is only that part, so saving waits.
  useEffect(() => sync.update(editingIn ? null : doc), [sync, doc, editingIn]);
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void sync.flush();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [sync]);
  const closeBuilds = useCallback(() => setBuildsOpen(false), []);
  const [signInProblem, setSignInProblem] = useState<string | null>(null);
  // Back from signing in on a phone: show how it went, with saved builds at hand.
  useEffect(() => {
    const result = signInResult(location.search);
    if (!accounts || !result) return;
    history.replaceState(null, '', location.pathname + location.hash);
    setSignInProblem(result.problem);
    setBuildsOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** Signs in from this tab, keeping the open part in this browser to come back to. */
  const signInHere = async () => {
    await writeAutosave(doc, bus.history, synced.link);
    leaving.current = true;
    location.href = SIGN_IN_AND_RETURN;
  };
  const saveBuild = async () => {
    await sync.saveNew(doc);
    setNotice(`Saved ${doc.name} to your account`);
  };
  const openBuild = async (id: string) => {
    if (editingIn) throw new Error('Finish editing the part first: press Done.');
    // Keep the open build's last edits before leaving it.
    await sync.flush();
    const build = await buildsApi.open(id);
    open(build.doc, build.link);
    fileHandle.current = null;
    setOnDisk(false);
    setSelected(null);
    setEditing(null);
    setFitKey((k) => k + 1);
    setBuildsOpen(false);
    setNotice(`Opened ${build.doc.name}`);
  };
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(t);
  }, [notice]);
  // Where this part lives on disk, once saved or opened, so Ctrl+S writes back.
  const fileHandle = useRef<FileHandle | null>(null);
  const save = async (as = false) => {
    // Saving from inside a part saves the whole assembly with the edit in it.
    if (editingIn) {
      finishEdit(true);
      setTimeout(() => void keys.current.save(as));
      return;
    }
    try {
      const copy = as && onDisk;
      const r = await saveDocument(doc, bus.history, as ? null : fileHandle.current);
      if (!r) return;
      setNotice(copy ? `Saved a copy as ${r.name}` : `Saved ${r.name}`);
      // A copy leaves later saves going to the part's own file.
      if (copy) return;
      fileHandle.current = r.handle;
      setSavedDoc(doc);
      setOnDisk(true);
    } catch (e) {
      setError(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  /** Saves the part's opposite hand as a new part; this part stays as it is. */
  const saveMirrored = async () => {
    try {
      const r = await saveDocument(mirroredPart(doc), [], null);
      if (r) setNotice(`Saved ${r.name}`);
    } catch (e) {
      setError(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  /** Steps into one part of the assembly to change its features. */
  const editPart = (componentId: Id) => {
    const comp = doc.assembly?.components.find((c) => c.id === componentId);
    if (!comp || editingIn) return;
    const outside = bus.snapshot();
    const { assembly: _assembly, branches: _branches, ...rest } = doc;
    // The assembly stays linked to its account build; see sync.update above.
    sync.update(null);
    show({ ...rest, name: comp.name, part: comp.part });
    setEditingIn({
      outside,
      component: comp.id,
      name: comp.name,
      assembly: doc.name,
      start: comp.part,
    });
    setSelected(null);
    setEditing(null);
    setFitKey((k) => k + 1);
  };
  /** Back to the assembly; keeping the change makes it one undo step there. */
  const finishEdit = (keep: boolean) => {
    if (!editingIn) return;
    const part = doc.part;
    restoreBus(editingIn.outside);
    setEditingIn(null);
    setSelected(null);
    setEditing(null);
    if (keep && part !== editingIn.start)
      run({ type: 'component.update', id: editingIn.component, part }, `Edit ${editingIn.name}`);
  };
  /** A new assembly holding this part, fixed in place, so more parts can be mated to it. */
  const startAssembly = () => {
    const next = createAssembly(`${doc.name} assembly`);
    const component = { id: newId(), name: doc.name, part: doc.part };
    next.assembly!.components.push(component);
    next.assembly!.instances.push({
      id: newId(),
      name: `${doc.name} 1`,
      component: component.id,
      placement: IDENTITY,
      fixed: true,
    });
    open(next);
    fileHandle.current = null;
    setOnDisk(false);
    setSelected(null);
    setFitKey((k) => k + 1);
    setNotice('Made an assembly. Insert parts to mate them.');
  };
  const openFile = async () => {
    if (editingIn) {
      setError('Finish editing the part first: press Done.');
      return;
    }
    try {
      const file = await pickDocument();
      if (!file) return;
      open(file.doc);
      fileHandle.current = file.handle;
      setSavedDoc(file.doc);
      setOnDisk(true);
      setSelected(null);
      setFitKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  /** Reads a DXF into a new sketch on the top plane. */
  const importDxfFile = async (given?: File) => {
    if (editingIn) {
      setError('Finish editing the part first: press Done.');
      return;
    }
    try {
      if (doc.assembly) throw new Error('DXF goes into a part. Open or make a part first.');
      const file = given ?? (await pickFile(EXPORT_TYPES.dxf));
      if (!file) return;
      const r = importDxf(await file.text());
      const name = file.name.replace(/\.dxf$/i, '') || 'DXF';
      add({ ...makeSketch(doc, 'XY'), name, sketch: r.sketch });
      const count = [
        r.lines && `${r.lines} line${r.lines === 1 ? '' : 's'}`,
        r.arcs && `${r.arcs} arc${r.arcs === 1 ? '' : 's'}`,
        r.circles && `${r.circles} circle${r.circles === 1 ? '' : 's'}`,
      ].filter(Boolean);
      const left = Object.entries(r.skipped).map(([t, n]) => `${n} ${t.toLowerCase()}`);
      setNotice(
        [
          `Imported ${count.join(', ')}.`,
          r.merged > 0 && `Joined ${r.merged} short pieces.`,
          left.length > 0 && `Left out ${left.join(', ')}.`,
        ]
          .filter(Boolean)
          .join(' '),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  /** Reads a STEP file in as a base body, kept in the part. */
  const importStepFile = async (given?: File) => {
    if (editingIn) {
      setError('Finish editing the part first: press Done.');
      return;
    }
    try {
      if (doc.assembly) throw new Error('STEP goes into a part. Open or make a part first.');
      const file = given ?? (await pickFile(EXPORT_TYPES.step));
      if (!file) return;
      if (file.size > 50 * 1024 * 1024)
        throw new Error(`${file.name} is over 50 MB. Simplify it, or import its parts one by one.`);
      const f = importStep(doc, file.name, await file.text());
      if (!run({ type: 'feature.add', feature: f }, `Import ${file.name}`)) return;
      setSelected(f.id);
      setFitKey((k) => k + 1);
      setNotice(`Imported ${f.name}. On its side? Change Up.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  /** Selects the first broken feature and tries repairs for it. */
  const fixModel = async () => {
    if (!result?.failed || result.doc !== doc) return;
    const at = doc;
    const failed = result.failed;
    setSelected(failed);
    setRepairs({ doc: at, feature: failed, list: 'loading' });
    try {
      const list = await findRepairs(at, rebuilder, result);
      setRepairs((r) => (r?.doc === at ? { doc: at, feature: failed, list } : r));
    } catch (e) {
      setRepairs(null);
      setError(`Could not try fixes: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const branchName = (id: string) => branchesOf(doc).list.find((x) => x.id === id)?.name ?? id;
  const newBranch = (name: string) => {
    if (run(createBranch(doc, newId(), name), `New branch ${name}`))
      setNotice(`On branch ${name}. Main stays as it was.`);
  };
  const mergeIn = (id: string) => {
    const { command, result } = mergeBranch(doc, id);
    const from = branchName(id);
    if (!result.changes && !result.conflicts.length) {
      setNotice(`Nothing new on ${from}`);
      return;
    }
    if (!run(command, `Merge ${from}`)) return;
    setNotice(
      result.conflicts.length
        ? `Merged ${from}. Kept this branch's ${result.conflicts.map((c) => c.name).join(', ')}, changed on both.`
        : `Merged ${from}: ${result.changes} ${result.changes === 1 ? 'change' : 'changes'}`,
    );
  };

  /** Starts a challenge, checked against the open part. */
  const startChallenge = (c: Challenge) => {
    setSkillsOpen(false);
    setCourseId(null);
    setActiveId(c.id);
    setNotice(`Challenge: ${c.brief}`);
  };

  /** Starts a course on a fresh part, unless that would throw away work. */
  const startCourse = (c: Course) => {
    setSkillsOpen(false);
    if (editingIn) {
      setError('Finish editing the part first: press Done.');
      return;
    }
    if (unsaved && (doc.assembly || doc.part.features.length)) {
      setError(`Save or close this part first, then start ${c.name}.`);
      return;
    }
    setActiveId(null);
    setCourseId(c.id);
    lastCourseAt.current = 0;
    setExported(false);
    const next = createDocument(c.name);
    open(next);
    setSavedDoc(next);
    fileHandle.current = null;
    setOnDisk(false);
    setSelected(null);
    setFitKey((k) => k + 1);
    setNotice(`Started ${c.name}`);
  };

  /** Starts the tool for a skill, or says what it needs first. */
  const trySkill = (s: Skill) => {
    setSkillsOpen(false);
    const t = tools.find((x) => x.id === s.feature);
    if (!t) return;
    if (t.enabled) t.act();
    else
      setNotice(
        s.feature === 'sketch' ? 'Pick a plane to sketch on' : `${s.name} needs a solid first`,
      );
  };

  const exportAs = async (format: 'step' | 'stl' | '3mf') => {
    setExportOpen(false);
    exportTrigger();
    if (!result?.body) return;
    setExporting(true);
    try {
      // 3MF is made from the service's STL, so both share one tessellation.
      const r = await geometry.request({
        op: 'export',
        shape: result.body.shape,
        format: format === '3mf' ? 'stl' : format,
      });
      const name = `${safeName(doc.name)}.${format}`;
      const [data, mime] =
        format === '3mf' ? [stlTo3mf(r.data, doc.name), THREEMF_MIME] : [r.data, r.mimeType];
      const saved = await saveFile(data, name, mime, EXPORT_TYPES[format]);
      if (saved) {
        setNotice(`Exported ${saved.name}`);
        learn(['export']);
        setExported(true);
      }
    } catch (e) {
      setError(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExporting(false);
      exportTrigger();
    }
  };

  /** Every variant in one zip, each file named after its variant. */
  const exportVariants = async (format: 'step' | 'stl' | '3mf') => {
    setExportOpen(false);
    const names = (doc.part.variants ?? []).map((v) => v.name);
    if (!names.length) return;
    setExporting(true);
    const made: string[] = [];
    try {
      const solver = await getSolver();
      const files: { name: string; data: Uint8Array | string }[] = [];
      for (const v of names) {
        const r = await rebuilder.rebuild(variantDocument(doc, v, solver));
        if (!r.body || r.failed) throw new Error(`${v} doesn't build. Switch to it to see why.`);
        const out = await geometry.request({
          op: 'export',
          shape: r.body.shape,
          format: format === '3mf' ? 'stl' : format,
        });
        const title = `${doc.name} ${v}`;
        files.push({
          name: `${safeName(title)}.${format}`,
          data: format === '3mf' ? stlTo3mf(out.data, title) : out.data,
        });
        made.push(v);
      }
      const saved = await saveFile(
        zipFiles(files),
        `${safeName(doc.name)} ${format.toUpperCase()}.zip`,
        'application/zip',
        EXPORT_TYPES.zip,
      );
      if (saved) {
        setNotice(`Exported ${made.length} variants to ${saved.name}`);
        learn(['export']);
        setExported(true);
      }
    } catch (e) {
      setError(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExporting(false);
    }
  };

  const keys = useRef({ save, openFile });
  keys.current = { save, openFile };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) bus.redo();
        else bus.undo();
      } else if (mod && e.key.toLowerCase() === 'y' && !typing) {
        e.preventDefault();
        bus.redo();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        const as = e.shiftKey;
        // A name still being typed is part of what gets saved.
        if (e.target instanceof HTMLInputElement && e.target.dataset.uiId === 'header.docname') {
          e.target.blur();
          setTimeout(() => void keys.current.save(as));
        } else void keys.current.save(as);
      } else if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void keys.current.openFile();
      } else if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [bus]);

  const canInstall = useCanInstall();
  const paletteActions = (): PaletteAction[] => {
    const needsSolid = hasBody ? undefined : 'Make a solid first';
    const planes = [
      ['top', 'XY', 'Top'],
      ['front', 'XZ', 'Front'],
      ['right', 'YZ', 'Right'],
    ] as const;
    const list: PaletteAction[] = [
      ...planes.map(([id, plane, label]) => ({
        id: `create.sketch.${id}`,
        title: `New sketch on ${label}`,
        group: 'Create' as const,
        keywords: ['draw', 'plane', plane, 'rectangle', 'circle', 'line'],
        run: () => add(makeSketch(doc, plane)),
      })),
      {
        id: 'create.import.step',
        title: 'Import STEP as a base body',
        group: 'Create' as const,
        keywords: ['step', 'stp', 'import', 'open', 'model', 'solid', 'file', 'base'],
        disabledReason: doc.assembly ? 'Open a part first' : undefined,
        run: () => void importStepFile(),
      },
      {
        id: 'create.sketch.dxf',
        title: 'Import DXF into a sketch',
        group: 'Create' as const,
        keywords: ['dxf', 'import', 'laser', 'outline', 'drawing', 'autocad', '2d', 'file'],
        disabledReason: doc.assembly ? 'Open a part first' : undefined,
        run: () => void importDxfFile(),
      },
      // Every toolbar tool, so the palette never falls behind the toolbar.
      ...tools
        .filter((t) => t.id !== 'sketch')
        .map((t) => {
          const k = TOOL_KEYWORDS[t.id];
          return {
            id: `create.${t.id}`,
            title: t.id === 'extrude' && freeSketch ? `Extrude ${freeSketch.name}` : t.label,
            group: 'Create' as const,
            keywords: k?.words,
            disabledReason: t.enabled
              ? undefined
              : k?.needs === 'sketch' && !freeSketch
                ? 'Draw a sketch first'
                : k?.needs === 'feature' && !seed
                  ? 'Add a feature to repeat first'
                  : needsSolid,
            run: t.act,
          };
        }),
      {
        id: 'edit.undo',
        title: bus.undoLabel ? `Undo ${bus.undoLabel}` : 'Undo',
        group: 'Edit',
        shortcut: 'Ctrl+Z',
        disabledReason: bus.canUndo ? undefined : 'Nothing to undo',
        run: () => bus.undo(),
      },
      {
        id: 'edit.redo',
        title: bus.redoLabel ? `Redo ${bus.redoLabel}` : 'Redo',
        group: 'Edit',
        shortcut: 'Ctrl+Shift+Z',
        disabledReason: bus.canRedo ? undefined : 'Nothing to redo',
        run: () => bus.redo(),
      },
    ];
    if (feature) {
      const f = feature;
      list.push(
        {
          id: 'edit.feature.edit',
          title: f.type === 'sketch' ? `Edit ${f.name}` : `Change ${f.name}`,
          group: 'Edit',
          keywords: ['selected', 'modify', 'open'],
          run: () => {
            setSelected(f.id);
            if (f.type === 'sketch') setEditing(f.id);
          },
        },
        {
          id: 'edit.feature.suppress',
          title: `${f.suppressed ? 'Unsuppress' : 'Suppress'} ${f.name}`,
          group: 'Edit',
          keywords: ['selected', 'hide', 'show', 'disable', 'enable', 'skip'],
          run: () => run({ type: 'feature.suppress', id: f.id, suppressed: !f.suppressed }),
        },
        {
          id: 'edit.feature.delete',
          title: `Delete ${f.name}`,
          group: 'Edit',
          keywords: ['selected', 'remove'],
          run: () => run({ type: 'feature.remove', id: f.id }),
        },
      );
    }
    if (part.rollback !== null)
      list.push({
        id: 'edit.rollback.end',
        title: 'Move rollback bar to the end',
        group: 'Edit',
        keywords: ['roll forward', 'all features', 'history'],
        run: () => run({ type: 'part.rollback', position: null }),
      });
    list.push(
      {
        id: 'edit.rename',
        title: 'Rename document',
        group: 'Edit',
        keywords: ['name', 'title'],
        run: () =>
          requestAnimationFrame(() =>
            document.querySelector<HTMLInputElement>('[data-ui-id="header.docname"]')?.select(),
          ),
      },
      {
        id: 'file.open',
        title: 'Open file',
        group: 'File',
        shortcut: 'Ctrl+O',
        keywords: ['load', 'spcad'],
        run: () => void openFile(),
      },
      {
        id: 'file.save',
        title: 'Save',
        group: 'File',
        shortcut: 'Ctrl+S',
        keywords: ['download', 'spcad', 'keep'],
        run: () => void save(),
      },
      ...(!doc.assembly && hasBody
        ? [
            {
              id: 'file.mirrorPart',
              title: 'Save a mirrored copy',
              group: 'File' as const,
              keywords: ['mirror part', 'opposite hand', 'left', 'right', 'handed', 'flip'],
              run: () => void saveMirrored(),
            },
          ]
        : []),
      ...(doc.assembly
        ? [
            {
              id: 'assembly.insert',
              title: 'Insert part',
              group: 'Create' as const,
              keywords: ['add', 'component', 'assembly', 'part', 'file'],
              run: () => setInsertKey((k) => k + 1),
            },
            {
              id: 'assembly.hardware',
              title: 'Insert hardware',
              group: 'Create' as const,
              keywords: ['bolt', 'screw', 'nut', 'washer', 'fastener', 'library', 'iso', 'metric'],
              run: () => setHardwareKey((k) => k + 1),
            },
            {
              id: 'assembly.bom',
              title: 'Parts list',
              group: 'Edit' as const,
              keywords: [
                'bom',
                'bill of materials',
                'part number',
                'material',
                'csv',
                'properties',
              ],
              run: () => setBomKey((k) => k + 1),
            },
            {
              id: 'assembly.fix',
              title: 'Fix my assembly',
              group: 'Edit' as const,
              keywords: ['repair', 'broken', 'mate', 'error', 'red', 'doctor', 'heal'],
              run: () => setFixKey((k) => k + 1),
            },
          ]
        : editingIn
          ? [
              {
                id: 'editpart.done',
                title: `Done editing ${editingIn.name}`,
                group: 'File' as const,
                keywords: ['assembly', 'back', 'finish', 'return'],
                run: () => finishEdit(true),
              },
            ]
          : [
              {
                id: 'file.assembly',
                title: 'Make an assembly from this part',
                group: 'File' as const,
                keywords: ['assembly', 'assemble', 'mate', 'parts', 'combine', 'join'],
                disabledReason: hasBody ? undefined : 'Make a solid first',
                run: () => startAssembly(),
              },
            ]),
      {
        id: 'file.share',
        title: 'Copy share link',
        group: 'File',
        keywords: ['send', 'url', 'link', 'collaborate'],
        disabledReason: !canShare()
          ? 'Share links work in the browser app'
          : doc.part.features.length
            ? undefined
            : 'Add a feature first',
        run: () => void copyShareLink(),
      },
      {
        id: 'view.measure',
        title: measuring ? 'Stop measuring' : 'Measure',
        group: 'View',
        keywords: ['distance', 'ruler', 'angle', 'thickness', 'wall', 'gap', 'size', 'length'],
        disabledReason: hasBody ? undefined : 'Make a solid first',
        run: () => setMeasuring((m) => !m),
      },
      ...(pins.length
        ? [
            {
              id: 'view.unpin',
              title: 'Clear pinned measurements',
              group: 'View' as const,
              keywords: ['measure', 'remove', 'dimensions'],
              run: () => setPins([]),
            },
          ]
        : []),
      ...(accounts
        ? [
            {
              id: 'file.builds',
              title: 'My saved builds',
              group: 'File' as const,
              keywords: ['account', 'cloud', 'online', 'save', 'sign in', 'github', 'open'],
              run: () => setBuildsOpen(true),
            },
          ]
        : []),
      {
        id: 'file.recover',
        title: 'Recover an earlier autosave',
        group: 'File',
        keywords: ['crash', 'restore', 'lost', 'undo', 'backup', 'autosave', 'previous'],
        run: () => void showAutosaves(),
      },
      ...(stashed
        ? [
            {
              id: 'file.reopen',
              title: 'Reopen my last session',
              group: 'File' as const,
              keywords: ['restore', 'previous', 'back', 'autosave'],
              run: () => void reopenStash(),
            },
          ]
        : []),
      ...(doc.assembly
        ? []
        : [
            {
              id: 'branch.new',
              title: 'New branch',
              group: 'Edit' as const,
              keywords: ['branch', 'version', 'try', 'idea', 'fork', 'variant'],
              run: () =>
                newBranch(
                  (() => {
                    for (let i = 1; ; i++)
                      if (!branchesOf(doc).list.some((x) => x.name === `Idea ${i}`))
                        return `Idea ${i}`;
                  })(),
                ),
            },
          ]),
      {
        id: 'learn.skills',
        title: 'Skills',
        group: 'View',
        keywords: ['learn', 'skill tree', 'progress', 'badges', 'lessons', 'what next'],
        run: () => setSkillsOpen('skills'),
      },
      {
        id: 'learn.classroom',
        title: 'Classroom',
        group: 'View',
        keywords: ['class', 'teacher', 'student', 'school', 'mark', 'grade', 'join', 'homework'],
        run: () => setClassroomOpen(true),
      },
      {
        id: 'analysis.strength',
        title: 'Check strength',
        group: 'View',
        keywords: ['fea', 'stress', 'strength', 'load', 'break', 'simulation', 'force', 'bend'],
        run: () => (
          setTutorOpen(false),
          setCncOpen(false),
          setSplitOpen(false),
          setMakeOpen(false),
          setCoeditOpen(false),
          setStrengthOpen(true)
        ),
      },
      {
        id: 'learn.tutor',
        title: 'Ask the tutor',
        group: 'View',
        keywords: ['help', 'hint', 'stuck', 'ai', 'claude', 'question', 'teacher', 'explain'],
        run: () => (
          setStrengthOpen(false),
          setCncOpen(false),
          setSplitOpen(false),
          setMakeOpen(false),
          setCoeditOpen(false),
          setTutorOpen(true)
        ),
      },
      {
        id: 'file.coedit',
        title: 'Co-edit with others',
        group: 'File',
        keywords: [
          'collaborate',
          'together',
          'share',
          'live',
          'multiplayer',
          'team',
          'class',
          'relay',
        ],
        run: () => openCoedit(),
      },
      {
        id: 'plugins.open',
        title: 'Plugins',
        group: 'View',
        keywords: ['plugin', 'add-on', 'extension', 'install', 'script', 'marketplace'],
        run: () => setPluginsOpen('list'),
      },
      ...plugins.flatMap((p) =>
        p.info.actions.map((a) => ({
          id: `plugin:${p.info.name}:${a.id}`,
          title: a.title,
          group: 'Create' as const,
          keywords: ['plugin', p.info.name],
          run: () => setPluginsOpen({ plugin: p, action: a }),
        })),
      ),
      ...COURSES.map((c) => ({
        id: `learn.${c.id}`,
        title: `Course: ${c.name}`,
        group: 'View' as const,
        keywords: ['learn', 'course', 'project', 'lesson', 'tutorial', 'guided', c.name],
        run: () => startCourse(c),
      })),
      ...(part.variants ?? [])
        .filter((v) => v.name !== part.variant)
        .map((v) => ({
          id: `variant.use:${v.name}`,
          title: `Variant: ${v.name}`,
          group: 'View' as const,
          keywords: ['variant', 'size', 'configuration', 'version', 'switch'],
          run: () => run(switchVariant(part, v.name), `Switch to ${v.name}`),
        })),
      {
        id: 'learn.challenges',
        title: 'Challenges',
        group: 'View',
        keywords: ['learn', 'practice', 'exercise', 'task', 'goal', 'game'],
        run: () => setSkillsOpen('challenges'),
      },
      {
        id: 'part.fix',
        title: 'Fix my model',
        group: 'Edit',
        keywords: ['repair', 'error', 'broken', 'help', 'doctor', 'heal', 'red'],
        disabledReason: result?.failed ? undefined : 'Nothing is broken',
        run: () => void fixModel(),
      },
      {
        id: 'file.export.step',
        title: 'Export STEP',
        group: 'File',
        keywords: ['download', 'cad', 'stp'],
        disabledReason: needsSolid,
        run: () => void exportAs('step'),
      },
      {
        id: 'file.export.stl',
        title: 'Export STL',
        group: 'File',
        keywords: ['download', '3d print', 'printing', 'mesh', 'slicer'],
        disabledReason: needsSolid,
        run: () => void exportAs('stl'),
      },
      {
        id: 'file.export.3mf',
        title: 'Export 3MF',
        group: 'File',
        keywords: ['download', '3d print', 'printing', 'slicer'],
        disabledReason: needsSolid,
        run: () => void exportAs('3mf'),
      },
      ...(['step', 'stl', '3mf'] as const).map((f) => ({
        id: `file.export.variants.${f}`,
        title: `Export every variant as ${f.toUpperCase()}`,
        group: 'File' as const,
        keywords: ['all', 'batch', 'variants', 'sizes', 'zip', 'download'],
        disabledReason: (part.variants?.length ?? 0) > 1 ? needsSolid : 'Make two variants first',
        run: () => void exportVariants(f),
      })),
      {
        id: 'analysis.make',
        title: 'Can I make this?',
        group: 'View',
        keywords: [
          'manufacture',
          'dfm',
          'printable',
          '3d print',
          'cnc',
          'mill',
          'thin wall',
          'overhang',
          'check',
        ],
        disabledReason: hasBody ? undefined : 'Make a solid first',
        run: openMake,
      },
      {
        id: 'file.export.split',
        title: 'Split for printing',
        group: 'File',
        keywords: [
          '3d print',
          'too big',
          'printer',
          'bed',
          'build volume',
          'cut',
          'pieces',
          'pegs',
          'connectors',
        ],
        disabledReason: needsSolid,
        run: () => openSplit(),
      },
      {
        id: 'file.export.gcode',
        title: 'Make CNC toolpaths',
        group: 'File',
        keywords: ['cnc', 'gcode', 'g-code', 'router', 'mill', 'cam', 'toolpath', 'machining'],
        disabledReason: needsSolid,
        run: () => openCnc(),
      },
      {
        id: 'file.render',
        title: 'Render a picture',
        group: 'File',
        keywords: ['render', 'image', 'png', 'photo', 'picture', 'share', 'screenshot', 'material'],
        disabledReason: needsSolid,
        run: () => setRenderOpen(true),
      },
      {
        id: 'file.drawing',
        title: doc.drawing ? 'Open the drawing' : 'Make a drawing',
        group: 'File',
        keywords: ['2d', 'drawing', 'pdf', 'dxf', 'print', 'blueprint', 'views', 'sheet', 'laser'],
        disabledReason: canDraw ? undefined : doc.assembly ? 'Insert a part first' : needsSolid,
        run: () => setDrawingOpen(true),
      },
      ...(canInstall
        ? [
            {
              id: 'file.install',
              title: 'Install app',
              group: 'File' as const,
              keywords: ['offline', 'desktop', 'pwa', 'add to home screen'],
              run: () => void install(),
            },
          ]
        : []),
      {
        id: 'view.fit',
        title: 'Zoom to fit',
        group: 'View',
        keywords: ['camera', 'center', 'frame', 'reset view'],
        run: () => setFitKey((k) => k + 1),
      },
      {
        id: 'view.theme',
        title: prefs.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode',
        group: 'View',
        keywords: ['theme', 'colors', 'night', 'day'],
        run: () => onPrefs({ theme: prefs.theme === 'dark' ? 'light' : 'dark' }),
      },
      {
        id: 'view.axes',
        title: prefs.axes ? 'Hide the X, Y and Z axes' : 'Show the X, Y and Z axes',
        group: 'View',
        keywords: ['datum', 'axis', 'origin', 'revolve round', 'pattern round'],
        run: () => onPrefs({ axes: !prefs.axes }),
      },
      {
        id: 'view.settings',
        title: 'Experience settings',
        group: 'View',
        keywords: ['preferences', 'mouse', 'beginner', 'expert', 'level'],
        run: onReopenWelcome,
      },
      ...part.features.map((f) => ({
        id: `go.${f.id}`,
        title: f.name,
        group: 'Go to' as const,
        keywords: ['select', 'feature', f.type],
        run: () => setSelected(f.id),
      })),
    );
    return list;
  };

  const startPicking = async (f: Feature) => {
    const points = f.type === 'hole' && f.at;
    if (!usesEdges(f) && !usesFaces(f) && !points) return;
    const kind = points ? 'points' : usesFaces(f) ? 'faces' : 'edges';
    const before = result?.before.get(f.id);
    if (!before) {
      setError(`There is no solid to pick ${kind} on yet.`);
      return;
    }
    const picked = new Set(
      f.type === 'hole'
        ? (f.at?.points ?? []).map(pointKey)
        : usesFaces(f)
          ? f.faces
          : usesEdges(f) && f.edges.kind === 'names'
            ? f.edges.names
            : [],
    );
    setPicking({ id: f.id, kind, picked, mesh: null });
    const mesh = await rebuilder.mesh(before);
    setPicking((p) => (p?.id === f.id ? { ...p, mesh } : p));
  };
  /** A feature to start picking for once its rebuild is in. */
  const [pendingPick, setPendingPick] = useState<Id | null>(null);
  useEffect(() => {
    if (!pendingPick || result?.doc !== doc) return;
    const f = part.features.find((x) => x.id === pendingPick);
    setPendingPick(null);
    if (f) void startPicking(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPick, result, doc]);
  const finishPicking = () => {
    const f = part.features.find((x) => x.id === picking?.id);
    if (f && picking?.picked.size)
      run(
        {
          type: 'feature.update',
          id: f.id,
          params:
            picking.kind === 'points' && f.type === 'hole'
              ? {
                  at: {
                    plane: f.at?.plane ?? 'XY',
                    points: [...picking.picked].flatMap((k) => parsePointKey(k) ?? []),
                  },
                }
              : picking.kind === 'faces'
                ? { faces: [...picking.picked] }
                : { edges: { kind: 'names', names: [...picking.picked] } },
        },
        `Edit ${f.name}`,
      );
    setPicking(null);
  };
  useEffect(() => {
    if (picking && picking.id !== selected && !picking.id.startsWith('strength:')) setPicking(null);
  }, [picking, selected]);
  const bodyList = useMemo(() => result?.bodies ?? [], [result]);
  // The body as shown: without the faces of hidden bodies.
  const shownMesh = useMemo(() => {
    const m = result?.body?.mesh;
    if (!m) return null;
    const off = bodyList.filter((b) => hiddenBodies.has(b.id)).flatMap((b) => b.faces);
    return hideFaces(m, new Set(off));
  }, [result, bodyList, hiddenBodies]);
  const saveBody = async (id: string) => {
    try {
      const r = await saveDocument(bodyAsPart(doc, bodyList, id), [], null);
      if (r) setNotice(`Saved ${r.name}`);
    } catch (e) {
      setError(`Could not save: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  // A new body makes the last strength result stale.
  const bodyMesh = result?.body?.mesh ?? null;
  useEffect(() => {
    cancelFea();
    setFea({ running: false, result: null, error: null });
  }, [bodyMesh]);
  // "Can I make this?" reads the built body; it reruns when the body or rules change.
  const findings = useMemo(
    () =>
      makeOpen && bodyMesh
        ? checkMakeable(bodyMesh, part, makeRules.process, {
            print: makeRules.print,
            cnc: makeRules.cnc,
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [makeOpen, bodyMesh, makeRules],
  );
  const makeTint = useMemo(
    () => (findings && bodyMesh ? findingColors(bodyMesh, findings, makeChosen) : null),
    [findings, bodyMesh, makeChosen],
  );
  const pickStrength = (which: 'fixed' | 'loaded') => {
    if (!bodyMesh) {
      setError('There is no solid to check yet.');
      return;
    }
    setSelected(null);
    setPicking({
      id: `strength:${which}`,
      kind: 'faces',
      picked: new Set(strength[which]),
      mesh: bodyMesh,
    });
  };
  const doneStrengthPick = () => {
    if (!picking?.id.startsWith('strength:')) return;
    const which = picking.id.slice('strength:'.length) as 'fixed' | 'loaded';
    setStrength((s) => ({ ...s, [which]: [...picking.picked] }));
    setPicking(null);
  };
  const checkStrength = async () => {
    if (!bodyMesh) return;
    setFea({ running: true, result: null, error: null });
    const d = DIRECTIONS[strength.direction].v;
    try {
      const r = await runFea({
        mesh: bodyMesh,
        fixed: strength.fixed,
        loaded: strength.loaded,
        force: [d[0] * strength.force, d[1] * strength.force, d[2] * strength.force],
        material: strength.material,
      });
      setFea({ running: false, result: r, error: null });
    } catch (e) {
      setFea({
        running: false,
        result: null,
        error:
          e instanceof FeaError
            ? { message: e.message, hint: e.hint }
            : { message: 'The strength check stopped.', hint: String(e) },
      });
    }
  };
  const stressTint = useMemo(
    () =>
      fea.result && stressShown
        ? stressColors(fea.result.vertexStress, Math.max(fea.result.maxStress, 1e-9))
        : null,
    [fea.result, stressShown],
  );
  const openCnc = () => {
    setTutorOpen(false);
    setStrengthOpen(false);
    setSplitOpen(false);
    setMakeOpen(false);
    setCoeditOpen(false);
    setCncOpen(true);
  };
  const openCoedit = (on = true) => {
    setTutorOpen(false);
    setStrengthOpen(false);
    setCncOpen(false);
    setSplitOpen(false);
    setMakeOpen(false);
    setCoeditOpen(on);
  };
  const openSplit = () => {
    setTutorOpen(false);
    setStrengthOpen(false);
    setCncOpen(false);
    setCoeditOpen(false);
    setMakeOpen(false);
    setSplitOpen(true);
  };
  const openMake = () => {
    setTutorOpen(false);
    setStrengthOpen(false);
    setCncOpen(false);
    setCoeditOpen(false);
    setSplitOpen(false);
    setMakeChosen(null);
    setMakeOpen(true);
  };
  const printer = printers.list.find((p) => p.id === printers.active) ?? printers.list[0]!;
  // Find plans again a moment after the body, printer, pegs or stress result change.
  const stressGrid = fea.result?.cellStress ?? null;
  useEffect(() => {
    if (!splitOpen || !bodyMesh) return;
    setSplit((x) => ({ ...x, running: true }));
    let live = true;
    const t = setTimeout(() => {
      runSplit({
        mesh: bodyMesh,
        bed: printer.bed,
        stress: stressGrid,
        pegs: pegsOn ? PEG_DEFAULTS : null,
      }).then(
        (advice) => {
          if (!live) return;
          setSplit({ running: false, advice, error: null });
          setSplitPlan(0);
        },
        (e: unknown) =>
          live &&
          setSplit({
            running: false,
            advice: null,
            error:
              e instanceof SplitError
                ? { message: e.message, hint: e.hint }
                : { message: 'Finding splits stopped.', hint: String(e) },
          }),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
      cancelSplit();
    };
  }, [splitOpen, bodyMesh, printer.bed, stressGrid, pegsOn]);
  const chosenSplit = split.advice?.plans[splitPlan] ?? null;
  // The chosen plan's cut planes, a little past the part on every side.
  const bodyBox = result?.body?.measure?.bbox ?? null;
  const splitPlanes = useMemo(() => {
    if (!chosenSplit || !bodyBox) return null;
    const pad = 4;
    const lo = bodyBox.min.map((v) => v - pad);
    const hi = bodyBox.max.map((v) => v + pad);
    const out: number[] = [];
    for (const c of chosenSplit.cuts) {
      const [b, d] = [0, 1, 2].filter((x) => x !== c.axis) as [number, number];
      for (const [u, v] of [
        [lo[b]!, lo[d]!],
        [hi[b]!, lo[d]!],
        [hi[b]!, hi[d]!],
        [lo[b]!, hi[d]!],
      ]) {
        const p = [0, 0, 0];
        p[c.axis] = c.at;
        p[b] = u!;
        p[d] = v!;
        out.push(...p);
      }
    }
    return out.length ? new Float32Array(out) : null;
  }, [chosenSplit, bodyBox]);
  const exportPieces = async () => {
    if (!chosenSplit || !result?.body) return;
    setSplitExporting(true);
    try {
      const pieces = await cutPieces(geometry, result.body.shape, chosenSplit, doc.name);
      const saved = await saveFile(
        write3mfObjects(pieces, doc.name),
        `${safeName(doc.name)}-pieces.3mf`,
        THREEMF_MIME,
        EXPORT_TYPES['3mf'],
      );
      if (saved) {
        setNotice(`Exported ${pieces.length} pieces to ${saved.name}`);
        learn(['export']);
        setExported(true);
      }
    } catch (e) {
      setError(`Could not cut the pieces: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSplitExporting(false);
    }
  };
  useEffect(() => {
    try {
      localStorage.setItem(CNC_KEY, JSON.stringify(cnc));
    } catch {
      // Private mode: settings last for this visit.
    }
  }, [cnc]);
  // Remake the paths a moment after the body or a setting changes.
  useEffect(() => {
    if (!cncOpen || !bodyMesh) return;
    setCam((c) => ({ ...c, running: true }));
    let live = true;
    const t = setTimeout(() => {
      runCam(bodyMesh, cnc).then(
        (r) => live && setCam({ running: false, result: r, error: null }),
        (e: unknown) =>
          live &&
          setCam({
            running: false,
            result: null,
            error:
              e instanceof CamError
                ? { message: e.message, hint: e.hint }
                : { message: 'Making toolpaths stopped.', hint: String(e) },
          }),
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [cncOpen, bodyMesh, cnc]);
  const saveGcode = async () => {
    if (!cam.result) return;
    const saved = await saveFile(
      cam.result.gcode,
      `${safeName(doc.name)}.gcode`,
      'text/x.gcode',
      EXPORT_TYPES.gcode,
    );
    if (saved) setNotice(`Exported ${saved.name}`);
  };
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPicking(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picking]);

  const closeProperties = () => {
    setPreview(null);
    setSelected(null);
  };
  // Enter or Escape is Done for the open settings. Capture runs before menus
  // and panels close themselves, so one press never closes two things.
  const doneKey = useRef<(e: KeyboardEvent) => void>(() => {});
  doneKey.current = (e) => {
    if (!feature || editing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (measuring || tutorOpen || treeOpen) return;
    if (document.querySelector('[role="dialog"], [role="menu"]')) return;
    const t = e.target instanceof HTMLElement ? e.target : document.body;
    // Typing keeps its own Enter and Escape.
    if (t.matches('textarea, select, input:not([type="range"], [type="checkbox"])')) return;
    if (e.key === 'Enter') {
      if (t !== document.body && !t.closest('[data-ui-id="properties"]')) return;
      if (t.closest('button, a, summary')) return;
    }
    if (picking) {
      // Escape cancels the pick on its own.
      if (e.key === 'Enter' && picking.id === feature.id && picking.picked.size) finishPicking();
      return;
    }
    e.preventDefault();
    closeProperties();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => doneKey.current(e);
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Drop a selection whose feature was removed, for example by undo.
  useEffect(() => {
    if (selected && !part.features.some((f) => f.id === selected)) setSelected(null);
    if (editing && !part.features.some((f) => f.id === editing)) setEditing(null);
  }, [part, selected, editing]);
  const editingSketch = part.features.find(
    (f): f is SketchFeature => f.id === editing && f.type === 'sketch',
  );

  // First-run coach marks: one next step at a time, for brand-new learners only.
  const [coachDone, setCoachDone] = useState(() => {
    try {
      return localStorage.getItem(COACH_KEY) === '1';
    } catch {
      return false;
    }
  });
  const endCoach = useCallback(() => {
    setCoachDone(true);
    try {
      localStorage.setItem(COACH_KEY, '1');
    } catch {
      // Private mode: the tips just come back next time.
    }
  }, []);
  let coach: CoachTip | null = null;
  if (courseStep && courseHintOff !== courseStep.id) {
    coach = courseHeld
      ? { target: 'properties.done', text: DONE_HINT }
      : { target: courseStep.target(courseState!), text: courseStep.title };
  } else if (prefs.experience === 'new' && !coachDone && !courseStep) {
    coach = tourStep({
      features: part.features,
      sketching: editingSketch ?? null,
      selected: feature,
      picking: !!picking,
      status,
      canExtrude: !!freeSketch,
      hasBody,
    });
  }
  // The last tip points at Learn, so opening it finishes the tour.
  const tourOver = !!coach?.last && !!skillsOpen;
  useEffect(() => {
    if (tourOver) endCoach();
  }, [tourOver, endCoach]);

  // Leaving a sketch fades the 3D view back in instead of cutting to it.
  const [returning, setReturning] = useState(false);
  const wasEditing = useRef(false);
  const inSketch = !!editingSketch;
  useEffect(() => {
    if (wasEditing.current && !inSketch) {
      setReturning(true);
      const t = setTimeout(() => setReturning(false), 300);
      wasEditing.current = false;
      return () => clearTimeout(t);
    }
    wasEditing.current = inSketch;
  }, [inSketch]);

  const volume = result?.body?.measure.volume;
  const failedCount = status ? [...status.values()].filter((s) => s.state === 'error').length : 0;

  // Error and notice banners over the view, in either workspace.
  const overlays = (
    <>
      {(error || service === 'failed') && (
        <div
          role="alert"
          className="pop"
          style={{
            position: 'absolute',
            // Centred without a transform, which the pop animation would override.
            left: 0,
            right: 0,
            width: 'max-content',
            maxWidth: 'calc(100% - 32px)',
            margin: '0 auto',
            bottom: 20,
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--space-3)',
            padding: '10px 14px',
            borderRadius: 'var(--radius)',
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            boxShadow: '0 12px 32px rgba(22,33,58,.18)',
            fontSize: 'var(--text-md)',
          }}
        >
          <span style={{ color: 'var(--red)', display: 'flex' }}>
            <Icon name="alert" />
          </span>
          {service === 'failed' ? 'The geometry engine could not start in this browser.' : error}
          {error && (
            <button className="btn ghost" style={{ height: 28 }} onClick={() => setError(null)}>
              Dismiss
            </button>
          )}
        </div>
      )}
      {recover && (
        <RecoverBar
          list={recover.list}
          title={recover.crashed ? 'Recover unsaved work' : 'Autosaves'}
          dismissLabel={recover.crashed ? 'Start fresh' : 'Close'}
          onRecover={(s) => void recoverSnapshot(s)}
          onDismiss={() => setRecover(null)}
        />
      )}
      {notice && !error && service !== 'failed' && (
        <div
          role="status"
          data-ui-id="notice"
          className="pop"
          style={{
            position: 'absolute',
            // Centred without a transform, which the pop animation would override.
            left: 0,
            right: 0,
            width: 'max-content',
            maxWidth: 'calc(100% - 32px)',
            margin: '0 auto',
            bottom: 20,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 14px',
            borderRadius: 'var(--radius)',
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            boxShadow: '0 12px 32px rgba(22,33,58,.18)',
            fontSize: 'var(--text-md)',
          }}
        >
          <span style={{ color: 'var(--brand-strong)', display: 'flex' }}>
            <Icon name="download" />
          </span>
          {notice}
        </div>
      )}
    </>
  );

  const accountStatus = !synced.link
    ? null
    : synced.problem
      ? 'Not saved to account'
      : inAccount
        ? 'Saved to account'
        : 'Saving to account…';
  const builds: BuildsProps = {
    doc,
    sync: synced,
    disabledReason: editingIn
      ? 'Finish editing the part first'
      : doc.part.features.length || doc.assembly?.components.length
        ? undefined
        : 'Add a feature first',
    onSave: saveBuild,
    onOpen: openBuild,
    onDeleted: (id) => {
      if (synced.link?.id === id) sync.detach();
    },
    onSignOut: async () => {
      // Keep the last edits before the account can't be reached.
      await sync.flush();
      await buildsApi.signOut();
      sync.detach();
    },
  };

  if (phone && !fullEditor && !doc.assembly)
    return (
      <>
        {accounts && buildsOpen && (
          <BuildsSheet
            {...builds}
            onClose={closeBuilds}
            onSignIn={signInHere}
            problem={signInProblem}
          />
        )}
        <MobileViewer
          account={accounts ? { onBuilds: () => setBuildsOpen(true), status: accountStatus } : null}
          doc={doc}
          logo={<Logo theme={prefs.theme} size={28} />}
          viewport={
            <Viewport
              mesh={result?.body?.mesh ?? null}
              profiles={[]}
              theme={prefs.theme}
              skin={skinKey(prefs)}
              mouse={prefs.mouse}
              fitKey={fitKey}
              stale={building}
            />
          }
          measure={result?.body?.measure ?? null}
          status={result?.status ?? null}
          building={building}
          exporting={exporting}
          onOpen={() => void openFile()}
          onExport={(f) => void exportAs(f)}
          onRun={(commands, label) => run(commands, label)}
          onFit={() => setFitKey((k) => k + 1)}
          onEditor={() => setFullEditor(true)}
          message={
            error ? { text: error, bad: true } : notice ? { text: notice, bad: false } : null
          }
        />
      </>
    );

  return (
    <>
      <header
        style={{
          height: 52,
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-3)',
          padding: '0 var(--space-4)',
          background: 'var(--surface)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <Logo theme={prefs.theme} />
        <span
          style={{
            fontFamily: 'var(--font-display)',
            fontWeight: 600,
            fontSize: 17,
            letterSpacing: '-.01em',
          }}
          className="hdr-label"
        >
          SparrowCAD
        </span>
        <div style={{ width: 1, height: 24, background: 'var(--line)' }} />
        {editingIn ? (
          <div
            data-ui-id="editpart"
            style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-md)' }}
          >
            <span>
              Editing <strong>{editingIn.name}</strong>{' '}
              <span style={{ color: 'var(--muted)' }}>in {editingIn.assembly}</span>
            </span>
            <button
              className="btn cta"
              data-ui-id="editpart.done"
              title="Back to the assembly"
              onClick={() => finishEdit(true)}
            >
              Done
            </button>
            <button
              className="btn ghost"
              data-ui-id="editpart.cancel"
              title="Back to the assembly without these changes"
              onClick={() => finishEdit(false)}
            >
              Cancel
            </button>
          </div>
        ) : (
          <DocName
            name={doc.name}
            onRename={(name) => run({ type: 'document.rename', name })}
            status={accountStatus ?? (onDisk && !unsaved ? 'Saved' : 'Not saved')}
          />
        )}
        {!doc.assembly && !editingIn && (doc.branches || !isLearner(prefs.experience)) && (
          <BranchMenu
            doc={doc}
            onCreate={newBranch}
            onSwitch={(id) => {
              if (run(switchBranch(doc, id), `Switch to ${branchName(id)}`)) setSelected(null);
            }}
            onMerge={mergeIn}
            onDelete={(id) => run(deleteBranch(doc, id), `Delete branch ${branchName(id)}`)}
          />
        )}
        <div style={{ display: 'flex', gap: 2, marginLeft: 'var(--space-2)' }}>
          <button
            className="btn ghost icon"
            data-ui-id="header.undo"
            aria-label={bus.undoLabel ? `Undo ${bus.undoLabel}` : 'Undo'}
            title={bus.undoLabel ? `Undo ${bus.undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
            disabled={!bus.canUndo}
            onClick={() => bus.undo()}
          >
            <Icon name="undo" />
          </button>
          <button
            className="btn ghost icon"
            data-ui-id="header.redo"
            aria-label={bus.redoLabel ? `Redo ${bus.redoLabel}` : 'Redo'}
            title="Redo (Ctrl+Shift+Z)"
            disabled={!bus.canRedo}
            onClick={() => bus.redo()}
          >
            <Icon name="redo" />
          </button>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center' }}>
          <button
            className="btn ghost icon"
            data-ui-id="header.palette"
            aria-label="Find an action"
            title="Find an action (Ctrl+K)"
            onClick={() => setPaletteOpen(true)}
          >
            <Icon name="search" />
          </button>
          <button
            className="btn ghost"
            data-ui-id="header.open"
            onClick={openFile}
            title="Open (Ctrl+O)"
            aria-label="Open"
          >
            <Icon name="open" size={18} /> <span className="hdr-label">Open</span>
          </button>
          <button
            className="btn ghost"
            data-ui-id="header.save"
            onClick={(e) => void save(e.shiftKey)}
            title="Save (Ctrl+S) · Save a copy (Ctrl+Shift+S)"
            aria-label="Save"
          >
            <Icon name="save" /> <span className="hdr-label">Save</span>
          </button>
          <div ref={exportRef} style={{ position: 'relative' }}>
            <button
              className="btn cta"
              data-ui-id="header.export"
              disabled={!hasBody && !canDraw}
              aria-haspopup="menu"
              aria-expanded={exportOpen}
              aria-busy={exporting}
              onClick={() => !exporting && setExportOpen((o) => !o)}
            >
              {exporting ? <span className="spinner" aria-hidden /> : <Icon name="download" />}{' '}
              Export
            </button>
            {exportOpen && (
              <div
                role="menu"
                className="pop"
                style={{
                  position: 'absolute',
                  right: 0,
                  top: 42,
                  zIndex: 10,
                  width: 180,
                  padding: 6,
                  background: 'var(--surface)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--radius)',
                  boxShadow: '0 12px 32px rgba(22,33,58,.18)',
                }}
              >
                {hasBody && (
                  <>
                    <MenuItem
                      uiId="export.step"
                      onClick={() => exportAs('step')}
                      label="STEP"
                      sub="For other CAD apps"
                    />
                    <MenuItem
                      uiId="export.3mf"
                      onClick={() => exportAs('3mf')}
                      label="3MF"
                      sub="For 3D printing, in mm"
                    />
                    <MenuItem
                      uiId="export.stl"
                      onClick={() => exportAs('stl')}
                      label="STL"
                      sub="For 3D printing, any slicer"
                    />
                    {(part.variants?.length ?? 0) > 1 && (
                      <div
                        data-ui-id="export.variants"
                        style={{ padding: '8px 10px', display: 'grid', gap: 6 }}
                      >
                        <span style={{ fontWeight: 600 }}>Every variant</span>
                        <span style={{ display: 'flex', gap: 4 }}>
                          {(['step', '3mf', 'stl'] as const).map((f) => (
                            <button
                              key={f}
                              role="menuitem"
                              className="btn ghost"
                              data-ui-id={`export.variants.${f}`}
                              title={`A ${f.toUpperCase()} of each variant, in one zip`}
                              style={{ flex: 1, height: 28, border: '1px solid var(--line)' }}
                              onClick={() => void exportVariants(f)}
                            >
                              {f.toUpperCase()}
                            </button>
                          ))}
                        </span>
                      </div>
                    )}
                    <MenuItem
                      uiId="export.make"
                      onClick={() => {
                        setExportOpen(false);
                        openMake();
                      }}
                      label="Can I make this?"
                      sub="Checks for printing or CNC"
                    />
                    <MenuItem
                      uiId="export.split"
                      onClick={() => {
                        setExportOpen(false);
                        openSplit();
                      }}
                      label="Split for printing"
                      sub="Too big for your printer"
                    />
                  </>
                )}
                {hasBody && (
                  <MenuItem
                    uiId="export.gcode"
                    onClick={() => {
                      setExportOpen(false);
                      openCnc();
                    }}
                    label="CNC toolpaths"
                    sub="G-code for a router or mill"
                  />
                )}
                <MenuItem
                  uiId="export.drawing"
                  onClick={() => {
                    setExportOpen(false);
                    setDrawingOpen(true);
                  }}
                  label="Drawing"
                  sub="2D views as PDF or DXF"
                />
                {hasBody && !doc.assembly && (
                  <MenuItem
                    uiId="export.render"
                    onClick={() => {
                      setExportOpen(false);
                      setRenderOpen(true);
                    }}
                    label="Render"
                    sub="A clean picture to share"
                  />
                )}
                {canShare() && (
                  <MenuItem
                    uiId="export.share"
                    onClick={() => {
                      setExportOpen(false);
                      void copyShareLink();
                    }}
                    label="Share link"
                    sub="Copies a link to this part"
                  />
                )}
              </div>
            )}
          </div>
          <button
            className="btn ghost"
            data-ui-id="header.strength"
            aria-label="Check strength"
            title="Check strength"
            aria-pressed={strengthOpen}
            onClick={() => {
              setTutorOpen(false);
              setCncOpen(false);
              setSplitOpen(false);
              setMakeOpen(false);
              setCoeditOpen(false);
              setStrengthOpen((o) => !o);
            }}
          >
            <Icon name="strength" /> <span className="hdr-label hdr-wide">Strength</span>
          </button>
          <button
            className="btn ghost"
            data-ui-id="header.tutor"
            aria-label="Tutor"
            title="Tutor"
            aria-pressed={tutorOpen}
            onClick={() => {
              setStrengthOpen(false);
              setCncOpen(false);
              setSplitOpen(false);
              setMakeOpen(false);
              setCoeditOpen(false);
              setTutorOpen((o) => !o);
            }}
          >
            <Icon name="tutor" /> <span className="hdr-label hdr-wide">Tutor</span>
          </button>
          <button
            className="btn ghost"
            data-ui-id="header.coedit"
            aria-label="Co-edit"
            title={editingIn ? 'Finish editing the part first' : 'Co-edit'}
            aria-pressed={coeditOpen}
            disabled={!!editingIn && coedit.status === 'off'}
            onClick={() => openCoedit(!coeditOpen)}
            style={{ position: 'relative' }}
          >
            <Icon name="people" /> <span className="hdr-label hdr-wide">Co-edit</span>
            {coedit.status !== 'off' && (
              <span
                data-ui-id="header.coedit.count"
                aria-label={`${coedit.peers.length} here`}
                style={{
                  position: 'absolute',
                  top: 2,
                  right: 2,
                  minWidth: 16,
                  height: 16,
                  borderRadius: 'var(--radius)',
                  fontSize: 'var(--text-xs)',
                  lineHeight: '16px',
                  textAlign: 'center',
                  color: '#fff',
                  background: coedit.status === 'live' ? 'var(--brand)' : 'var(--muted)',
                }}
              >
                {coedit.peers.length}
              </span>
            )}
          </button>
          <button
            className="btn ghost"
            data-ui-id="header.skills"
            aria-label="Skills"
            title="Skills"
            // The tour's closing tip sends people here for something to make.
            onClick={() => setSkillsOpen(coach?.last ? 'challenges' : 'skills')}
          >
            <Icon name="skills" /> <span className="hdr-label hdr-wide">Skills</span>
          </button>
          <button
            className="btn ghost icon"
            data-ui-id="header.settings"
            aria-label="Experience settings"
            title="Experience settings"
            onClick={onReopenWelcome}
          >
            <Icon name="settings" />
          </button>
          {accounts && <BuildsMenu {...builds} open={buildsOpen} onToggle={setBuildsOpen} />}
          <AppearanceMenu prefs={prefs} onPrefs={onPrefs} />
          <ThemeToggle theme={prefs.theme} onChange={(theme) => onPrefs({ theme })} />
        </div>
      </header>

      {doc.assembly ? (
        <AssemblyMode
          doc={doc as typeof doc & { assembly: NonNullable<typeof doc.assembly> }}
          run={run}
          rebuilder={rebuilder}
          ready={service === 'ready'}
          prefs={prefs}
          fitKey={fitKey}
          onFit={() => setFitKey((k) => k + 1)}
          insertKey={insertKey}
          hardwareKey={hardwareKey}
          bomKey={bomKey}
          fixKey={fixKey}
          overlays={overlays}
          onError={setError}
          onEditPart={editPart}
        />
      ) : (
        <div style={{ flex: 1, display: 'flex', minHeight: 0, position: 'relative' }}>
          <div className="drawer drawer-left" data-open={treeOpen}>
            <FeatureTree
              part={part}
              status={status}
              selected={selected}
              onSelect={setSelected}
              onRollback={(position) => run({ type: 'part.rollback', position })}
              onSuppress={(id, suppressed) => run({ type: 'feature.suppress', id, suppressed })}
              onDelete={(id) => run({ type: 'feature.remove', id })}
              onMove={(id, to) => run({ type: 'feature.move', id, to })}
              onRename={(id, name) => run({ type: 'feature.rename', id, name })}
              onSetVariable={(name, expr) => run({ type: 'variable.set', name, expr })}
              onRunVariables={(commands, label) => run(commands, label)}
              axesShown={prefs.axes}
              onToggleAxes={() => onPrefs({ axes: !prefs.axes })}
              onRun={(commands, label) => run(commands, label)}
              onEdit={(id) => {
                setSelected(id);
                if (part.features.find((f) => f.id === id)?.type === 'sketch') setEditing(id);
              }}
            >
              <Bodies
                bodies={bodyList}
                hidden={hiddenBodies}
                onToggle={(id) =>
                  setHiddenBodies((s) => {
                    const n = new Set(s);
                    if (!n.delete(id)) n.add(id);
                    return n;
                  })
                }
                onDelete={(id) => {
                  const f = deleteBody(doc, id);
                  run({ type: 'feature.add', feature: f }, `Add ${f.name}`);
                }}
                onSave={(id) => void saveBody(id)}
              />
            </FeatureTree>
          </div>
          <main
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) e.preventDefault();
            }}
            onDrop={(e) => {
              const file = [...e.dataTransfer.files].find((f) => /\.(dxf|step|stp)$/i.test(f.name));
              if (!file) return;
              e.preventDefault();
              if (/\.dxf$/i.test(file.name)) void importDxfFile(file);
              else void importStepFile(file);
            }}
            className={
              [feature && !editingSketch && 'props-open', returning && 'returning']
                .filter(Boolean)
                .join(' ') || undefined
            }
            style={{
              flex: 1,
              position: 'relative',
              minWidth: 0,
              background: 'radial-gradient(circle at 50% 40%, var(--vp1) 0, var(--vp2) 100%)',
            }}
          >
            <Viewport
              mesh={picking?.mesh ?? shownMesh}
              picking={
                picking && {
                  kind: picking.kind,
                  picked: picking.picked,
                  onToggle: (name) =>
                    setPicking((p) => {
                      if (!p) return p;
                      const picked = new Set(p.picked);
                      if (!picked.delete(name)) picked.add(name);
                      return { ...p, picked };
                    }),
                }
              }
              profiles={profiles}
              theme={prefs.theme}
              skin={skinKey(prefs)}
              mouse={prefs.mouse}
              fitKey={fitKey}
              stale={building}
              anchor={context.length && !measuring ? anchor : null}
              contextBar={
                context.length > 0 && (
                  <div
                    role="toolbar"
                    aria-label="Next steps"
                    data-ui-id="context"
                    className="context-bar"
                  >
                    {context.map((t) => (
                      <button
                        key={t.id}
                        className="btn ghost toolbar-tool"
                        data-ui-id={`context.${t.id}`}
                        onClick={() => (setExplain(null), t.act())}
                        title={explainOn ? undefined : t.label}
                        aria-label={t.label}
                        {...explainProps(t.id)}
                      >
                        <Icon name={t.icon} />
                        <span>{t.label}</span>
                      </button>
                    ))}
                  </div>
                )
              }
              cover={propsDrawer}
              colors={
                picking ? null : makeOpen ? makeTint : strengthOpen || splitOpen ? stressTint : null
              }
              paths={cncOpen && !picking ? (cam.result?.cuts ?? null) : null}
              planes={splitOpen && !picking ? splitPlanes : null}
              blamed={blamedEdges}
              axes={shownAxes}
              keys={!editingSketch && !picking}
              measure={
                measuring && !picking && !editingSketch
                  ? { picks: measurePicks, onPick: pickMeasure }
                  : null
              }
              lines={picking || editingSketch ? [] : measureLines}
              onEdgeClick={(name) => {
                setSelectedFeature(null);
                setEdgeSel(name);
              }}
              onFaceClick={(name) => {
                setSelected(featureOfFace(part, name));
                setClickedFace(name);
              }}
              selectedEdge={picking ? null : edgeSel}
              onEmptyClick={() => {
                if (picking) return;
                if (measuring) return setMeasurePicks([]);
                setSelected(null);
                setTreeOpen(false);
              }}
            />
            {intents.length > 0 && !picking && (
              <IntentCards
                key={feature!.id}
                intents={intents}
                onPreview={(i) => setPreview(i ? i.commands : null)}
                onPick={(i) => {
                  setPreview(null);
                  const last = [...i.commands].reverse().find((c) => c.type === 'feature.add');
                  if (run(i.commands, `Make ${i.title}`) && last?.type === 'feature.add')
                    setSelected(last.feature.id);
                }}
                onClose={() => {
                  setPreview(null);
                  setHiddenIntents((h) => new Set(h).add(feature!.id));
                }}
              />
            )}
            {measuring && !picking && !editingSketch && (
              <MeasurePanel
                picks={measurePicks}
                reading={reading}
                pins={pins}
                onPin={pinMeasure}
                onUnpin={(key) => setPins((ps) => ps.filter((p) => p.key !== key))}
                onClear={() => setMeasurePicks([])}
                onClose={() => setMeasuring(false)}
              />
            )}
            <button
              className="btn icon narrow-only"
              data-ui-id="viewport.tree"
              aria-label={treeOpen ? 'Hide features' : 'Show features'}
              aria-expanded={treeOpen}
              title="Features"
              onClick={() => setTreeOpen((o) => !o)}
              style={{
                position: 'absolute',
                left: 16,
                top: 'calc(var(--toolbar-h) + 12px)',
                zIndex: 1,
              }}
            >
              <Icon name="list" />
            </button>
            {/* Sketch mode brings its own toolbar in the same spot. */}
            {!editingSketch && (
              <div
                role="toolbar"
                aria-label="Tools"
                className="vp-toolbar"
                data-ui-id="toolbar"
                style={{
                  // Docked along the top of the viewport; scrolls when the window is narrow.
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  zIndex: 1,
                  overflowX: 'auto',
                  scrollbarWidth: 'thin',
                  display: 'flex',
                  gap: 2,
                  padding: 'var(--space-1) var(--space-2)',
                  background: 'var(--surface)',
                  borderBottom: '1px solid var(--line)',
                }}
              >
                {tools.map((t) => (
                  // The wrapper takes the hover, so disabled tools explain themselves too.
                  <span
                    key={t.id}
                    style={{ display: 'flex', flex: 'none' }}
                    {...explainProps(t.id, !t.enabled)}
                  >
                    <button
                      className={
                        t.id === 'loft' ||
                        t.id === 'sweep' ||
                        t.id === 'sheet' ||
                        t.id === 'mirror' ||
                        t.id === 'draft' ||
                        t.id === 'thread' ||
                        t.id === 'bulge' ||
                        t.id === 'offset' ||
                        t.id === 'align' ||
                        t.id === 'holePoints'
                          ? 'btn ghost toolbar-tool minor'
                          : 'btn ghost toolbar-tool'
                      }
                      data-ui-id={`toolbar.${t.id}`}
                      disabled={!t.enabled}
                      onClick={() => (setExplain(null), t.act())}
                      aria-label={t.label}
                      title={explainOn ? undefined : t.label}
                      style={{ flex: 'none', whiteSpace: 'nowrap' }}
                    >
                      <Icon name={t.icon} />
                      {prefs.experience !== 'expert' && (
                        <span className="toolbar-label">{t.label}</span>
                      )}
                    </button>
                  </span>
                ))}
                {pinnedTools.length > 0 && (
                  <span className="toolbar-sep" role="separator" aria-orientation="vertical" />
                )}
                {pinnedTools.map(({ plugin, action }) => (
                  <button
                    key={`${plugin.info.name}:${action.id}`}
                    className="btn ghost toolbar-tool plugin-tool"
                    data-ui-id={`toolbar.plugin:${plugin.info.name}:${action.id}`}
                    aria-label={action.title}
                    title={`${action.title} (${plugin.info.name})`}
                    onClick={() => (setExplain(null), setPluginsOpen({ plugin, action }))}
                    style={{ flex: 'none', whiteSpace: 'nowrap' }}
                  >
                    <Icon name="plugin" />
                    <span>{action.title}</span>
                  </button>
                ))}
              </div>
            )}
            <div
              className="vp-fit"
              style={{
                position: 'absolute',
                right: 16,
                top: 'calc(var(--toolbar-h) + 12px)',
                display: 'flex',
                gap: 6,
              }}
            >
              <button
                className="btn icon"
                data-ui-id="viewport.measure"
                aria-label="Measure"
                aria-pressed={measuring}
                title="Measure"
                disabled={!hasBody}
                onClick={() => setMeasuring((m) => !m)}
              >
                <Icon name="measure" />
              </button>
              {doc.drawing && (
                <button
                  className="btn icon"
                  data-ui-id="viewport.drawing"
                  aria-label="Open the drawing"
                  title="Open the drawing"
                  disabled={!canDraw}
                  onClick={() => setDrawingOpen(true)}
                >
                  <Icon name="drawing" />
                </button>
              )}
              <button
                className="btn icon"
                data-ui-id="viewport.fit"
                aria-label="Zoom to fit"
                title="Zoom to fit (F)"
                onClick={() => setFitKey((k) => k + 1)}
              >
                <Icon name="fit" />
              </button>
            </div>
            {part.features.length === 0 && isLearner(prefs.experience) && !coach && (
              <div
                className="pop"
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform: 'translate(-50%,-50%)',
                  textAlign: 'center',
                  pointerEvents: 'none',
                }}
              >
                <p
                  style={{
                    margin: 0,
                    fontFamily: 'var(--font-display)',
                    fontSize: 22,
                    fontWeight: 600,
                  }}
                >
                  Start with a sketch
                </p>
                <p style={{ margin: '6px 0 0', fontSize: 'var(--text-md)', color: 'var(--muted)' }}>
                  Then extrude it into a solid.
                </p>
                <p style={{ margin: '4px 0 0', fontSize: 'var(--text-sm)', color: 'var(--muted)' }}>
                  Or drop a STEP or DXF file here.
                </p>
              </div>
            )}
            {coach && (
              <CoachMark
                key={`${coach.target}:${coach.text}`}
                {...coach}
                onDismiss={courseStep ? () => setCourseHintOff(courseStep.id) : endCoach}
              />
            )}
            {editingSketch && solver && (
              <SketchEditor
                key={editingSketch.id}
                feature={editingSketch}
                solver={solver}
                learner={isLearner(prefs.experience)}
                onCommit={(sketch, label) =>
                  run({ type: 'sketch.set', id: editingSketch.id, sketch }, label)
                }
                onBind={(key, expr, sketch) =>
                  run(
                    [
                      ...(sketch
                        ? [{ type: 'sketch.set' as const, id: editingSketch.id, sketch }]
                        : []),
                      { type: 'feature.bind', id: editingSketch.id, key, expr },
                    ],
                    'Change dimension',
                  )
                }
                onDone={() => {
                  setEditing(null);
                  setFitKey((k) => k + 1);
                }}
                onMessage={setError}
              />
            )}
            {overlays}
            {course && (
              <CoursePanel
                course={course}
                at={courseAt}
                onQuit={() => setCourseId(null)}
                onNext={() => {
                  setCourseId(null);
                  setSkillsOpen('challenges');
                }}
              />
            )}
            {!course && challenge && checks && !editingSketch && (
              <ChallengeTracker
                left={tutorOpen}
                challenge={challenge}
                checks={checks}
                done={challengeMet}
                onQuit={() => setActiveId(null)}
                onNext={() => {
                  setActiveId(null);
                  setSkillsOpen('challenges');
                }}
              />
            )}
          </main>
          <div
            ref={propsDrawer}
            className="drawer drawer-right"
            data-open={!!feature && !editingSketch}
          >
            <button
              className="btn ghost icon narrow-only drawer-close"
              data-ui-id="properties.close"
              aria-label="Close properties"
              title="Close"
              onClick={closeProperties}
            >
              <Icon name="close" />
            </button>
            <Properties
              onDone={closeProperties}
              comments={
                feature && (
                  <FeatureComments
                    key={feature.id}
                    comments={(part.comments ?? []).filter((c) => c.feature === feature.id)}
                    face={
                      clickedFace && featureOfFace(part, clickedFace) === feature.id
                        ? clickedFace
                        : null
                    }
                    author={prefs.name ?? ''}
                    onAdd={(text, face, author) => {
                      if (author !== (prefs.name ?? '')) onPrefs({ name: author || undefined });
                      const id = newId();
                      return run(
                        {
                          type: 'comment.set',
                          id,
                          comment: {
                            id,
                            feature: feature.id,
                            ...(face ? { face } : {}),
                            text,
                            ...(author ? { author } : {}),
                            at: new Date().toISOString(),
                          },
                        },
                        'Comment',
                      );
                    }}
                    onChange={(c) => run({ type: 'comment.set', id: c.id, comment: c })}
                    onDelete={(id) =>
                      run({ type: 'comment.set', id, comment: null }, 'Delete comment')
                    }
                  />
                )
              }
              feature={feature}
              partPanel={
                <PartPropsForm
                  props={part.properties}
                  onSet={(properties) =>
                    run({ type: 'properties.set', properties }, 'Edit part properties')
                  }
                />
              }
              status={feature ? status?.get(feature.id) : undefined}
              onChange={(params) =>
                feature
                  ? run(
                      [
                        { type: 'feature.update', id: feature.id, params },
                        ...unbound(feature, params),
                      ],
                      `Edit ${feature.name}`,
                    )
                  : false
              }
              onBind={(key, expr) =>
                feature
                  ? run({ type: 'feature.bind', id: feature.id, key, expr }, `Edit ${feature.name}`)
                  : false
              }
              onPreview={(params) =>
                setPreview(
                  feature && params ? { type: 'feature.update', id: feature.id, params } : null,
                )
              }
              measure={result?.body?.measure ?? null}
              onRename={(name) => feature && run({ type: 'feature.rename', id: feature.id, name })}
              editing={editing === feature?.id}
              onEditSketch={() => feature && setEditing(feature.id)}
              picking={picking && picking.id === feature?.id ? picking.picked.size : null}
              onPickEdges={(on) => (on ? feature && void startPicking(feature) : finishPicking())}
              onCancelPick={() => setPicking(null)}
              flat={sheetFlat}
              onExportFlat={() => void exportFlat()}
              axisLines={axisLines}
              datumAxes={datumAxes}
              sketchNames={part.features
                .slice(
                  0,
                  Math.max(
                    0,
                    part.features.findIndex((f) => f.id === feature?.id),
                  ),
                )
                .filter((f) => f.type === 'sketch')
                .map((f) => ({ id: f.id, name: f.name }))}
              repairs={
                repairs && repairs.doc === doc && repairs.feature === feature?.id
                  ? repairs.list
                  : undefined
              }
              onFindRepairs={
                feature && result?.failed === feature.id && result.doc === doc
                  ? () => void fixModel()
                  : undefined
              }
              onRepair={(r) => {
                if (run(r.commands, `Fix ${feature?.name ?? 'feature'}: ${r.label}`))
                  learn(['fix']);
                setRepairs(null);
              }}
              patternSeeds={
                feature?.type === 'pattern' || feature?.type === 'mirror'
                  ? feature.features.map(
                      (id) => part.features.find((f) => f.id === id)?.name ?? 'missing',
                    )
                  : []
              }
            />
          </div>
        </div>
      )}

      {paletteOpen && (
        <CommandPalette actions={paletteActions()} onClose={() => setPaletteOpen(false)} />
      )}
      <footer
        data-ui-id="status"
        style={{
          height: 30,
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-4)',
          padding: '0 var(--space-4)',
          background: 'var(--surface)',
          borderTop: '1px solid var(--line)',
          fontSize: 'var(--text-sm)',
          color: 'var(--muted)',
        }}
      >
        <span
          role="status"
          aria-live="polite"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            color: failedCount ? 'var(--red)' : 'var(--ink)',
          }}
        >
          {building || service === 'starting' ? (
            <span className="spinner" aria-hidden />
          ) : (
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                background:
                  service !== 'ready' ? 'var(--chip)' : failedCount ? 'var(--red)' : 'var(--brand)',
              }}
            />
          )}
          {service === 'starting'
            ? 'Starting geometry engine…'
            : service === 'failed'
              ? 'Geometry engine unavailable'
              : building
                ? 'Rebuilding…'
                : failedCount
                  ? `${failedCount} ${failedCount === 1 ? 'feature needs' : 'features need'} attention`
                  : result && part.features.length && !isLearner(prefs.experience)
                    ? `Rebuilt in ${Math.max(1, Math.round(result.ms))} ms`
                    : 'Ready'}
        </span>
        <span>Units: mm</span>
        {volume !== undefined && (
          <span style={{ fontFamily: 'var(--mono)' }}>
            {(volume / 1000).toFixed(2)} cm³ ·{' '}
            {((volume / 1000) * (densityOf(part.properties?.material) ?? PLA_DENSITY)).toFixed(1)} g{' '}
            {densityOf(part.properties?.material) ? part.properties!.material : 'PLA'}
          </span>
        )}
        {/* Engine details are for people who know what they mean. */}
        {!isLearner(prefs.experience) && (
          <span data-ui-id="status.engine" style={{ marginLeft: 'auto' }}>
            {engineName === 'native'
              ? 'Open CASCADE · native'
              : engineName === 'wasm'
                ? 'Open CASCADE · WebAssembly'
                : 'Open CASCADE'}
          </span>
        )}
      </footer>
      {renderOpen && result?.body && (
        <RenderView mesh={result.body.mesh} name={doc.name} onClose={() => setRenderOpen(false)} />
      )}
      {drawingOpen && (
        <DrawingView
          doc={doc}
          rebuilder={rebuilder}
          geometry={geometry}
          onClose={closeDrawing}
          onError={setError}
          onExported={() => learn(['drawing'])}
          onSettings={(drawing) => run({ type: 'drawing.set', drawing })}
        />
      )}
      {skillsOpen && (
        <SkillTree
          progress={progress}
          onClose={closeSkills}
          onTry={trySkill}
          onStart={startChallenge}
          onStartCourse={startCourse}
          activeCourse={course && courseAt < course.steps.length ? course.id : null}
          active={challenge && !challengeMet ? challenge.id : null}
          initialTab={skillsOpen}
          classPack={joinedClass}
          onLeaveClass={() => joinClass(null)}
        />
      )}
      {classroomOpen && (
        <ClassroomView
          rebuilder={rebuilder}
          joined={joinedClass}
          onJoin={joinClass}
          onClose={closeClassroom}
        />
      )}
      {strengthOpen && (
        <StrengthPanel
          setup={strength}
          onChange={setStrength}
          picking={
            picking?.id === 'strength:fixed'
              ? 'fixed'
              : picking?.id === 'strength:loaded'
                ? 'loaded'
                : null
          }
          onPick={pickStrength}
          onDonePicking={doneStrengthPick}
          pickedCount={picking?.id.startsWith('strength:') ? picking.picked.size : 0}
          running={fea.running}
          result={fea.result}
          error={fea.error}
          showColors={stressShown}
          onShowColors={setStressShown}
          onRun={() => void checkStrength()}
          onClose={() => {
            setStrengthOpen(false);
            if (picking?.id.startsWith('strength:')) setPicking(null);
          }}
        />
      )}
      {makeOpen && (
        <MakeablePanel
          rules={makeRules}
          onRules={setMakeRules}
          findings={findings}
          featureName={(id) => part.features.find((f) => f.id === id)?.name ?? null}
          chosen={makeChosen}
          onChoose={(i) => {
            setMakeChosen(i);
            const f = i === null ? null : findings?.[i];
            if (f?.feature) setSelected(f.feature);
          }}
          onClose={() => setMakeOpen(false)}
        />
      )}
      {splitOpen && (
        <SplitPanel
          printers={printers}
          onPrinters={setPrinters}
          advice={split.advice}
          running={split.running}
          error={split.error}
          chosen={splitPlan}
          onChoose={setSplitPlan}
          pegs={pegsOn}
          onPegs={setPegsOn}
          hasStress={!!fea.result}
          onCheckStrength={() => (setSplitOpen(false), setStrengthOpen(true))}
          exporting={splitExporting}
          onExport={() => void exportPieces()}
          onClose={() => {
            setSplitOpen(false);
            cancelSplit();
          }}
        />
      )}
      {coeditOpen && (
        <CoeditPanel
          coedit={coedit}
          canJoin={
            editingIn
              ? 'Finish editing the part first.'
              : unsaved && (doc.assembly || doc.part.features.length)
                ? 'Save or close this part first: joining replaces it.'
                : null
          }
          onClose={() => setCoeditOpen(false)}
        />
      )}
      {cncOpen && (
        <CncPanel
          settings={cnc}
          onChange={setCnc}
          running={cam.running}
          result={cam.result}
          error={cam.error}
          onSave={() => void saveGcode()}
          onClose={() => {
            setCncOpen(false);
            cancelCam();
          }}
        />
      )}
      {tutorOpen && (
        <TutorPanel
          onClose={closeTutor}
          scene={() =>
            describeScene({
              doc,
              result,
              challenge: challenge && !challengeMet ? challenge : null,
              checks,
              editing: editingSketch?.name ?? null,
              earned: SKILLS.filter((k) => progress.earned[k.id]).map((k) => k.name),
              experience: prefs.experience,
            })
          }
          suggestions={[
            ...(result?.failed && result.doc === doc ? ['Why is my part red?'] : []),
            ...(challenge && !challengeMet
              ? [`How do I start the ${challenge.name} challenge?`]
              : []),
            'What should I try next?',
            part.features.length ? 'How could I make this part better?' : 'How do I start a part?',
          ]}
        />
      )}
      {pluginsOpen && (
        <PluginsView
          plugins={plugins}
          initial={pluginsOpen === 'list' ? null : pluginsOpen}
          onInstall={async (source) => (await installPlugin(source)).name}
          onRemove={removePlugin}
          pinned={prefs.pinned ?? []}
          onPin={(key) => onPrefs({ pinned: togglePin(prefs.pinned ?? [], key) })}
          onRun={async ({ plugin, action }, input) => {
            try {
              const commands = await runPlugin(plugin, action.id, input, doc);
              if (commands.length === 0) return 'The plugin made no changes.';
              if (!run(commands, `${plugin.info.name}: ${action.title}`, 'script'))
                return 'The plugin made a change the model could not take.';
              closePlugins();
              return null;
            } catch (e) {
              return e instanceof Error ? e.message : String(e);
            }
          }}
          onClose={closePlugins}
        />
      )}
      {earnedNow.length > 0 && isLearner(prefs.experience) && !skillsOpen && (
        <SkillToast
          ids={earnedNow}
          progress={progress}
          onOpen={() => {
            setEarnedNow([]);
            setSkillsOpen('skills');
          }}
          onDone={() => setEarnedNow([])}
        />
      )}
      {/* One tip at a time: the coach tour comes first. */}
      {explain && !coach && <ExplainCard {...explain} />}
    </>
  );
}

/** Sketch curves as polylines on their plane, for the 3D view. */
function sketchOutlines(f: SketchFeature): PolygonProfile[] {
  const s = f.sketch;
  const out: PolygonProfile[] = [];
  const xy = (id: string): Vec2 => {
    const p = pointOf(s, id)!;
    return [p.x, p.y];
  };
  for (const g of s.geometry) {
    let points: Vec2[] = [];
    if (g.kind === 'line') points = [xy(g.a), xy(g.b)];
    else if (g.kind === 'circle') {
      const c = xy(g.center);
      points = Array.from({ length: 65 }, (_, i) => {
        const t = (i / 64) * 2 * Math.PI;
        return [c[0] + g.radius * Math.cos(t), c[1] + g.radius * Math.sin(t)] as Vec2;
      });
    } else if (g.kind === 'arc') {
      const { c, r, a0, a1 } = arcAngles(s, g);
      points = Array.from({ length: 33 }, (_, i) => {
        const t = a0 + ((a1 - a0) * i) / 32;
        return [c.x + r * Math.cos(t), c.y + r * Math.sin(t)] as Vec2;
      });
    }
    if (points.length) out.push({ kind: 'polygon', plane: f.plane, offset: f.offset, points });
  }
  // Lone points (hole centers) show as small crosses.
  for (const {
    at: [x, y],
  } of holeCenters(f)) {
    const d = 1.5;
    for (const points of [
      [
        [x - d, y],
        [x + d, y],
      ],
      [
        [x, y - d],
        [x, y + d],
      ],
    ] as Vec2[][])
      out.push({ kind: 'polygon', plane: f.plane, offset: f.offset, points });
  }
  return out;
}

function DocName({
  name,
  status,
  onRename,
}: {
  name: string;
  status: string;
  onRename: (n: string) => void;
}) {
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
      <input
        aria-label="Document name"
        data-ui-id="header.docname"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => (draft.trim() && draft !== name ? onRename(draft) : setDraft(name))}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        style={{
          width: 160,
          padding: 0,
          border: 0,
          background: 'transparent',
          fontSize: 'var(--text-md)',
          fontWeight: 600,
        }}
      />
      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)' }}>{status}</span>
    </div>
  );
}

function MenuItem({
  label,
  sub,
  onClick,
  uiId,
}: {
  label: string;
  sub: string;
  onClick: () => void;
  uiId: string;
}) {
  return (
    <button
      role="menuitem"
      data-ui-id={uiId}
      className="btn ghost"
      onClick={onClick}
      style={{
        width: '100%',
        height: 'auto',
        padding: '8px 10px',
        flexDirection: 'column',
        alignItems: 'flex-start',
        gap: 2,
      }}
    >
      <span style={{ fontWeight: 600 }}>{label}</span>
      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)', fontWeight: 400 }}>
        {sub}
      </span>
    </button>
  );
}

/** Typing a plain number over a setting that follows an expression unlinks it. */
function unbound(f: Feature, params: Record<string, unknown>): Command[] {
  return Object.keys(f.bindings ?? {})
    .filter((key) => {
      const [a, b] = key.split('.') as [string, string | undefined];
      if (!(a in params)) return false;
      if (b === undefined) return true;
      const before = (f as unknown as Record<string, Record<string, unknown> | undefined>)[a];
      return (params[a] as Record<string, unknown> | undefined)?.[b] !== before?.[b];
    })
    .map((key) => ({ type: 'feature.bind', id: f.id, key, expr: null }));
}
