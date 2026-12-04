import React from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpinningGlobe } from "./SpinningGlobe";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SpinningGlobe", () => {
  it("renders nothing and makes no external requests", () => {
    const { container } = render(<SpinningGlobe />);
    expect(container.firstChild).toBeNull();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
