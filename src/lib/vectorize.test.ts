import { describe, it, expect } from "vitest";
import {
  countDuplicateSegments,
  deduplicateSegments,
  douglasPeucker,
  otsu,
  removeSpecks,
  toAutoCadR12,
  toDxf,
  vectorize,
  zhangSuenThinning,
  type VectorResult,
} from "./vectorize";

function imageFromRects(width: number, height: number, rects: [number, number, number, number][]): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 255;
    data[i * 4 + 1] = 255;
    data[i * 4 + 2] = 255;
    data[i * 4 + 3] = 255;
  }
  for (const [left, top, right, bottom] of rects) {
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const i = (y * width + x) * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
      }
    }
  }
  return { data, width, height } as ImageData;
}

describe("vectorize helpers", () => {
  it("otsu splits a bimodal image between the two tones", () => {
    const lum = new Uint8Array([...Array(50).fill(20), ...Array(50).fill(230)]);
    const t = otsu(lum);
    expect(t).toBeGreaterThanOrEqual(20);
    expect(t).toBeLessThan(230);
  });

  it("douglas-peucker removes collinear points", () => {
    expect(douglasPeucker([[0, 0], [1, 0], [2, 0], [3, 0]], 0.1)).toEqual([[0, 0], [3, 0]]);
  });

  it("detects duplicate edges across polylines", () => {
    const a = { points: [[0, 0], [10, 0]] as [number, number][], closed: false };
    const b = { points: [[10, 0], [0, 0]] as [number, number][], closed: false };
    expect(countDuplicateSegments([a, b])).toBe(1);
  });

  it("removes duplicate segments instead of only reporting them", () => {
    const a = { points: [[0, 0], [10, 0]] as [number, number][], closed: false };
    const b = { points: [[10, 0], [0, 0]] as [number, number][], closed: false };
    const result = deduplicateSegments([a, b]);
    expect(result.removed).toBe(1);
    expect(result.polylines).toHaveLength(1);
    expect(countDuplicateSegments(result.polylines)).toBe(0);
  });

  it("thins a thick horizontal wall to one pixel-wide centerline", () => {
    const width = 30, height = 20;
    const pixels = new Uint8Array(width * height);
    for (let y = 7; y <= 12; y++) {
      for (let x = 4; x <= 25; x++) pixels[y * width + x] = 1;
    }
    const skeleton = zhangSuenThinning(pixels, width, height);
    for (let x = 10; x <= 19; x++) {
      let rows = 0;
      for (let y = 0; y < height; y++) if (skeleton[y * width + x]) rows++;
      expect(rows).toBe(1);
    }
  });

  it("removes dots smaller than the chosen speck size but keeps larger strokes", () => {
    const pixels = new Uint8Array(100);
    pixels[11] = 1;
    pixels[55] = 1;
    pixels[56] = 1;
    const cleaned = removeSpecks(pixels, 10, 10, 2);
    expect(cleaned[11]).toBe(0);
    expect(cleaned[55]).toBe(1);
    expect(cleaned[56]).toBe(1);
    expect(removeSpecks(pixels, 10, 10, 0)[11]).toBe(1);
  });

  it("thins walls touching the image edge instead of retaining a thick border", () => {
    const pixels = new Uint8Array(30 * 20);
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 30; x++) pixels[y * 30 + x] = 1;
    }
    const skeleton = zhangSuenThinning(pixels, 30, 20);
    expect(Array.from({ length: 20 }, (_, y) => skeleton[y * 30 + 15] ?? 0).reduce((a, b) => a + b, 0)).toBe(1);
  });
});

describe("single-line vector output", () => {
  it("converts six thick wall strokes into six open paths, not twelve outlines", async () => {
    const image = imageFromRects(120, 110, [
      [10, 5, 105, 9],
      [10, 22, 105, 26],
      [10, 39, 105, 43],
      [10, 56, 105, 60],
      [10, 73, 105, 77],
      [10, 90, 105, 94],
    ]);
    const result = await vectorize(image, {
      autoThreshold: true,
      threshold: 128,
      lineColor: "auto",
      turdsize: 2,
      opttolerance: 0.2,
    });
    expect(result.polylines).toHaveLength(6);
    expect(result.polylines.every((path) => !path.closed)).toBe(true);
    expect(result.svg.match(/<path /g)).toHaveLength(6);
    expect(result.svg).not.toContain(" Z");
    expect(result.svg).toContain('fill="none" stroke="#000" stroke-width="0.1"');
    expect(result.duplicatesRemoved).toBe(0);
  });

  it("converts a thick rectangular room outline into one centerline loop", async () => {
    const image = imageFromRects(80, 70, [
      [10, 10, 65, 14],
      [10, 50, 65, 54],
      [10, 10, 14, 54],
      [61, 10, 65, 54],
    ]);
    const result = await vectorize(image, {
      autoThreshold: true,
      threshold: 128,
      lineColor: "dark",
      turdsize: 2,
      opttolerance: 0.2,
    });
    expect(result.polylines).toHaveLength(1);
    expect(result.polylines[0]?.closed).toBe(false);
    const points = result.polylines[0]?.points ?? [];
    expect(points[0]).toEqual(points.at(-1));
    expect(result.svg).not.toContain(" Z");
    expect(result.svg.match(/<path /g)).toHaveLength(1);
  });

  it("automatically detects light lines on a dark background", async () => {
    const image = imageFromRects(80, 60, [[10, 28, 70, 32]]);
    for (let i = 0; i < image.data.length; i += 4) {
      const value = 255 - (image.data[i] ?? 0);
      image.data[i] = value;
      image.data[i + 1] = value;
      image.data[i + 2] = value;
    }
    const result = await vectorize(image, { autoThreshold: true, threshold: 128, lineColor: "auto", turdsize: 2, opttolerance: 0.2 });
    expect(result.inverted).toBe(true);
    expect(result.polylines).toHaveLength(1);
    expect(result.polylines[0]?.closed).toBe(false);
  });

  it("applies the manual threshold to gray source lines", async () => {
    const image = imageFromRects(80, 60, [[10, 28, 70, 32]]);
    for (let i = 0; i < image.data.length; i += 4) {
      if (image.data[i] !== 0) continue;
      image.data[i] = 180;
      image.data[i + 1] = 180;
      image.data[i + 2] = 180;
    }
    const options = { autoThreshold: false, threshold: 128, lineColor: "dark" as const, turdsize: 2, opttolerance: 0.2 };
    expect((await vectorize(image, options)).polylines).toHaveLength(0);
    expect((await vectorize(image, { ...options, threshold: 200 })).polylines).toHaveLength(1);
  });

  it("exports DXF with an AutoCAD R12 version marker", async () => {
    const result: VectorResult = {
      svg: "",
      polylines: [{ points: [[0, 0], [10, 0]], closed: false }],
      width: 20,
      height: 20,
      nodeCount: 2,
      usedThreshold: 128,
      inverted: false,
      duplicatesRemoved: 0,
      simplified: false,
      warnings: [],
    };
    const dxf = await toDxf(result);
    expect(dxf).toMatch(/\$ACADVER[\r\n]+1[\r\n]+AC1009/);
    expect(dxf).not.toContain("AC1021");
    expect(dxf).toContain("\nLINE\n");
    expect(dxf).not.toContain("LWPOLYLINE");
    expect(toAutoCadR12("$ACADVER\n1\nAC1021")).toBe("$ACADVER\n1\nAC1009");
  });
});
