import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(__dirname, "..", "assets", "icons");
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("launcher icons", () => {
  it("forge.png is a 256x256 PNG", () => {
    const b = readFileSync(join(dir, "forge.png"));
    expect(b.subarray(0, 8).equals(PNG_SIG)).toBe(true);
    expect(b.readUInt32BE(16)).toBe(256);
    expect(b.readUInt32BE(20)).toBe(256);
  });

  it("forge.ico holds PNG entries", () => {
    const b = readFileSync(join(dir, "forge.ico"));
    expect([...b.subarray(0, 4)]).toEqual([0, 0, 1, 0]);
    const count = b.readUInt16LE(4);
    expect(count).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < count; i++) {
      const size = b.readUInt32LE(6 + i * 16 + 8);
      const offset = b.readUInt32LE(6 + i * 16 + 12);
      expect(offset + size).toBeLessThanOrEqual(b.length);
      expect(b.subarray(offset, offset + 8).equals(PNG_SIG)).toBe(true);
    }
  });

  it("forge.icns has a consistent length and an ic08 chunk", () => {
    const b = readFileSync(join(dir, "forge.icns"));
    expect(b.subarray(0, 4).toString("ascii")).toBe("icns");
    expect(b.readUInt32BE(4)).toBe(b.length);
    let found = false;
    for (let p = 8; p + 8 <= b.length; ) {
      const type = b.subarray(p, p + 4).toString("ascii");
      const len = b.readUInt32BE(p + 4);
      if (type === "ic08") found = true;
      p += len;
    }
    expect(found).toBe(true);
  });
});
