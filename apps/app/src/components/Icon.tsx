/** Stroke icons, 24px grid. Original drawings, matching the mockups. */
const PATHS = {
  palette:
    'M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.9 1.2-1.8-.5-1-.1-2.2 1.2-2.2H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10zM7.5 11.5h.01M10 7.5h.01M15 7.5h.01',
  plane: 'M4 8l8-4 8 4-8 4zM4 8v8l8 4 8-4V8',
  sketch: 'M4 20h4L19 9l-4-4L4 16z',
  extrude: 'M4 14l8 4 8-4M12 18V6M8 10l4-4 4 4',
  revolve: 'M12 3v18M6 10a6 2.5 0 1 0 12 0M15.5 6.8l2.5 3.2-3.8.9',
  cut: 'M4 14l8-4 8 4-8 4zM12 3v9M9 9l3 3 3-3',
  fillet: 'M5 19V11a6 6 0 0 1 6-6h8',
  shell: 'M4 7l8-4 8 4v10l-8 4-8-4zM8 9l4-2 4 2v6l-4 2-4-2z',
  chamfer: 'M5 19v-8l6-6h8',
  thread: 'M8 3h8v18H8zM8 7l8-2M8 11l8-2M8 15l8-2M8 19l8-2',
  people:
    'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M17 14a6 6 0 0 1 4 6',
  bulge: 'M3 20V13h18v7zM3 13q9-10 18 0',
  draft: 'M4 20h16M8 20l5-16M8 20V5M8 11a5 5 0 0 0 1.8-.3',
  mirror: 'M12 3v18M9 6L4 18h5zM15 6l5 12h-5z',
  loft: 'M4 20h12l4-3H8zM9 4h6v3H9zM4 20L9 7M16 20l-1-13',
  sheet: 'M4 6v10a3 3 0 0 0 3 3h13M7 6v9a1 1 0 0 0 1 1h12',
  strength: 'M4 17a8 8 0 1 1 16 0M12 17l4-5M3 21h18',
  sweep: 'M3 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M6 15c0-6 4-9 12-9M9 18c0-4 4-6 9-6M18 6v6',
  pattern: 'M3 9h4v6H3zM10 9h4v6h-4zM17 9h4v6h-4z',
  hole: 'M3 10l9-4 9 4-9 4zM3 10v4l9 4 9-4v-4M9.5 10a2.5 1.1 0 1 0 5 0 2.5 1.1 0 1 0-5 0',
  insert: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8M17 2v6M14 5h6',
  mate: 'M4 7l8-3 8 3-8 3zM4 7v3l8 3 8-3V7M4 15l8-3 8 3-8 3zM4 15v3l8 3 8-3v-3',
  explode:
    'M9 9h6v6H9zM4 4l3 3M20 4l-3 3M4 20l3-3M20 20l-3-3M4 4h3M4 4v3M20 4h-3M20 4v3M4 20h3M4 20v-3M20 20h-3M20 20v-3',
  bolt: 'M7 3h10v4H7zM10 7v14h4V7M10 11l4-1.5M10 15l4-1.5M10 19l4-1.5',
  check: 'M5 12l5 5 9-10',
  pin: 'M9 3h6M10 3v6l-3 4h10l-3-4V3M12 13v8',
  assembly:
    'M3 8l5-2.5L13 8l-5 2.5zM3 8v6l5 2.5V10.5M13 8v6l-5 2.5M11 15l5-2.5 5 2.5-5 2.5zM11 15v4l5 2.5 5-2.5v-4M16 17.5v4',
  drawing: 'M3 5h18v14H3zM6 8h5v4H6zM6 15h5M14 8h4v4h-4zM14 15h4',
  skills: 'M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z',
  branch:
    'M6 3v12M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 9a9 9 0 0 1-9 9',
  classroom: 'M3 5h18v11H3zM8 20h8M12 16v4M7 9h6M7 12h4',
  tutor: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5',
  plugin: 'M9 3v5M15 3v5M6 8h12v4a6 6 0 0 1-12 0zM12 18v3',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  save: 'M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 3v6h8V3M7 21v-7h10v7',
  download: 'M12 4v12M7 11l5 5 5-5M5 20h14',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeOff:
    'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6A17 17 0 0 0 2 12s4 7 10 7a9.6 9.6 0 0 0 5.4-1.6',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  measure: 'M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  settings:
    'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  alert: 'M12 3l10 18H2zM12 10v4M12 17.5v.5',
  chevronDown: 'M6 9l6 6 6-6',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  // Sketch tools.
  napkin: 'M3 17c3-5 5-9 8-9s2 6 5 6 3-4 5-6M4 21h16',
  select: 'M5 3l14 8-6 2-3 6z',
  point: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3',
  line: 'M5 19L19 5M5 19h.01M19 5h.01',
  rect: 'M4 6h16v12H4z',
  circle: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 12h.01',
  arc: 'M5 18a9 9 0 0 1 14-10M12 18h.01',
  slot: 'M8 8h8a4 4 0 0 1 0 8H8a4 4 0 0 1 0-8zM8 12h.01M16 12h.01',
  trim: 'M6 7a2 2 0 1 0 0 .01M6 17a2 2 0 1 0 0 .01M7.5 8.5L19 18M7.5 15.5L19 6',
  offset: 'M4 9h11a3 3 0 0 1 3 3v8M4 4h12a7 7 0 0 1 7 7v9',
  align: 'M4 5h16M4 19h16M12 8v8M9 13l3 3 3-3',
  // Welcome: experience levels without a tool of their own.
  start: 'M12 3v3M12 18v3M3 12h3M18 12h3M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  expert: 'M4 7h16M4 12h10M4 17h6M17 14l3 3-3 3',
} as const;

/**
 * The house style, taken from the logo: sharp drafted corners, thinner lines
 * and one solid dot, like the origin the sparrow's axes meet at.
 */
const DRAFTED = {
  /** The person's place: the sparrow itself. */
  account: {
    d: 'M3.5 21L6.5 14V9.5a5.5 5.5 0 0 1 10.7-1.8L21.5 9.8l-4.2 2v2.7L20.5 21zM6.5 14l7 7',
    dot: [12.8, 9, 1.3],
  },
  /** Opening a build: an egg hatching. */
  open: {
    d: 'M4.5 12.5l3.8 2.5 2.5-2.7 2.7 2.7 2.5-2.7 3.5 1.7c-.5 4.2-3.5 7-7.3 7-4.3 0-7.7-3.5-7.7-8.5zM6.3 8.5C7.3 5 9.5 2.5 12.2 2.5s4.9 2.5 6 6',
    dot: [12.2, 8.5, 1.7],
  },
} as const satisfies Record<string, { d: string; dot: readonly [number, number, number] }>;

export type IconName = keyof typeof PATHS | keyof typeof DRAFTED;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  if (name in DRAFTED) {
    const { d, dot } = DRAFTED[name as keyof typeof DRAFTED];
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
        <circle cx={dot[0]} cy={dot[1]} r={dot[2]} fill="currentColor" stroke="none" />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flex: 'none' }}
    >
      <path d={PATHS[name as keyof typeof PATHS]} />
    </svg>
  );
}
