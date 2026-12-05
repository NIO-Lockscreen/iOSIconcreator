// Encodes a canvas as a 24-bit RGB PNG (colour type 2, no alpha channel).
//
// canvas.toBlob('image/png') always writes RGBA, and App Store Connect refuses
// screenshots and icons that carry an alpha channel, even a fully opaque one.
// The canvas must already be painted opaque (we drop the alpha byte).

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, crc = 0xffffffff): number {
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return crc;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff;
  view.setUint32(8 + data.length, crc >>> 0);
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function residual(filter: number, cur: Uint8Array, prev: Uint8Array, i: number): number {
  const left = i >= 3 ? cur[i - 3] : 0;
  const up = prev[i];
  switch (filter) {
    case 0: return cur[i];
    case 1: return (cur[i] - left) & 0xff;
    case 2: return (cur[i] - up) & 0xff;
    case 3: return (cur[i] - ((left + up) >> 1)) & 0xff;
    default: return (cur[i] - paeth(left, up, i >= 3 ? prev[i - 3] : 0)) & 0xff;
  }
}

// Builds filtered scanlines, choosing per row the filter with the smallest
// sum of absolute (signed) residuals: the standard PNG heuristic.
function filterRows(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const stride = width * 3;
  const out = new Uint8Array((stride + 1) * height);
  let prev = new Uint8Array(stride);
  let cur = new Uint8Array(stride);

  for (let y = 0; y < height; y++) {
    for (let x = 0, s = y * width * 4, d = 0; x < width; x++, s += 4, d += 3) {
      cur[d] = rgba[s];
      cur[d + 1] = rgba[s + 1];
      cur[d + 2] = rgba[s + 2];
    }

    let best = 0;
    let bestScore = Infinity;
    for (let f = 0; f < 5; f++) {
      let score = 0;
      for (let i = 0; i < stride && score < bestScore; i++) {
        const v = residual(f, cur, prev, i);
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) {
        bestScore = score;
        best = f;
      }
    }

    const rowStart = y * (stride + 1);
    out[rowStart] = best;
    for (let i = 0; i < stride; i++) out[rowStart + 1 + i] = residual(best, cur, prev, i);
    [prev, cur] = [cur, prev];
  }
  return out;
}

async function zlibDeflate(data: Uint8Array): Promise<Uint8Array> {
  // CompressionStream('deflate') produces the zlib wrapper PNG's IDAT expects.
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export function canEncodeOpaquePng(): boolean {
  return typeof CompressionStream !== 'undefined';
}

export async function encodeOpaquePng(canvas: HTMLCanvasElement): Promise<Blob> {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable');
  const { data } = ctx.getImageData(0, 0, width, height);

  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour, no alpha
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  const idat = await zlibDeflate(filterRows(data, width, height));
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Blob([signature, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))], {
    type: 'image/png',
  });
}

// Exports a canvas as a file with no alpha channel: RGB PNG where the browser
// supports CompressionStream, otherwise a high-quality JPEG (also alpha-free).
export async function canvasToOpaqueFile(
  canvas: HTMLCanvasElement,
  baseName: string,
): Promise<{ blob: Blob; filename: string }> {
  if (canEncodeOpaquePng()) {
    return { blob: await encodeOpaquePng(canvas), filename: `${baseName}.png` };
  }
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('JPEG encoding failed'))), 'image/jpeg', 0.95),
  );
  return { blob, filename: `${baseName}.jpg` };
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = filename;
  link.href = url;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
