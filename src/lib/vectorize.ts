
export type Pt = [number, number];
export type Polyline = { points: Pt[]; closed: boolean };

export interface VectorOptions {
  autoThreshold: boolean;
  threshold: number;
  invert: "auto" | "on" | "off";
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
  duplicates: number;
  simplified: boolean;
  warnings: string[];
}

export function luminanceArray(data: Uint8ClampedArray, n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = data[i * 4 + 3]! / 255;
    const r = 255 + (data[i * 4]! - 255) * a;
    const g = 255 + (data[i * 4 + 1]! - 255) * a;
    const b = 255 + (data[i * 4 + 2]! - 255) * a;
    out[i] = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
  }
  return out;
}

export function otsu(lum: Uint8Array): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of lum) hist[v]!++;
  const total = lum.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i]!;
  let sumB = 0, wB = 0, best = 0, t = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]!;
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i]!;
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
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!;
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
    const [s, e] = stack.pop()!;
    let max = 0, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perpDist(pts[i]!, pts[s]!, pts[e]!);
      if (d > max) { max = d; idx = i; }
    }
    if (idx >= 0 && max > eps) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function cubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const u = 1 - t;
  return [
    u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
    u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
  ];
}

export function countDuplicateSegments(polys: Polyline[]): number {
  const seen = new Set<string>();
  let dup = 0;
  const k = (p: Pt) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;
  for (const pl of polys) {
    const pts = pl.closed ? [...pl.points, pl.points[0]!] : pl.points;
    for (let i = 1; i < pts.length; i++) {
      const a = k(pts[i - 1]!), b = k(pts[i]!);
      if (a === b) continue;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (seen.has(key)) dup++; else seen.add(key);
    }
  }
  return dup;
}

export const NODE_WARN = 5000;

export async function vectorize(img: ImageData, o: VectorOptions): Promise<VectorResult> {
  // Loaded lazily: the package uses extensionless ESM imports that break server rendering.
  const { Bitmap, traceBitmap, getPaths } = await import("@cadit-app/potrace-ts");
  const { width, height, data } = img;
  const n = width * height;
  const lum = luminanceArray(data, n);
  const t = o.autoThreshold ? otsu(lum) : o.threshold;
  let dark = 0;
  for (const v of lum) if (v <= t) dark++;
  const inverted = o.invert === "on" ? true : o.invert === "off" ? false : dark > n / 2;
  const bmp = new Bitmap(width, height);
  for (let i = 0; i < n; i++) {
    const isDark = lum[i]! <= t;
    bmp.data[i] = (inverted ? !isDark : isDark) ? 1 : 0;
  }
  const paths = traceBitmap(bmp, { turdsize: o.turdsize, opttolerance: o.opttolerance, optcurve: true });
  const segs = getPaths(paths);

  let polylines: Polyline[] = segs.map((path) => {
    const pts: Pt[] = [];
    let cur: Pt | null = null;
    for (const s of path) {
      if (s.type === "POINT") { cur = [s.x, s.y]; pts.push(cur); }
      else if (cur) {
        const p0 = cur, p1: Pt = [s.x1, s.y1], p2: Pt = [s.x2, s.y2], p3: Pt = [s.x, s.y];
        const steps = Math.max(4, Math.min(24, Math.ceil(Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) / 3)));
        for (let i = 1; i <= steps; i++) pts.push(cubic(p0, p1, p2, p3, i / steps));
        cur = p3;
      }
    }
    const f = pts[0], l = pts[pts.length - 1];
    if (f && l && pts.length > 1 && Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-6) pts.pop();
    return { points: pts, closed: true };
  }).filter((p) => p.points.length > 1);

  let nodeCount = polylines.reduce((a, p) => a + p.points.length, 0);
  let simplified = false;
  if (nodeCount > 2000) {
    const eps = nodeCount > 20000 ? 0.75 : 0.35;
    polylines = polylines.map((p) => ({ ...p, points: douglasPeucker(p.points, eps) }))
      .filter((p) => p.points.length > 1);
    nodeCount = polylines.reduce((a, p) => a + p.points.length, 0);
    simplified = true;
  }

  const duplicates = countDuplicateSegments(polylines);
  const warnings: string[] = [];
  if (colorfulness(data, n) > 0.15)
    warnings.push("This image has a lot of grey or color. Results may be poor — try a cleaner black-and-white screenshot or adjust the threshold.");
  if (nodeCount > NODE_WARN)
    warnings.push(`${nodeCount.toLocaleString()} nodes — this may be heavy for some GRBL controllers.`);
  if (duplicates > 0)
    warnings.push(`${duplicates} duplicate edge segment${duplicates === 1 ? "" : "s"} detected. Each wall is traced as two outlines (inner + outer); the laser will cut both.`);

  const f = (v: number) => +v.toFixed(2);
  const d = polylines.map((p) => "M" + p.points.map((q) => `${f(q[0])} ${f(q[1])}`).join(" L") + (p.closed ? " Z" : "")).join(" ");
  // 1 px = 0.2645833 mm (96 DPI)
  const mmW = f(width * 0.2645833), mmH = f(height * 0.2645833);
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${mmW}mm" height="${mmH}mm" viewBox="0 0 ${width} ${height}"><path d="${d}" fill="none" stroke="#000000" stroke-width="0.04" vector-effect="non-scaling-stroke"/></svg>`;

  return { svg, polylines, width, height, nodeCount, usedThreshold: t, inverted, duplicates, simplified, warnings };
}

export async function toDxf(r: VectorResult): Promise<string> {
  const mod = await import("dxf-writer");
  const Drawing = (mod as unknown as { default: new () => DxfDrawing }).default ?? (mod as unknown as new () => DxfDrawing);
  const d = new Drawing();
  d.setUnits("Millimeters");
  const s = 0.2645833;
  for (const p of r.polylines) {
    // DXF Y axis points up; flip.
    d.drawPolyline(p.points.map((q) => [q[0] * s, (r.height - q[1]) * s]), p.closed);
  }
  d.generateAutocadExtras();
  return d.toDxfString();
}

interface DxfDrawing {
  setUnits(u: string): void;
  drawPolyline(pts: number[][], closed?: boolean): void;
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
  const g = c.getContext("2d")!;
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
