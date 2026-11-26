import { describe, it, expect } from "vitest";
import { otsu, douglasPeucker, countDuplicateSegments } from "./vectorize";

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
});
