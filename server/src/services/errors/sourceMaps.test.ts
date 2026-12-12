import { describe, expect, it } from "vitest";
import { decodeSourceMap, lookupOriginalPosition } from "./sourceMaps.js";

describe("sourceMaps VLQ decoder", () => {
  it("decodes a v3 source map and returns original position with context lines", () => {
    // Generated line 1: col 0 -> src 0, line 2 (0-based 1), col 4, name 0 ("crash")
    // VLQ: 0=A, 0=A, +1=C, +4=I, 0=A -> "AACIA"
    const map = JSON.stringify({
      version: 3,
      sources: ["src/pages/Chat.ts"],
      sourcesContent: [
        [
          "export function render() {",
          "  const x = crash();",
          "  return x;",
          "}",
        ].join("\n"),
      ],
      names: ["crash"],
      mappings: "AACIA",
    });

    const decoded = decodeSourceMap(map);
    expect(decoded).not.toBeNull();
    const pos = lookupOriginalPosition(decoded!, 1, 1);
    expect(pos).toEqual({
      source: "src/pages/Chat.ts",
      line: 2,
      column: 5,
      name: "crash",
      pre_context: ["export function render() {"],
      context_line: "  const x = crash();",
      post_context: ["  return x;", "}"],
    });
  });

  it("returns null for invalid JSON or non-v3 maps", () => {
    expect(decodeSourceMap("{bad")).toBeNull();
    expect(decodeSourceMap(JSON.stringify({ version: 2, mappings: "" }))).toBeNull();
  });
});
