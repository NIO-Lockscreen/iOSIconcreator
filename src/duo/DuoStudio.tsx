import React, { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Image as ImageIcon,
  Move,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  CaptionPosition,
  DUO_DISPLAYS,
  DuoDisplay,
  DuoOrientation,
  DuoShot,
  DuoStudioApi,
  MAX_SHOTS,
  coverScale,
  drawShot,
  duoCanvasSize,
} from './duoModel';

// Renders a shot through the same drawShot the exporter uses, scaled down.
const ShotCanvas = memo(function ShotCanvas({
  shot,
  W,
  H,
  cssWidth,
}: {
  shot: DuoShot;
  W: number;
  H: number;
  cssWidth: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const cssHeight = (cssWidth * H) / W;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const k = canvas.width / W;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawShot(ctx, shot, W, H);
  }, [shot, W, H, cssWidth, cssHeight]);
  return <canvas ref={ref} style={{ width: cssWidth, height: cssHeight, display: 'block' }} />;
});

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: React.ReactNode }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex bg-neutral-100 p-1 rounded-xl gap-1">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all ${
            value === o.value ? 'bg-white shadow-sm text-blue-600' : 'text-neutral-500 hover:text-neutral-700'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// Icon-only button: the SVG sits in a grid cell so it is centred exactly.
function IconButton({
  label,
  onClick,
  disabled,
  children,
  tone = 'neutral',
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
  tone?: 'neutral' | 'danger';
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`grid place-items-center p-0 w-9 h-9 rounded-full transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
        tone === 'danger' ? 'bg-red-50 text-red-600 hover:bg-red-100' : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
      }`}
    >
      {children}
    </button>
  );
}

const HEX = /^#[0-9a-f]{6}$/i;

// Colour picker plus hex field; the field only commits valid #rrggbb values.
function ColorField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const valid = HEX.test(draft);
  return (
    <div className="flex items-center gap-3">
      <input
        type="color"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-10 h-10 rounded cursor-pointer border-0 p-0 shrink-0"
      />
      <input
        type="text"
        aria-label={`${label} hex`}
        value={draft}
        spellCheck={false}
        onChange={(e) => {
          const v = e.target.value.trim();
          setDraft(v);
          if (HEX.test(v)) onChange(v.toLowerCase());
        }}
        onBlur={() => setDraft(value)}
        className={`flex-1 min-w-0 border rounded-lg px-3 py-2 text-sm font-mono ${
          valid ? 'border-neutral-300' : 'border-red-400 bg-red-50'
        }`}
      />
    </div>
  );
}

function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

const card = 'bg-white p-6 rounded-2xl shadow-sm border border-neutral-200';
const cardTitle = 'text-sm font-semibold text-neutral-500 uppercase tracking-wider mb-4';

export function DuoStudio({ duo }: { duo: DuoStudioApi }) {
  const { current, width: W, height: H, display, orientation, shots, selected } = duo;
  const [showCenterGuide, setShowCenterGuide] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [previewRef, availableWidth] = useElementWidth<HTMLDivElement>();
  const replaceInput = useRef<HTMLInputElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  const k = Math.min(Math.min(availableWidth || 360, 620) / W, 540 / H);
  const previewW = W * k;
  const previewH = H * k;

  const fill = current.image ? coverScale(current.image, W, H) : 1;
  const zoom = current.scale / fill;
  const setZoom = (z: number) => {
    const scale = z * fill;
    const ratio = scale / current.scale;
    duo.updateCurrent({ scale, x: W / 2 - (W / 2 - current.x) * ratio, y: H / 2 - (H / 2 - current.y) * ratio });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!current.image) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { px: e.clientX, py: e.clientY, x: current.x, y: current.y };
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    duo.updateCurrent({ x: d.x + (e.clientX - d.px) / k, y: d.y + (e.clientY - d.py) / k });
  };
  const endDrag = () => {
    drag.current = null;
    setDragging(false);
  };

  const spec = DUO_DISPLAYS[display];
  const thumbH = 132;
  const thumbW = (thumbH * W) / H;
  const inSearch = (i: number) => i < (orientation === 'portrait' ? 3 : 1);
  const upscaled = current.image && current.scale > 1.15 ? Math.round(current.scale * 100) : null;
  const capacity = MAX_SHOTS - shots.length + (current.image ? 0 : 1);
  const exactAspect =
    current.image &&
    Math.abs(current.image.naturalWidth / current.image.naturalHeight - W / H) / (W / H) < 0.005;

  return (
    <main className="max-w-6xl mx-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
      {/* Left: controls */}
      <div className="lg:col-span-4 space-y-6">
        <div className={card}>
          <h2 className={cardTitle}>1. Display</h2>
          <div className="space-y-3">
            <Segmented<DuoDisplay>
              label="Display"
              value={display}
              onChange={duo.setDisplay}
              options={(Object.keys(DUO_DISPLAYS) as DuoDisplay[]).map((d) => ({
                value: d,
                label: (
                  <span className="flex flex-col leading-tight">
                    <span>{DUO_DISPLAYS[d].label}</span>
                    <span className="text-[11px] font-normal opacity-70 whitespace-nowrap">
                      {DUO_DISPLAYS[d].detail} · {duoCanvasSize(d, orientation).width} × {duoCanvasSize(d, orientation).height}
                    </span>
                  </span>
                ),
              }))}
            />
            <Segmented<DuoOrientation>
              label="Orientation"
              value={orientation}
              onChange={duo.setOrientation}
              options={[
                { value: 'portrait', label: 'Portrait' },
                { value: 'landscape', label: 'Landscape' },
              ]}
            />
            <p className="text-xs text-neutral-500">
              Exports <strong className="text-neutral-700">{W} × {H} px</strong>, PNG without alpha channel. Each display
              keeps its own set of up to {MAX_SHOTS}; changing orientation re-fits that set.
            </p>
          </div>
        </div>

        <div className={card}>
          <h2 className={cardTitle}>2. Upload Images</h2>
          <label
            className={`block w-full border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
              dragOver ? 'border-blue-500 bg-blue-50' : 'border-neutral-300 hover:border-blue-500'
            } ${capacity === 0 ? 'opacity-50 pointer-events-none' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              duo.loadFiles(e.dataTransfer.files);
            }}
          >
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/heic"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) duo.loadFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <Upload className="mx-auto text-neutral-400 mb-3" size={24} />
            <p className="text-sm font-medium text-neutral-700">Click or drop screenshots</p>
            <p className="text-xs text-neutral-500 mt-1">
              {capacity === 0
                ? 'Set is full: remove a screenshot or use Replace image'
                : `Several at once fill the set in file-name order · room for ${capacity} more`}
            </p>
          </label>
          {duo.notice && (
            <div className="mt-3 flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-lg p-3">
              <span className="flex-1">{duo.notice}</span>
              <button
                type="button"
                aria-label="Dismiss"
                onClick={duo.dismissNotice}
                className="grid place-items-center p-0 w-5 h-5 rounded-full hover:bg-amber-100"
              >
                <X size={14} />
              </button>
            </div>
          )}
        </div>

        <div className={`${card} transition-opacity ${!current.image ? 'opacity-50 pointer-events-none' : ''}`}>
          <h2 className={cardTitle}>3. Adjust & Compose</h2>
          <div className="space-y-6">
            <div>
              <label className="flex items-center justify-between text-sm font-medium text-neutral-700 mb-2">
                <span>Scale</span>
                <span className="text-neutral-500">{Math.round(zoom * 100)}% of fill</span>
              </label>
              <input
                type="range"
                min={0.2}
                max={3}
                step={0.01}
                value={zoom}
                onChange={(e) => setZoom(parseFloat(e.target.value))}
                className="w-full accent-blue-600"
              />
              <div className="grid grid-cols-3 gap-2 mt-3">
                {(
                  [
                    ['fill', 'Fill'],
                    ['fit', 'Fit'],
                    ['auto', 'Auto'],
                  ] as const
                ).map(([mode, text]) => (
                  <button
                    key={mode}
                    onClick={() => duo.place(mode)}
                    className="py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 rounded-lg text-sm font-medium transition-colors"
                  >
                    {text}
                  </button>
                ))}
              </div>
              {current.image && (
                <p className="text-xs text-neutral-500 mt-2">
                  Source {current.image.naturalWidth} × {current.image.naturalHeight} px
                  {exactAspect && ' · same shape as the canvas, Fill is an exact fit'}
                  {upscaled && (
                    <span className="block text-amber-700 mt-1">
                      Upscaled to {upscaled}%: may look soft. Capture at a higher resolution if you can.
                    </span>
                  )}
                </p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-2">Background Color</label>
              <ColorField label="Background color" value={current.bg} onChange={(bg) => duo.updateCurrent({ bg })} />
            </div>

            <div>
              <label className="block text-sm font-medium text-neutral-700 mb-2">Headline (optional)</label>
              <textarea
                rows={2}
                value={current.caption}
                placeholder={display === 'inner' ? 'Plan and edit side by side' : 'Log it in one tap'}
                onChange={(e) => duo.updateCurrent({ caption: e.target.value })}
                className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm resize-none"
              />
              <p className="text-xs text-neutral-500 mt-1">
                {display === 'inner'
                  ? 'Wide canvas: let it run full width in one or two lines.'
                  : 'Cover display: three to five words read best.'}
                {current.caption.trim() && ' Fit places the image in the space the headline leaves free.'}
              </p>
              {current.caption.trim() && (
                <div className="mt-3 space-y-3">
                  <Segmented<CaptionPosition>
                    label="Headline position"
                    value={current.captionPos}
                    onChange={(captionPos) => duo.updateCurrent({ captionPos })}
                    options={[
                      { value: 'top', label: 'Top' },
                      { value: 'bottom', label: 'Bottom' },
                    ]}
                  />
                  <ColorField
                    label="Headline color"
                    value={current.captionColor}
                    onChange={(captionColor) => duo.updateCurrent({ captionColor })}
                  />
                  <div className="flex items-center gap-3">
                    <span className="text-sm text-neutral-700">Size</span>
                    <input
                      type="range"
                      aria-label="Headline size"
                      min={3}
                      max={12}
                      step={0.5}
                      value={current.captionSize}
                      onChange={(e) => duo.updateCurrent({ captionSize: parseFloat(e.target.value) })}
                      className="flex-1 accent-blue-600"
                    />
                    <span className="text-xs text-neutral-500 w-14 text-right">
                      {Math.round((current.captionSize / 100) * Math.min(W, H))} px
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-2 space-y-2">
              <label className="flex items-center gap-2 cursor-pointer text-sm font-medium text-neutral-700 bg-neutral-50 p-3 rounded-lg border border-neutral-200 transition-colors hover:bg-neutral-100">
                <input
                  type="checkbox"
                  checked={showCenterGuide}
                  onChange={(e) => setShowCenterGuide(e.target.checked)}
                  className="rounded border-neutral-300 text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
                />
                <Crosshair size={16} className="text-neutral-500" />
                Show Center Alignment Guide
              </label>
              <button
                onClick={duo.applyStyleToAll}
                disabled={shots.length < 2}
                className="w-full py-2 px-4 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 rounded-lg text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Apply colors & headline style to all
              </button>
              <button
                onClick={() => replaceInput.current?.click()}
                className="w-full py-2 px-4 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
              >
                <RefreshCw size={14} />
                Replace image
              </button>
              <input
                ref={replaceInput}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/heic"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) duo.replaceCurrent(file);
                  e.target.value = '';
                }}
              />
            </div>
          </div>
        </div>

        <div className="bg-blue-50 p-5 rounded-2xl border border-blue-100">
          <h3 className="text-sm font-semibold text-blue-800 mb-2 flex items-center gap-2">
            <Settings size={16} />
            Best Practices · iPhone Duo
          </h3>
          <ul className="text-xs text-blue-700 space-y-2 list-disc pl-4">
            <li>
              <strong>Deadline:</strong> optional today; from April 2027 required for any app using the iOS 27.1 SDK or
              later. Uploading them adds a "made for iPhone Duo" badge to your product page.
            </li>
            <li>
              <strong>Don't reuse phone shots:</strong> Duo canvases are about 1 : 1.42, a 6.9" iPhone shot is 1 : 2.17,
              and Apple lists no scaled fallback from other sizes for Duo.
            </li>
            {display === 'inner' ? (
              <>
                <li>
                  <strong>Show what only exists unfolded:</strong> sidebar + detail, list beside map, two-pane editors. If
                  your unfolded layout is the phone layout stretched, fix the app before the screenshots.
                </li>
                <li>
                  <strong>Use the width:</strong> one or two full-width lines of headline. There's less height than on a
                  phone, so keep it short or let the UI carry the message.
                </li>
                <li>
                  <strong>Landscape</strong> suits split views and media; portrait shows more screenshots side by side in
                  search.
                </li>
              </>
            ) : (
              <>
                <li>
                  <strong>One quick action per shot:</strong> the cover display is for things done one-handed in seconds.
                </li>
                <li>
                  <strong>Big, simple type:</strong> three to five words, no fine detail.
                </li>
              </>
            )}
            <li>
              <strong>Order matters:</strong> the first three portrait shots (or the first landscape one) appear in search.
              Keep palette, type and story order consistent with your iPhone set.
            </li>
            <li>
              <strong>Rules:</strong> PNG or JPEG, no transparency, 1–{MAX_SHOTS} per set. No prices, no other platforms'
              logos.
            </li>
          </ul>
        </div>
      </div>

      {/* Right: preview and set */}
      <div className="lg:col-span-8 space-y-8">
        <div className="bg-white p-8 rounded-3xl shadow-sm border border-neutral-200 flex flex-col items-center min-h-[500px]">
          <h2 className="text-lg font-medium text-neutral-800 mb-8 text-center">
            iPhone Duo {spec.label} · {orientation === 'portrait' ? 'Portrait' : 'Landscape'} ({W}×{H})
          </h2>
          <div ref={previewRef} className="w-full flex justify-center">
            <div
              className="relative shadow-2xl overflow-hidden select-none"
              style={{
                width: previewW,
                height: previewH,
                cursor: current.image ? (dragging ? 'grabbing' : 'grab') : 'default',
                touchAction: 'none',
              }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <ShotCanvas shot={current} W={W} H={H} cssWidth={previewW} />
              {!current.image && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-neutral-400 pointer-events-none">
                  <ImageIcon size={48} className="mb-2 opacity-50" />
                  <span className="text-sm font-medium">No image in screenshot {selected + 1}</span>
                </div>
              )}
              <div className="absolute inset-0 pointer-events-none border border-black/5">
                {showCenterGuide && (
                  <>
                    <div className="absolute left-1/2 top-0 bottom-0 w-[1px] bg-red-500/70 -translate-x-1/2"></div>
                    <div className="absolute top-1/2 left-0 right-0 h-[1px] bg-red-500/70 -translate-y-1/2"></div>
                    <div className="absolute left-1/2 top-1/2 w-2 h-2 bg-red-500 rounded-full -translate-x-1/2 -translate-y-1/2 shadow-sm"></div>
                  </>
                )}
              </div>
            </div>
          </div>
          <p className="text-sm text-neutral-500 mt-8 flex items-center gap-2">
            <Move size={16} />
            Drag image to reposition
          </p>
        </div>

        <div className="bg-white p-6 rounded-3xl shadow-sm border border-neutral-200">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-lg font-medium text-neutral-800">
                {spec.label} set · {shots.length}/{MAX_SHOTS}
              </h2>
              <p className="text-xs text-neutral-500">Upload order in App Store Connect. Files are numbered to match.</p>
            </div>
            <div className="flex items-center gap-2">
              <IconButton label="Move left" onClick={() => duo.moveShot(selected, -1)} disabled={selected === 0}>
                <ChevronLeft size={18} />
              </IconButton>
              <IconButton
                label="Move right"
                onClick={() => duo.moveShot(selected, 1)}
                disabled={selected === shots.length - 1}
              >
                <ChevronRight size={18} />
              </IconButton>
              <IconButton label="Remove screenshot" tone="danger" onClick={() => duo.removeShot(selected)}>
                <Trash2 size={16} />
              </IconButton>
              <button
                onClick={duo.exportAll}
                disabled={!duo.filledCount || duo.busy}
                className="ml-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-full font-medium text-sm disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
              >
                {duo.busy ? 'Exporting…' : `Export set (${duo.filledCount})`}
              </button>
            </div>
          </div>

          <div className="flex gap-3 overflow-x-auto pb-2 custom-scrollbar">
            {shots.map((shot, i) => (
              <button
                key={shot.id}
                type="button"
                onClick={() => duo.select(i)}
                aria-label={`Screenshot ${i + 1}`}
                aria-current={i === selected}
                className={`relative shrink-0 rounded-lg overflow-hidden transition-shadow ${
                  i === selected ? 'ring-2 ring-blue-600 ring-offset-2' : 'ring-1 ring-neutral-200 hover:ring-neutral-400'
                }`}
                style={{ width: thumbW, height: thumbH }}
              >
                <ShotCanvas shot={shot} W={W} H={H} cssWidth={thumbW} />
                {!shot.image && (
                  <span className="absolute inset-0 grid place-items-center text-[11px] text-neutral-400">Empty</span>
                )}
                <span className="absolute top-1 left-1 grid place-items-center min-w-5 h-5 px-1 rounded-full bg-black/70 text-white text-[11px] font-semibold">
                  {i + 1}
                </span>
                {inSearch(i) && (
                  <span
                    title="Shown in App Store search results"
                    className="absolute top-1 right-1 grid place-items-center w-5 h-5 rounded-full bg-blue-600 text-white"
                  >
                    <Search size={11} />
                  </span>
                )}
              </button>
            ))}
            {shots.length < MAX_SHOTS && (
              <button
                type="button"
                onClick={duo.addShot}
                aria-label="Add screenshot"
                title="Add screenshot"
                className="shrink-0 grid place-items-center p-0 rounded-lg border-2 border-dashed border-neutral-300 text-neutral-400 hover:border-blue-500 hover:text-blue-600 transition-colors"
                style={{ width: thumbW, height: thumbH }}
              >
                <Plus size={24} />
              </button>
            )}
          </div>
          <p className="text-xs text-neutral-500 mt-3">
            Exporting a whole set starts several downloads; your browser may ask once to allow them.
          </p>
        </div>
      </div>
    </main>
  );
}
