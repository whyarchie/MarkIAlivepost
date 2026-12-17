import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import { createDiscoverRateLimiter } from "./discover.rateLimit.ts";
import { DiscoverSearchRequestSchema } from "./discover.schema.ts";

function makeMockReq(ip = "192.0.2.10"): Request {
  return {
    ip,
    socket: { remoteAddress: ip },
  } as unknown as Request;
}

function makeMockRes() {
  const headers: Record<string, string> = {};
  const res = {
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
  } as unknown as Response;
  return { res, headers };
}

describe("discover request schema & rate limiter", () => {
  test("DiscoverSearchRequestSchema strips control chars, normalizes city, and enforces bounds", () => {
    const parsed = DiscoverSearchRequestSchema.parse({
      query: "  diabetes\u0000\u0007   care in Delhi  ",
      city: "   ",
    });

    assert.equal(parsed.query, "diabetes care in Delhi");
    assert.equal(parsed.type, "ALL");
    assert.equal(parsed.city, undefined);

    const withCity = DiscoverSearchRequestSchema.parse({
      query: "best cardiologist",
      type: "DOCTORS",
      city: "  Bengaluru\n ",
    });
    assert.equal(withCity.type, "DOCTORS");
    assert.equal(withCity.city, "Bengaluru");

    assert.throws(() => DiscoverSearchRequestSchema.parse({ query: "hi" }));
    assert.throws(() =>
      DiscoverSearchRequestSchema.parse({ query: "a".repeat(501) }),
    );
  });

  test("createDiscoverRateLimiter enforces per-IP quota and resets after windowMs", () => {
    let fakeNow = 1_000_000;
    const limiter = createDiscoverRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      now: () => fakeNow,
    });

    const req = makeMockReq("203.0.113.5");

    // Request 1 -> allowed
    const r1 = makeMockRes();
    let err1: unknown;
    limiter(req, r1.res, (err) => {
      err1 = err;
    });
    assert.equal(err1, undefined);
    assert.equal(r1.headers["X-RateLimit-Remaining"], "1");

    // Request 2 -> allowed
    const r2 = makeMockRes();
    let err2: unknown;
    limiter(req, r2.res, (err) => {
      err2 = err;
    });
    assert.equal(err2, undefined);
    assert.equal(r2.headers["X-RateLimit-Remaining"], "0");

    // Request 3 -> blocked (429)
    const r3 = makeMockRes();
    let err3: unknown;
    limiter(req, r3.res, (err) => {
      err3 = err;
    });
    assert.equal((err3 as { statusCode?: number })?.statusCode, 429);
    assert.equal(r3.headers["Retry-After"], "60");

    // Advance past window -> allowed again
    fakeNow += 60_001;
    const r4 = makeMockRes();
    let err4: unknown;
    limiter(req, r4.res, (err) => {
      err4 = err;
    });
    assert.equal(err4, undefined);
    assert.equal(r4.headers["X-RateLimit-Remaining"], "1");
  });
});
