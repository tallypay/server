import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Hono } from "hono";
import { tallypay } from "./hono.js";

const baseConfig = {
  facilitatorUrl: "http://127.0.0.1:9999",
  payTo: "0xmerchant",
  price: "1000",
  network: "eip155:8453",
  asset: "USDC",
  description: "test",
};

function mockFacilitatorFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Parameters<typeof fetch>[0]) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.includes("/verify")) {
        return new Response(JSON.stringify({ valid: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/settle")) {
        return new Response(
          JSON.stringify({ settled: true, txHash: "0xabc123" }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      }
      return new Response("not found", { status: 404 });
    }),
  );
}

describe("tallypay Hono middleware", () => {
  beforeEach(() => {
    mockFacilitatorFetch();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns 402 when unsigned", async () => {
    const app = new Hono();
    app.use("/api/premium/*", tallypay(baseConfig));
    app.get("/api/premium/resource", (c) => c.json({ ok: true }));

    const res = await app.request("http://localhost/api/premium/resource");
    expect(res.status).toBe(402);
    expect(res.headers.get("payment-required")).toBeTruthy();
    expect(res.headers.get("x-trace-id")).toBeTruthy();
  });

  it("reaches handler after payment-signature", async () => {
    const app = new Hono();
    app.use("/api/premium/*", tallypay(baseConfig));
    app.get("/api/premium/resource", (c) => c.json({ hono: true }));

    const res = await app.request("http://localhost/api/premium/resource", {
      headers: { "payment-signature": "sig" },
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ hono: true });
  });
});
