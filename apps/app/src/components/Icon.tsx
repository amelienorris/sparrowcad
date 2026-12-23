/** A filled dot: centre x, centre y, radius. */
type Dot = readonly [number, number, number];

/**
 * Original drawings on a 24px grid. The style comes from the logo: sharp
 * drafted corners, thin lines, and a solid dot where it means something, like
 * the origin the sparrow's axes meet at.
 */
const ICONS = {
  // Making and shaping.
  palette: {
    d: 'M4 3h6.5v14.75a3.25 3.25 0 0 1-6.5 0zM10.5 8.5l4-4 4.7 4.7L9.5 18.9M15.5 13.5H21V21H7.25',
    dots: [[7.25, 17.6, 1.2]],
  },
  plane: { d: 'M2.5 18l6-8h13l-6 8zM12 14V3.5', dots: [[12, 14, 1.7]] },
  sketch: { d: 'M5 19l1-5L16.5 3.5l4 4L10 18zM14 6l4 4', dots: [[4.5, 19.5, 1.6]] },
  extrude: { d: 'M3 16l9-4.5 9 4.5-9 4.5zM12 16V3.5M8 7.5l4-4 4 4', dots: [[12, 16, 1.7]] },
  revolve: {
    d: 'M12 2.5v5.5M12 16v5.5M17.5 7.8C19.7 8.7 21 10 21 11.8c0 2.4-4 4.2-9 4.2s-9-1.8-9-4.2C3 10 4.3 8.7 6.5 7.8M3 6.8l3.7.9-1 3.7',
    dots: [[12, 11.8, 1.7]],
  },
  cut: { d: 'M3 11h5v5.5h8V11h5v9.5H3zM12 3v9.5M8.8 9.3l3.2 3.2 3.2-3.2', dots: [[12, 3, 1.6]] },
  fillet: { d: 'M4 21v-8a9 9 0 0 1 9-9h8M4 8V4h4', dots: [[13, 13, 1.7]] },
  shell: { d: 'M3 5v15.5h18V5h-4.5v11h-9V5z', dots: [[12, 8, 1.8]] },
  chamfer: { d: 'M4 21v-9l8-8h9M4 7.5V4h3.5', dots: [[8, 8, 1.8]] },
  thread: { d: 'M8.5 2.5h7v19h-7zM6 8.5l12-3M6 13l12-3M6 17.5l12-3' },
  bulge: { d: 'M3 20.5V14h18v6.5zM3 14C6 5.5 18 5.5 21 14', dots: [[12, 11, 1.6]] },
  draft: { d: 'M3 20.5h18M6.5 20.5L10 4h8v16.5M6.5 4v10', dots: [[6.5, 20, 1.8]] },
  mirror: {
    d: 'M12 2.5v5M12 16.5v5M8.5 6L3 18.5h5.5zM15.5 6L21 18.5h-5.5z',
    dots: [[12, 12, 1.6]],
  },
  loft: {
    d: 'M2.5 17.5L12 14l9.5 3.5L12 21zM8 4.5h8V9H8zM2.5 17.5L8 4.5M21.5 17.5L16 4.5',
    dots: [[12, 17.5, 1.4]],
  },
  sheet: {
    d: 'M3 3.5h3.5v10a3 3 0 0 0 3 3H21V20H9.5A6.5 6.5 0 0 1 3 13.5z',
    dots: [[11, 12, 1.7]],
  },
  strength: {
    d: 'M4 3v18M4 9.5c6.5 0 11 1.5 15.5 6M14 2.5v6M11.2 5.8L14 8.6l2.8-2.8',
    dots: [[19.5, 15.5, 1.9]],
  },
  sweep: {
    d: 'M3.5 14h7v7h-7zM7 14c0-6 4.5-9 13.5-9M17.2 1.8L20.5 5l-3.3 3.2',
    dots: [[7, 17.5, 1.5]],
  },
  pattern: {
    d: 'M3.5 3.5h6.5V10H3.5zM14 3.5h6.5V10H14zM3.5 14h6.5v6.5H3.5zM14 14h6.5v6.5H14z',
    dots: [[6.75, 6.75, 1.6]],
  },
  hole: {
    d: 'M2.5 10.5l9.5-5 9.5 5V15L12 20l-9.5-5zM2.5 10.5l9.5 5 9.5-5M12 15.5V20',
    dots: [[12, 10.5, 2]],
  },
  // Assemblies and drawings.
  assembly: { d: 'M3 9.5h9.5v11H3zM12.5 14.5H21v-11H8.5v6', dots: [[7.75, 15, 1.7]] },
  insert: { d: 'M3.5 13.5L12 9.5l8.5 4v4L12 21.5l-8.5-4zM3.5 13.5l8.5 4 8.5-4M12 1.5v6M9 4.5h6' },
  mate: {
    d: 'M3.5 3.5h17v6H15V13H9V9.5H3.5zM3.5 20.5v-8h2.5V16h12v-3.5h2.5v8z',
    dots: [[12, 7.3, 1.6]],
  },
  explode: {
    d: 'M5.5 5.5L12 2.8l6.5 2.7L12 8.2zM5.5 18.5l6.5-2.7 6.5 2.7-6.5 2.7zM12 8.2v7.6',
    dots: [[12, 12, 1.9]],
  },
  bolt: { d: 'M6 3h12v5H6zM9 8v13.5h6V8M9 13.5l6-2M9 17.5l6-2' },
  drawing: {
    d: 'M5 18.5V3h14.5v12.5M9.5 20.8H19a2.65 2.65 0 0 0 0-5.3H9.7v2.7a2.35 2.6 0 0 1-4.7 0M9.5 6.5v5.3h5.8',
    dots: [[9.5, 11.8, 1.5]],
  },
  // Panels and people. The sparrow is the person's place.
  account: {
    d: 'M3.5 21L6.5 14V9.5a5.5 5.5 0 0 1 10.7-1.8L21.5 9.8l-4.2 2v2.7L20.5 21zM6.5 14l7 7',
    dots: [[12.8, 9, 1.3]],
  },
  people: {
    d: 'M2 19.5L4.5 14v-3.7a4 4 0 0 1 7.8-1.3l3 1.5-3 1.5v2L14.5 19.5zM14.3 6.3a3.7 3.7 0 0 1 5.9 2.2l2.3 1.2-2.3 1.3v2.5l2 6H17.5',
    dots: [[9, 10, 1.2]],
  },
  skills: { d: 'M3.5 20.5L16 8M7 17V10.5L13.5 4l7-1-1 7L13 16.5zM11.5 12.5h5.5' },
  branch: {
    d: 'M6 5v14M6 15h5.5L18 8.5V6',
    dots: [
      [6, 4.5, 2],
      [6, 19.5, 2],
      [18, 5.5, 2],
    ],
  },
  classroom: {
    d: 'M3 4h18v12H3zM12 16v2M6.5 21.5L12 18l5.5 3.5M7.5 12l3-3.5 3 2.5 3.5-4',
    dots: [[7.5, 12, 1.4]],
  },
  tutor: {
    d: 'M3 4h18v12.5h-9L7 21v-4.5H3z',
    dots: [
      [8, 10.25, 1.2],
      [12, 10.25, 1.2],
      [16, 10.25, 1.2],
    ],
  },
  plugin: {
    d: 'M8.5 2.5V8M15.5 2.5V8M4.5 8h15v5.5l-4 4h-7l-4-4zM12 17.5V22',
    dots: [[12, 12.5, 1.6]],
  },
  settings: {
    d: 'M3 5.5h18M3 12h18M3 18.5h18',
    dots: [
      [8, 5.5, 2.3],
      [16, 12, 2.3],
      [10, 18.5, 2.3],
    ],
  },
  // Files. An open egg is a build hatching, a nest keeps it.
  open: {
    d: 'M4.5 12.5l3.8 2.5 2.5-2.7 2.7 2.7 2.5-2.7 3.5 1.7c-.5 4.2-3.5 7-7.3 7-4.3 0-7.7-3.5-7.7-8.5zM6.3 8.5C7.3 5 9.5 2.5 12.2 2.5s4.9 2.5 6 6',
    dots: [[12.2, 8.5, 1.7]],
  },
  save: { d: 'M2.5 13h19l-4 7.5h-11zM7 13c0-5 2-9 5-9s5 4 5 9', dots: [[12, 9, 1.7]] },
  folder: { d: 'M3 4.5h6.5l2.5 3h9v12H3z' },
  download: { d: 'M12 3v12.5M6.5 10l5.5 5.5 5.5-5.5M3.5 15.5v5h17v-5' },
  trash: { d: 'M3.5 6.5h17M9 6.5V3h6v3.5M5.5 6.5L7 21h10l1.5-14.5M10 10.5V17M14 10.5V17' },
  // Everyday.
  undo: { d: 'M8.5 14l-5-5 5-5M3.5 9H15l5.5 5.5V20' },
  redo: { d: 'M15.5 14l5-5-5-5M20.5 9H9l-5.5 5.5V20' },
  eye: { d: 'M2 12l5.5-5.5h9L22 12l-5.5 5.5h-9z', dots: [[12, 12, 2.6]] },
  eyeOff: { d: 'M2 12l5.5-5.5h9L22 12l-5.5 5.5h-9zM4.5 20.5l15-17' },
  fit: { d: 'M3.5 9V3.5H9M20.5 9V3.5H15M3.5 15v5.5H9M20.5 15v5.5H15', dots: [[12, 12, 2]] },
  measure: { d: 'M2.5 16.5l14-14 5 5-14 14zM6.5 12.5L9 15M10 9l3.5 3.5M13.5 5.5L16 8' },
  search: {
    d: 'M10.5 3.5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM15.5 15.5l5.5 5.5',
    dots: [[10.5, 10.5, 1.6]],
  },
  pin: { d: 'M7.5 3h9M9.5 3v6.5l-3.5 5h12l-3.5-5V3M12 14.5v7' },
  check: { d: 'M3.5 12.5l6 6L20.5 6' },
  alert: { d: 'M12 3.5l9.5 17h-19zM12 9.5v5', dots: [[12, 17.2, 1.1]] },
  chevronDown: { d: 'M5.5 9l6.5 6.5L18.5 9' },
  list: {
    d: 'M9 6h12M9 12h12M9 18h12',
    dots: [
      [4.5, 6, 1.5],
      [4.5, 12, 1.5],
      [4.5, 18, 1.5],
    ],
  },
  close: { d: 'M5.5 5.5l13 13M18.5 5.5l-13 13' },
  plus: { d: 'M12 4v16M4 12h16' },
  // Sketch tools.
  napkin: { d: 'M3 3.5h18V15l-5.5 5.5H3zM15.5 20.5V15H21M6.5 13C8 7 10 7 11 9.5s3 2 6-1.5' },
  select: { d: 'M4.5 3l15.5 8-7 2-3 7z' },
  point: { d: 'M12 2.5V8M12 16v5.5M2.5 12H8M16 12h5.5', dots: [[12, 12, 2.4]] },
  line: {
    d: 'M5 19L19 5',
    dots: [
      [5, 19, 2.2],
      [19, 5, 2.2],
    ],
  },
  rect: {
    d: 'M4 6h16v12H4z',
    dots: [
      [4, 18, 2],
      [20, 6, 2],
    ],
  },
  circle: { d: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z', dots: [[12, 12, 1.8]] },
  arc: {
    d: 'M4.5 18.5A12 12 0 0 1 19 7',
    dots: [
      [4.5, 18.5, 2],
      [19.2, 7, 2],
    ],
  },
  slot: {
    d: 'M7.5 7.5h9a4.5 4.5 0 0 1 0 9h-9a4.5 4.5 0 0 1 0-9z',
    dots: [
      [7.5, 12, 1.5],
      [16.5, 12, 1.5],
    ],
  },
  trim: { d: 'M12 2.5v19M2.5 12H12M15.5 12h2M20 12h2', dots: [[12, 12, 1.9]] },
  offset: { d: 'M3.5 3.5h17v17M3.5 10h10.5v10.5', dots: [[14, 10, 1.7]] },
  align: { d: 'M3 4h18M3 20h18M12 8v8.5M8.8 13.3l3.2 3.2 3.2-3.2', dots: [[12, 8, 1.6]] },
  // Welcome: experience levels without a tool of their own.
  start: { d: 'M12 2.5c-4 0-7 5.5-7 11a7 7 0 0 0 14 0c0-5.5-3-11-7-11z', dots: [[12, 13.5, 1.8]] },
  expert: {
    d: 'M2.5 5.5l7.5 5L12.5 3l4 6.5 5 2.3-4.5 1.7-3.5 5H9L3.5 21l4-7z',
    dots: [[16, 12, 1.1]],
  },
} as const satisfies Record<string, { d: string; dots?: readonly Dot[] }>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const { d, dots = [] }: { d: string; dots?: readonly Dot[] } = ICONS[name];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      aria-hidden="true"
      style={{ flex: 'none' }}
    >
      <path d={d} />
      {dots.map(([x, y, r]) => (
        <circle key={`${x} ${y}`} cx={x} cy={y} r={r} fill="currentColor" stroke="none" />
      ))}
    </svg>
  );
}
