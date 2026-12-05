import { useCallback, useMemo, useRef, useState } from 'react';
import { canvasToOpaqueFile, downloadBlob } from '../lib/opaquePng';

export type DuoDisplay = 'inner' | 'outer';
export type DuoOrientation = 'portrait' | 'landscape';
export type CaptionPosition = 'top' | 'bottom';

// App Store Connect's accepted pixel sizes for iPhone Duo (portrait; landscape
// is the same pair swapped). Nothing else is accepted in these slots.
// Listed in the order the phone is used: closed first, then opened.
export const DUO_DISPLAYS: Record<DuoDisplay, { label: string; detail: string; portrait: [number, number] }> = {
  outer: { label: 'Outer display', detail: 'Closed', portrait: [1398, 2034] },
  inner: { label: 'Inner display', detail: 'Open', portrait: [2007, 2853] },
};

export const MAX_SHOTS = 10;

export function duoCanvasSize(display: DuoDisplay, orientation: DuoOrientation) {
  const [w, h] = DUO_DISPLAYS[display].portrait;
  return orientation === 'portrait' ? { width: w, height: h } : { width: h, height: w };
}

export interface DuoShot {
  id: string;
  image: HTMLImageElement | null;
  src: string | null;
  fileName: string | null;
  // Image placement in export pixels: top-left corner and export px per image px.
  x: number;
  y: number;
  scale: number;
  bg: string;
  caption: string;
  captionPos: CaptionPosition;
  captionColor: string;
  captionSize: number; // percent of the canvas's shorter side
}

type ShotStyle = Pick<DuoShot, 'bg' | 'captionPos' | 'captionColor' | 'captionSize'>;

const DEFAULT_STYLE: ShotStyle = { bg: '#ffffff', captionPos: 'top', captionColor: '#111111', captionSize: 6 };

let idCounter = 0;
const newId = () => `shot-${++idCounter}`;

function emptyShot(style: ShotStyle = DEFAULT_STYLE): DuoShot {
  return { id: newId(), image: null, src: null, fileName: null, x: 0, y: 0, scale: 1, caption: '', ...style };
}

const styleOf = (s: DuoShot): ShotStyle => ({
  bg: s.bg,
  captionPos: s.captionPos,
  captionColor: s.captionColor,
  captionSize: s.captionSize,
});

export function coverScale(img: HTMLImageElement, W: number, H: number) {
  return Math.max(W / img.naturalWidth, H / img.naturalHeight);
}

export function containScale(img: HTMLImageElement, W: number, H: number) {
  return Math.min(W / img.naturalWidth, H / img.naturalHeight);
}

const CAPTION_FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", Helvetica, Arial, sans-serif';

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const attempt = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(attempt).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = attempt;
      }
    }
    lines.push(line);
  }
  return lines;
}

// Where the headline goes, in export pixels; null when there is none.
// Leaves ctx.font set for drawing.
function layoutCaption(ctx: CanvasRenderingContext2D, shot: DuoShot, W: number, H: number) {
  const text = shot.caption.trim();
  if (!text) return null;
  const short = Math.min(W, H);
  const size = (shot.captionSize / 100) * short;
  const lineHeight = size * 1.15;
  const margin = short * 0.06;
  ctx.font = `700 ${size}px ${CAPTION_FONT}`;
  const lines = wrapLines(ctx, text, W * 0.88);
  const height = lines.length * lineHeight;
  const top = shot.captionPos === 'top' ? margin : H - margin - height;
  return { lines, lineHeight, top, height, margin };
}

let measureCtx: CanvasRenderingContext2D | null = null;

// The band of the canvas the headline leaves free for the image.
function freeBand(shot: DuoShot, W: number, H: number): [number, number] {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  const cap = measureCtx && layoutCaption(measureCtx, shot, W, H);
  if (!cap) return [0, H];
  const gap = cap.margin * 0.75;
  return shot.captionPos === 'top' ? [cap.top + cap.height + gap, H] : [0, cap.top - gap];
}

// 'fill' covers the whole canvas; 'fit' shows the whole image in the space the
// headline leaves free; 'auto' fills when the image has (nearly) the canvas's
// shape, as a capture from the device does, and fits otherwise.
export function placeImage(img: HTMLImageElement, shot: DuoShot, W: number, H: number, mode: 'fill' | 'fit' | 'auto') {
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const resolved = mode === 'auto' ? (Math.abs(iw / ih - W / H) / (W / H) < 0.15 ? 'fill' : 'fit') : mode;
  if (resolved === 'fill') {
    const scale = coverScale(img, W, H);
    return { scale, x: (W - iw * scale) / 2, y: (H - ih * scale) / 2 };
  }
  const [y0, y1] = freeBand(shot, W, H);
  const scale = Math.min(W / iw, (y1 - y0) / ih);
  return { scale, x: (W - iw * scale) / 2, y: y0 + (y1 - y0 - ih * scale) / 2 };
}

// Paints one screenshot in export pixel space (W × H). The preview calls this
// through a scaled context, so what you see is what gets exported.
export function drawShot(ctx: CanvasRenderingContext2D, shot: DuoShot, W: number, H: number) {
  ctx.fillStyle = '#ffffff'; // stays if shot.bg is not a valid colour: never export black by accident
  ctx.fillStyle = shot.bg;
  ctx.fillRect(0, 0, W, H);

  if (shot.image) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(shot.image, shot.x, shot.y, shot.image.naturalWidth * shot.scale, shot.image.naturalHeight * shot.scale);
  }

  const cap = layoutCaption(ctx, shot, W, H);
  if (!cap) return;
  ctx.fillStyle = shot.captionColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  cap.lines.forEach((line, i) => ctx.fillText(line, W / 2, cap.top + i * cap.lineHeight));
}

function loadImage(file: File): Promise<{ image: HTMLImageElement; src: string; fileName: string }> {
  const src = URL.createObjectURL(file);
  const image = new Image();
  image.src = src;
  return image
    .decode()
    .then(() => ({ image, src, fileName: file.name }))
    .catch((err) => {
      URL.revokeObjectURL(src);
      throw err;
    });
}

interface SetState {
  orientation: DuoOrientation;
  shots: DuoShot[];
  selected: number;
}

interface StudioState {
  display: DuoDisplay;
  sets: Record<DuoDisplay, SetState>;
}

// Start where the phone starts: closed. The opened phone is held sideways, so
// the inner set starts in landscape; each set remembers the orientation chosen.
const initialState = (): StudioState => ({
  display: 'outer',
  sets: {
    outer: { orientation: 'portrait', shots: [emptyShot()], selected: 0 },
    inner: { orientation: 'landscape', shots: [emptyShot()], selected: 0 },
  },
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useDuoStudio() {
  const [state, setState] = useState<StudioState>(initialState);
  // Latest state for async work and side effects; updaters below stay pure.
  const stateRef = useRef(state);
  stateRef.current = state;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const { display } = state;
  const set = state.sets[display];
  const { width, height } = duoCanvasSize(display, set.orientation);
  const current = set.shots[set.selected];

  const updateSet = useCallback((fn: (s: SetState, d: DuoDisplay) => SetState) => {
    setState((prev) => ({ ...prev, sets: { ...prev.sets, [prev.display]: fn(prev.sets[prev.display], prev.display) } }));
  }, []);

  const updateCurrent = useCallback(
    (patch: Partial<DuoShot>) =>
      updateSet((s) => ({ ...s, shots: s.shots.map((shot, i) => (i === s.selected ? { ...shot, ...patch } : shot)) })),
    [updateSet],
  );

  const setDisplay = useCallback((d: DuoDisplay) => setState((prev) => ({ ...prev, display: d })), []);

  const setOrientation = useCallback(
    (orientation: DuoOrientation) =>
      updateSet((s, d) => {
        if (s.orientation === orientation) return s;
        const size = duoCanvasSize(d, orientation);
        return {
          ...s,
          orientation,
          shots: s.shots.map((shot) =>
            shot.image ? { ...shot, ...placeImage(shot.image, shot, size.width, size.height, 'auto') } : shot,
          ),
        };
      }),
    [updateSet],
  );

  const select = useCallback((i: number) => updateSet((s) => ({ ...s, selected: i })), [updateSet]);

  const addShot = useCallback(
    () =>
      updateSet((s) =>
        s.shots.length >= MAX_SHOTS
          ? s
          : { ...s, shots: [...s.shots, emptyShot(styleOf(s.shots[s.selected]))], selected: s.shots.length },
      ),
    [updateSet],
  );

  const removeShot = useCallback(
    (i: number) => {
      const { display: d, sets } = stateRef.current;
      const src = sets[d].shots[i]?.src;
      updateSet((s) => {
        const gone = s.shots[i];
        const shots = s.shots.filter((_, j) => j !== i);
        if (shots.length === 0) return { ...s, shots: [emptyShot(styleOf(gone))], selected: 0 };
        return { ...s, shots, selected: Math.min(s.selected > i ? s.selected - 1 : s.selected, shots.length - 1) };
      });
      if (src) URL.revokeObjectURL(src);
    },
    [updateSet],
  );

  const moveShot = useCallback(
    (i: number, dir: -1 | 1) =>
      updateSet((s) => {
        const j = i + dir;
        if (j < 0 || j >= s.shots.length) return s;
        const shots = [...s.shots];
        [shots[i], shots[j]] = [shots[j], shots[i]];
        return { ...s, shots, selected: s.selected === i ? j : s.selected === j ? i : s.selected };
      }),
    [updateSet],
  );

  // Puts the files into the set in name order: the first into the selected
  // screenshot if it is still empty, the rest appended, up to MAX_SHOTS.
  const loadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList)
        .filter((f) => f.type.startsWith('image/'))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      if (files.length === 0) return;
      const results = await Promise.allSettled(files.map(loadImage));
      const loaded = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      const failed = results.length - loaded.length;

      const { display: d, sets } = stateRef.current;
      const target = sets[d];
      const capacity = MAX_SHOTS - target.shots.length + (target.shots[target.selected].image ? 0 : 1);
      const accepted = loaded.slice(0, capacity);
      const dropped = loaded.slice(capacity);
      dropped.forEach((item) => URL.revokeObjectURL(item.src));

      if (accepted.length) {
        updateSet((s, disp) => {
          const size = duoCanvasSize(disp, s.orientation);
          const shots = [...s.shots];
          const style = styleOf(shots[s.selected]);
          const fill = (shot: DuoShot, item: (typeof accepted)[number]): DuoShot => ({
            ...shot,
            ...item,
            ...placeImage(item.image, shot, size.width, size.height, 'auto'),
          });
          let queue = accepted;
          let selected = s.selected;
          if (!shots[s.selected].image) {
            shots[s.selected] = fill(shots[s.selected], queue[0]);
            queue = queue.slice(1);
          } else {
            selected = shots.length;
          }
          for (const item of queue) if (shots.length < MAX_SHOTS) shots.push(fill(emptyShot(style), item));
          return { ...s, shots, selected: Math.min(selected, shots.length - 1) };
        });
      }

      const parts: string[] = [];
      if (dropped.length)
        parts.push(`${dropped.length} image${dropped.length > 1 ? 's' : ''} skipped: a set holds at most ${MAX_SHOTS}.`);
      if (failed) parts.push(`${failed} file${failed > 1 ? 's' : ''} could not be read as an image.`);
      setNotice(parts.length ? parts.join(' ') : null);
    },
    [updateSet],
  );

  const replaceCurrent = useCallback(
    async (file: File) => {
      const item = await loadImage(file).catch(() => null);
      if (!item) {
        setNotice(`${file.name} could not be read as an image.`);
        return;
      }
      const { display: d, sets } = stateRef.current;
      const old = sets[d].shots[sets[d].selected].src;
      updateSet((s, disp) => {
        const size = duoCanvasSize(disp, s.orientation);
        return {
          ...s,
          shots: s.shots.map((shot, i) =>
            i === s.selected ? { ...shot, ...item, ...placeImage(item.image, shot, size.width, size.height, 'auto') } : shot,
          ),
        };
      });
      if (old) URL.revokeObjectURL(old);
      setNotice(null);
    },
    [updateSet],
  );

  const place = useCallback(
    (mode: 'fill' | 'fit' | 'auto') => {
      if (current.image) updateCurrent(placeImage(current.image, current, width, height, mode));
    },
    [current, width, height, updateCurrent],
  );

  const applyStyleToAll = useCallback(
    () => updateSet((s) => ({ ...s, shots: s.shots.map((shot) => ({ ...shot, ...styleOf(s.shots[s.selected]) })) })),
    [updateSet],
  );

  const renderToFile = useCallback(
    async (shot: DuoShot, index: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D context unavailable');
      drawShot(ctx, shot, width, height);
      const base = `iphone-duo-${display}-${set.orientation}-${String(index + 1).padStart(2, '0')}`;
      return canvasToOpaqueFile(canvas, base);
    },
    [width, height, display, set.orientation],
  );

  const exportCurrent = useCallback(async () => {
    if (!current.image || busy) return;
    setBusy(true);
    try {
      const filled = set.shots.filter((s) => s.image);
      const { blob, filename } = await renderToFile(current, filled.indexOf(current));
      downloadBlob(blob, filename);
    } finally {
      setBusy(false);
    }
  }, [current, busy, set.shots, renderToFile]);

  const exportAll = useCallback(async () => {
    const filled = set.shots.filter((s) => s.image);
    if (!filled.length || busy) return;
    setBusy(true);
    try {
      for (let i = 0; i < filled.length; i++) {
        const { blob, filename } = await renderToFile(filled[i], i);
        downloadBlob(blob, filename);
        await sleep(350); // browsers drop downloads fired in the same tick
      }
    } finally {
      setBusy(false);
    }
  }, [set.shots, busy, renderToFile]);

  const filledCount = useMemo(() => set.shots.filter((s) => s.image).length, [set.shots]);

  return {
    display,
    orientation: set.orientation,
    shots: set.shots,
    selected: set.selected,
    current,
    width,
    height,
    filledCount,
    busy,
    notice,
    dismissNotice: () => setNotice(null),
    setDisplay,
    setOrientation,
    select,
    addShot,
    removeShot,
    moveShot,
    loadFiles,
    replaceCurrent,
    updateCurrent,
    place,
    applyStyleToAll,
    exportCurrent,
    exportAll,
  };
}

export type DuoStudioApi = ReturnType<typeof useDuoStudio>;
