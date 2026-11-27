export type Pt = [number, number];
export type Polyline = { points: Pt[]; closed: boolean };
export type LineColor = "auto" | "dark" | "light";

export interface VectorOptions {
  autoThreshold: boolean;
  threshold: number;
  lineColor: LineColor;
  turdsize: number;
  opttolerance: number;
}

export interface VectorResult {
  svg: string;
  polylines: Polyline[];
  width: number;
  height: number;
  nodeCount: number;
  usedThreshold: number;
  inverted: boolean;
  duplicatesRemoved: number;
  simplified: boolean;
  warnings: string[];
}

export function luminanceArray(data: Uint8ClampedArray, n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = (data[i * 4 + 3] ?? 255) / 255;
    const r = 255 + ((data[i * 4] ?? 255) - 255) * a;
    const g = 255 + ((data[i * 4 + 1] ?? 255) - 255) * a;
    const b = 255 + ((data[i * 4 + 2] ?? 255) - 255) * a;
    out[i] = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
  }
  return out;
}

export function otsu(lum: Uint8Array): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of lum) hist[v] = (hist[v] ?? 0) + 1;
  const total = lum.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * (hist[i] ?? 0);
  let sumB = 0, wB = 0, best = 0, t = 128;
  for (let i = 0; i < 256; i++) {
    wB += (hist[i] ?? 0);
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * (hist[i] ?? 0);
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; t = i; }
  }
  return t;
}

/** Fraction of pixels that are mid-tones or saturated colors. */
export function colorfulness(data: Uint8ClampedArray, n: number): number {
  let odd = 0;
  for (let i = 0; i < n; i++) {
    const r = (data[i * 4] ?? 255), g = (data[i * 4 + 1] ?? 255), b = (data[i * 4 + 2] ?? 255);
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    const l = (r + g + b) / 3;
    if (sat > 40 || (l > 60 && l < 195)) odd++;
  }
  return odd / n;
}

function perpDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (!len) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len;
}

export function douglasPeucker(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const range = stack.pop();
    if (!range) break;
    const [s, e] = range;
    const first = pts[s], last = pts[e];
    if (!first || !last) continue;
    let max = 0, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const point = pts[i];
      if (!point) continue;
      const d = perpDist(point, first, last);
      if (d > max) { max = d; idx = i; }
    }
    if (idx >= 0 && max > eps) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Remove connected foreground components smaller than minSize. */
export function removeSpecks(input: Uint8Array, width: number, height: number, minSize: number): Uint8Array {
  const pixels = input.slice();
  if (minSize <= 1) return pixels;
  const visited = new Uint8Array(pixels.length);
  for (let start = 0; start < pixels.length; start++) {
    if (!pixels[start] || visited[start]) continue;
    const stack = [start];
    const component: number[] = [];
    visited[start] = 1;
    while (stack.length) {
      const index = stack.pop();
      if (index === undefined) break;
      component.push(index);
      const x = index % width, y = Math.floor(index / width);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const next = ny * width + nx;
          if (pixels[next] && !visited[next]) {
            visited[next] = 1;
            stack.push(next);
          }
        }
      }
    }
    if (component.length < minSize) {
      for (const index of component) pixels[index] = 0;
    }
  }
  return pixels;
}

/** Zhang–Suen thinning: reduces every foreground region to a one-pixel centerline. */
export function zhangSuenThinning(input: Uint8Array, width: number, height: number): Uint8Array {
  const originalWidth = width, originalHeight = height;
  width += 2;
  height += 2;
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < originalHeight; y++) {
    pixels.set(input.subarray(y * originalWidth, (y + 1) * originalWidth), (y + 1) * width + 1);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (let step = 0; step < 2; step++) {
      const remove: number[] = [];
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const i = y * width + x;
          if (!pixels[i]) continue;
          const p2 = (pixels[i - width] ?? 0);
          const p3 = (pixels[i - width + 1] ?? 0);
          const p4 = (pixels[i + 1] ?? 0);
          const p5 = (pixels[i + width + 1] ?? 0);
          const p6 = (pixels[i + width] ?? 0);
          const p7 = (pixels[i + width - 1] ?? 0);
          const p8 = (pixels[i - 1] ?? 0);
          const p9 = (pixels[i - width - 1] ?? 0);
          const sequence = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
          let transitions = 0;
          for (let n = 0; n < 8; n++) {
            if (sequence[n] === 0 && sequence[n + 1] === 1) transitions++;
          }
          const neighbors = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (neighbors < 2 || neighbors > 6 || transitions !== 1) continue;
          if (step === 0) {
            if (p2 * p4 * p6 !== 0 || p4 * p6 * p8 !== 0) continue;
          } else if (p2 * p4 * p8 !== 0 || p2 * p6 * p8 !== 0) continue;
          remove.push(i);
        }
      }
      if (remove.length) {
        changed = true;
        for (const index of remove) pixels[index] = 0;
      }
    }
  }
  const output = new Uint8Array(originalWidth * originalHeight);
  for (let y = 0; y < originalHeight; y++) {
    output.set(pixels.subarray((y + 1) * width + 1, (y + 1) * width + 1 + originalWidth), y * originalWidth);
  }
  return output;
}

function skeletonNeighbors(index: number, pixels: Uint8Array, width: number, height: number): number[] {
  const x = index % width, y = Math.floor(index / width);
  const neighbors: number[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const next = ny * width + nx;
      if (!pixels[next]) continue;
      // At a staircase corner, prefer the two orthogonal edges over a diagonal shortcut.
      if (dx && dy && (pixels[y * width + nx] || pixels[ny * width + x])) continue;
      neighbors.push(next);
    }
  }
  return neighbors;
}

/** Trace the skeleton graph itself, avoiding Potrace's inner/outer contour outlines. */
export function skeletonToPolylines(pixels: Uint8Array, width: number, height: number): Polyline[] {
  const total = width * height;
  const neighborCache = new Map<number, number[]>();
  const neighborsOf = (index: number) => {
    const cached = neighborCache.get(index);
    if (cached) return cached;
    const neighbors = skeletonNeighbors(index, pixels, width, height);
    neighborCache.set(index, neighbors);
    return neighbors;
  };
  const visited = new Set<number>();
  const edgeKey = (a: number, b: number) => a * total + b;
  const markEdge = (a: number, b: number) => {
    visited.add(edgeKey(a, b));
    visited.add(edgeKey(b, a));
  };
  const point = (index: number): Pt => [index % width + 0.5, Math.floor(index / width) + 0.5];

  const trace = (start: number, next: number): Polyline => {
    const points = [point(start), point(next)];
    markEdge(start, next);
    let previous = start, current = next;
    while (neighborsOf(current).length === 2) {
      const neighbors = neighborsOf(current);
      const following = neighbors[0] === previous ? neighbors[1] : neighbors[0];
      if (following === undefined || visited.has(edgeKey(current, following))) break;
      markEdge(current, following);
      points.push(point(following));
      previous = current;
      current = following;
    }
    return { points, closed: current === start };
  };

  const polylines: Polyline[] = [];
  // First trace branches and open strokes between endpoints/junctions.
  for (let index = 0; index < total; index++) {
    if (!pixels[index] || neighborsOf(index).length === 2) continue;
    for (const next of neighborsOf(index)) {
      if (!visited.has(edgeKey(index, next))) polylines.push(trace(index, next));
    }
  }
  // Any edges left over belong to closed loops with no endpoint or junction.
  for (let index = 0; index < total; index++) {
    if (!pixels[index]) continue;
    for (const next of neighborsOf(index)) {
      if (!visited.has(edgeKey(index, next))) polylines.push(trace(index, next));
    }
  }
  return polylines.filter((path) => path.points.length > 1);
}

function segmentKey(a: Pt, b: Pt): string {
  const pointKey = (p: Pt) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;
  const ka = pointKey(a), kb = pointKey(b);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

/** Remove repeated segments, splitting a path when necessary to keep geometry connected. */
export function deduplicateSegments(polys: Polyline[]): { polylines: Polyline[]; removed: number } {
  const seen = new Set<string>();
  const output: Polyline[] = [];
  let removed = 0;
  for (const path of polys) {
    const first = path.points[0];
    if (!first) continue;
    const points = path.closed ? [...path.points, first] : path.points;
    let duplicateInPath = false;
    let run: Pt[] = [];
    const flush = () => {
      if (run.length > 1) output.push({ points: run, closed: false });
      run = [];
    };
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (!a || !b) continue;
      if (a[0] === b[0] && a[1] === b[1]) continue;
      const key = segmentKey(a, b);
      if (seen.has(key)) {
        removed++;
        duplicateInPath = true;
        flush();
      } else {
        seen.add(key);
        if (!run.length) run = [a];
        run.push(b);
      }
    }
    if (!duplicateInPath && path.closed && run.length > 1) {
      output.push({ points: run.slice(0, -1), closed: true });
      run = [];
    }
    flush();
  }
  return { polylines: output, removed };
}

export function countDuplicateSegments(polys: Polyline[]): number {
  const seen = new Set<string>();
  let duplicates = 0;
  for (const path of polys) {
    const first = path.points[0];
    if (!first) continue;
    const points = path.closed ? [...path.points, first] : path.points;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (!a || !b) continue;
      if (a[0] === b[0] && a[1] === b[1]) continue;
      const key = segmentKey(a, b);
      if (seen.has(key)) duplicates++; else seen.add(key);
    }
  }
  return duplicates;
}

export const NODE_WARN = 5000;

export async function vectorize(img: ImageData, o: VectorOptions): Promise<VectorResult> {
  // Loaded lazily: the package uses extensionless ESM imports that break server rendering.
  const { Bitmap, traceBitmap, getSVG } = await import("@cadit-app/potrace-ts");
  const { width, height, data } = img;
  const n = width * height;
  const lum = luminanceArray(data, n);
  const threshold = o.autoThreshold ? otsu(lum) : o.threshold;
  let dark = 0;
  for (const value of lum) if (value <= threshold) dark++;
  const inverted = o.lineColor === "light" ? true : o.lineColor === "dark" ? false : dark > n / 2;

  const binary = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    binary[i] = (inverted ? (lum[i] ?? 255) > threshold : (lum[i] ?? 255) <= threshold) ? 1 : 0;
  }
  const despeckled = removeSpecks(binary, width, height, o.turdsize);
  const skeleton = zhangSuenThinning(despeckled, width, height);

  // Run Potrace on the skeleton with the requested options as part of the pipeline.
  // Its contours still outline strokes, so final laser geometry comes from the skeleton graph below.
  const bitmap = new Bitmap(width, height);
  bitmap.data.set(skeleton);
  const traced = traceBitmap(bitmap, { turdsize: o.turdsize, opttolerance: o.opttolerance, optcurve: true });
  getSVG(traced, 1);

  let polylines = skeletonToPolylines(skeleton, width, height);
  let simplified = false;
  if (o.opttolerance > 0) {
    const epsilon = o.opttolerance * 2;
    polylines = polylines.map((path) => {
      if (!path.closed) return { ...path, points: douglasPeucker(path.points, epsilon) };
      const first = path.points[0];
      if (!first) return path;
      const points = douglasPeucker([...path.points, first], epsilon);
      return { ...path, points: points.slice(0, -1) };
    }).filter((path) => path.points.length > 1);
    simplified = true;
  }

  let nodeCount = polylines.reduce((sum, path) => sum + path.points.length, 0);
  if (nodeCount > 20000) {
    polylines = polylines.map((path) => ({ ...path, points: douglasPeucker(path.points, 0.75) }))
      .filter((path) => path.points.length > 1);
    simplified = true;
  }

  const deduplicated = deduplicateSegments(polylines);
  polylines = deduplicated.polylines.map((path) => {
    const first = path.points[0];
    return path.closed && first ? { points: [...path.points, first], closed: false } : path;
  });
  nodeCount = polylines.reduce((sum, path) => sum + path.points.length, 0);

  const warnings: string[] = [];
  if (colorfulness(data, n) > 0.15) warnings.push("Results may be poor; threshold first.");
  if (nodeCount > NODE_WARN) warnings.push("This file may be heavy for some GRBL controllers.");

  const f = (value: number) => +value.toFixed(2);
  const paths = polylines.map((path) => {
    const d = "M" + path.points.map((point) => `${f(point[0])} ${f(point[1])}`).join(" L") + (path.closed ? " Z" : "");
    return `<path d="${d}" fill="none" stroke="#000" stroke-width="0.1" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join("");
  // 1 px = 0.2645833 mm (96 DPI)
  const mmW = f(width * 0.2645833), mmH = f(height * 0.2645833);
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${mmW}mm" height="${mmH}mm" viewBox="0 0 ${width} ${height}">${paths}</svg>`;

  return {
    svg,
    polylines,
    width,
    height,
    nodeCount,
    usedThreshold: threshold,
    inverted,
    duplicatesRemoved: deduplicated.removed,
    simplified,
    warnings,
  };
}

export function toAutoCadR12(dxf: string): string {
  return dxf.replace(/(\$ACADVER[\r\n]+1[\r\n]+)AC\d{4}/, "$1AC1009");
}

export async function toDxf(r: VectorResult): Promise<string> {
  const mod = await import("dxf-writer");
  const Drawing = (mod as unknown as { default: new () => DxfDrawing }).default ?? (mod as unknown as new () => DxfDrawing);
  const drawing = new Drawing();
  drawing.setUnits("Millimeters");
  const scale = 0.2645833;
  for (const path of r.polylines) {
    // DXF Y axis points up; flip.
    const first = path.points[0];
    if (!first) continue;
    const points = path.closed ? [...path.points, first] : path.points;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (!a || !b) continue;
      drawing.drawLine(a[0] * scale, (r.height - a[1]) * scale, b[0] * scale, (r.height - b[1]) * scale);
    }
  }
  drawing.generateAutocadExtras();
  return toAutoCadR12(drawing.toDxfString());
}

interface DxfDrawing {
  setUnits(units: string): void;
  drawLine(x1: number, y1: number, x2: number, y2: number): void;
  generateAutocadExtras(): void;
  toDxfString(): string;
}

export function downloadText(text: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/** Draws a simple sample floor plan to a PNG data URL. */
export function makeSampleFloorPlan(): string {
  const c = document.createElement("canvas");
  c.width = 800; c.height = 560;
  const g = c.getContext("2d");
  if (!g) throw new Error("Could not create the sample drawing.");
  g.fillStyle = "#fff"; g.fillRect(0, 0, 800, 560);
  g.strokeStyle = "#000"; g.lineWidth = 8; g.lineCap = "square";
  g.strokeRect(40, 40, 720, 480);
  const wall = (a: number, b: number, c2: number, d: number) => { g.beginPath(); g.moveTo(a, b); g.lineTo(c2, d); g.stroke(); };
  wall(340, 40, 340, 230); wall(340, 300, 340, 520);
  wall(40, 300, 260, 300); wall(340, 280, 560, 280); wall(560, 280, 560, 520);
  wall(560, 40, 560, 180);
  g.lineWidth = 3;
  g.strokeRect(80, 360, 140, 110); g.strokeRect(400, 80, 120, 70); g.strokeRect(600, 360, 120, 120);
  g.fillStyle = "#000"; g.font = "bold 22px monospace";
  g.fillText("LIVING", 130, 170); g.fillText("BED", 120, 340); g.fillText("KITCHEN", 380, 220);
  g.fillText("BATH", 620, 340); g.fillText("OFFICE", 620, 120);
  return c.toDataURL("image/png");
}
