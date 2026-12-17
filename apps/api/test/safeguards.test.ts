import assert from "node:assert/strict";
import { test } from "node:test";
import type { Request, Response } from "express";
import { configuration } from "../src/config.js";
import { redirectLimit } from "../src/rate-limit.js";
import { VisitBuffer } from "../src/modules/analytics/visits.js";

test("resource limits accept only positive integers", () => {
  for (const value of ["", "0", "-1", "2.5", "NaN"]) {
    assert.throws(() => configuration({ RESOURCE_LIMIT: value }), /RESOURCE_LIMIT/);
  }
  assert.equal(configuration({ RESOURCE_LIMIT: "7" }).resourceLimit, 7);
});

test("redirect throttling is temporary and isolated by peer", t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 15) });
  const check = redirectLimit();
  let allowed = 0;
  let limited = 0;
  let delay = "";
  const response = {
    set(header: string, value: string) {
      assert.equal(header, "Retry-After");
      delay = value;
    },
    status(code: number) {
      assert.equal(code, 429);
      limited++;
      return this;
    },
    json() {},
  } as unknown as Response;
  const send = (ip: string) => check({ ip } as Request, response, () => { allowed++; });
  for (let i = 0; i < 1501; i++) send("192.0.2.1");
  assert.equal(allowed, 1500);
  assert.equal(limited, 1);
  assert.equal(delay, "10");
  send("192.0.2.2");
  t.mock.timers.tick(10000);
  send("192.0.2.1");
  assert.equal(allowed, 1502);
});

test("shutdown drains pending counts once across a UTC day change", async () => {
  const batches: unknown[] = [];
  const visits = new VisitBuffer(async batch => { batches.push(batch); });
  const drain = visits.start();
  const before = new Date("2026-12-31T23:59:59.999Z");
  visits.record("link", before);
  visits.record("link", before);
  const flushing = visits.flush();
  visits.record("link", new Date(before.getTime() + 1));
  await drain();
  await flushing;
  assert.deepEqual(batches, [
    [{ linkId: "link", date: "2026-12-31", visits: 2 }],
    [{ linkId: "link", date: "2027-01-01", visits: 1 }],
  ]);
  assert.equal(visits.metrics().pending, 0);
});
