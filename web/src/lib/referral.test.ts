import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cleanDeviceId,
  cleanRefCode,
  parseStoredRef,
  pickRef,
  playLinkWithRef,
  REF_KEEP_MS,
  refCookieString,
  refFromCookieHeader,
} from "./referral.ts";

const NOW = Date.parse("2026-12-23T12:00:00Z");

describe("referral capture", () => {
  it("cleans codes", () => {
    assert.equal(cleanRefCode("priya7"), "PRIYA7");
    assert.equal(cleanRefCode("abc"), null);
    assert.equal(cleanRefCode("A".repeat(21)), null);
    assert.equal(cleanRefCode("ab-cd"), null);
    assert.equal(cleanRefCode(null), null);
  });

  it("first code wins, kept 30 days", () => {
    const first = pickRef(null, "priya7", NOW);
    assert.deepEqual(first, { code: "PRIYA7", at: NOW });
    assert.deepEqual(pickRef(first, "OTHER1", NOW + 1000), first);
    const cookie = `x=1; rv_ref=PRIYA7.${NOW}; y=2`;
    assert.deepEqual(refFromCookieHeader(cookie, NOW + REF_KEEP_MS - 1), { code: "PRIYA7", at: NOW });
    assert.equal(refFromCookieHeader(cookie, NOW + REF_KEEP_MS), null);
    assert.equal(parseStoredRef("garbage", NOW), null);
    assert.equal(parseStoredRef(`PRIYA7.${NOW + 10 * 60_000}`, NOW), null); // from the future
  });

  it("cookie lives on the parent domain and counts down from the first visit", () => {
    const s = refCookieString({ code: "PRIYA7", at: NOW }, NOW + 24 * 3600_000, "nrighar.3pandalabs.com", true);
    assert.match(s, /^rv_ref=PRIYA7\.\d+; Max-Age=2505600; Path=\/; Domain=nrighar\.3pandalabs\.com; SameSite=Lax; Secure$/);
    assert.doesNotMatch(refCookieString({ code: "PRIYA7", at: NOW }, NOW, "localhost", false), /Domain|Secure/);
  });

  it("adds the install referrer to Play links only", () => {
    assert.equal(
      playLinkWithRef("https://play.google.com/store/apps/details?id=com.example", "PRIYA7"),
      "https://play.google.com/store/apps/details?id=com.example&referrer=ref%3DPRIYA7",
    );
    assert.equal(playLinkWithRef("https://example.com/x", "PRIYA7"), "https://example.com/x");
  });

  it("device ids", () => {
    assert.equal(cleanDeviceId("abcdefghij0123456789"), "abcdefghij0123456789");
    assert.equal(cleanDeviceId("short"), null);
    assert.equal(cleanDeviceId(42), null);
  });
});
