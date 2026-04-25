import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import request from "supertest";
import { tallypay } from "./express.js";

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

describe("tallypay Express middleware", () => {
  beforeEach(() => {
    mockFacilitatorFetch();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("returns 402 with payment-required and x-trace-id when unsigned", async () => {
    const app = express();
    app.use("/api/premium", tallypay(baseConfig));
    app.get("/api/premium", (_req, res) => res.json({ ok: true }));

    const res = await request(app).get("/api/premium");

    expect(res.status).toBe(402);
    expect(res.headers["payment-required"]).toBeDefined();
    expect(res.headers["x-trace-id"]).toBeDefined();
    expect(res.body.accepts?.[0]?.payTo).toBe("0xmerchant");
  });

  it("runs verify/settle and reaches the route with payment-signature", async () => {
    const app = express();
    app.use("/api/premium", tallypay(baseConfig));
    app.get("/api/premium", (_req, res) => res.json({ paid: true }));

    const res = await request(app)
      .get("/api/premium")
      .set("payment-signature", "dummy-sig");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ paid: true });
    expect(res.headers["x-trace-id"]).toBeDefined();
  });

  it("returns 402 when verification fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Parameters<typeof fetch>[0]) => {
        const url = typeof input === "string" ? input : (input as Request).url;
        if (url.includes("/verify")) {
          return new Response(JSON.stringify({ valid: false, reason: "bad" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("no", { status: 404 });
      }),
    );

    const app = express();
    app.use("/api/premium", tallypay(baseConfig));
    app.get("/api/premium", (_req, res) => res.json({ ok: true }));

    const res = await request(app)
      .get("/api/premium")
      .set("payment-signature", "sig");

    expect(res.status).toBe(402);
    expect(res.body.error).toMatch(/verification/i);
  });
});
