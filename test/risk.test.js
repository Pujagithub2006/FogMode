"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { assessConnection } = require("../risk");

const now = new Date("2026-12-20T12:00:00.000Z");
function assess({ delayMinutes = 0, ageMinutes = 1, update = true, buffer = 10, gap = 30 } = {}) {
  return assessConnection({
    firstArrivalAt: "2026-12-20T12:10:00.000Z",
    connectionDepartureAt: new Date(Date.parse("2026-12-20T12:10:00.000Z") + gap * 60000).toISOString(),
    transferBufferMinutes: buffer,
    update: update ? {
      delayMinutes,
      observedAt: new Date(now.getTime() - ageMinutes * 60000).toISOString()
    } : null
  }, now);
}

test("flags a connection when the delay consumes the platform buffer", () => {
  assert.equal(assess({ delayMinutes: 21 }).status, "risk");
});

test("labels a tight but still possible change watch", () => {
  const result = assess({ delayMinutes: 10 });
  assert.equal(result.status, "watch");
  assert.equal(result.usableMinutes, 10);
});

test("only calls a fresh connection workable when there is comfortable slack", () => {
  assert.equal(assess({ delayMinutes: 2 }).status, "safe");
});

test("does not call stale information safe", () => {
  const result = assess({ delayMinutes: 2, ageMinutes: 11 });
  assert.equal(result.status, "uncertain");
  assert.match(result.explanation, /out of date|old/i);
});

test("keeps a stale risk cautious about changing information", () => {
  const result = assess({ delayMinutes: 21, ageMinutes: 14 });
  assert.equal(result.status, "risk");
  assert.match(result.explanation, /old.*newer information could change/i);
});

test("missing updates produce an explicit unknown result", () => {
  assert.equal(assess({ update: false }).status, "unknown");
});

test("invalid schedule data is not assessed as safe", () => {
  const result = assessConnection({
    firstArrivalAt: "not a date",
    connectionDepartureAt: "2026-12-20T13:00:00.000Z",
    transferBufferMinutes: 10,
    update: { delayMinutes: 0, observedAt: now.toISOString() }
  }, now);
  assert.equal(result.status, "unknown");
});
