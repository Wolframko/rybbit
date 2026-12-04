import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserLocationMap } from "./UserLocationMap";

let client: QueryClient;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});

describe("UserLocationMap", () => {
  it("renders nothing and makes no external geocoding requests", () => {
    const { container } = render(
      <QueryClientProvider client={client}>
        <UserLocationMap country="ES" region="ES-MD" city="Madrid" />
      </QueryClientProvider>
    );
    expect(container.firstChild).toBeNull();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
