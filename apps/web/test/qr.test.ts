import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultDesign, linkRequests, listQuery } from "@smart-qr/shared";
import { scanRisk, staticTarget } from "../src/qr.js";

test("static QR preserves exact URL spelling and bounds payload bytes", () => {
  const target = "https://Example.test/旅?q=TeSt%20url#hash";
  assert.equal(staticTarget(target), target);
  for (const invalid of ["javascript:bad", "https://", "https://a:b@example.test/",
    "http://x.test/a b", "https://example.test/" + "旅".repeat(680)]) {
    assert.equal(staticTarget(invalid), "");
  }
});

test("light backgrounds with dark modules scan more reliably than inverted or pale designs", () => {
  assert.equal(scanRisk(defaultDesign), false);
  assert.equal(scanRisk({ foreground: "#FFFFFF", background: "#000000" }), true);
  assert.equal(scanRisk({ foreground: "#BBDDFF", background: "#FFFFFF" }), true);
});

test("QR payloads permit only color settings and partial updates preserve omitted colors", () => {
  const { createQr, updateQr } = linkRequests("https://go.test");
  const input = { name: "Menu", destinationUrl: "https://cafe.test/" };
  assert.deepEqual(createQr.parse(input).designConfig, defaultDesign);
  assert.deepEqual(updateQr.parse({ name: "Winter menu" }), { name: "Winter menu" });
  for (const designConfig of [null, {}, { ...defaultDesign, foreground: "url(https://bad.test)" },
    { ...defaultDesign, svg: "<svg/>" }]) {
    assert.equal(createQr.safeParse({ ...input, designConfig }).success, false);
    assert.equal(updateQr.safeParse({ designConfig }).success, false);
  }
  for (const data of [{}, { status: "ACTIVE" }, { linkId: "other" }, { userId: "other" }]) {
    assert.equal(updateQr.safeParse(data).success, false);
  }
  assert.equal(listQuery.safeParse({ status: "RETIRED" }).success, false);
  assert.equal(listQuery.safeParse({ q: "a".repeat(121) }).success, false);
});
