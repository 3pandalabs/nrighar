import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ACTIVATION_DAYS,
  activatedInTime,
  BURST_MAX,
  cleanRefCode,
  isQualified,
  looksLikeRealProperty,
  networkPrefix,
  shouldTag,
  signupFlag,
} from "./policy.js";

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date("2026-12-01T10:00:00Z");
const at = (days: number, extraMs = 0) => new Date(T0.getTime() + days * DAY + extraMs);

describe("referral codes", () => {
  it("uppercases and validates A-Z0-9, 4-20 long", () => {
    assert.equal(cleanRefCode("abc123"), "ABC123");
    assert.equal(cleanRefCode(" priya7 "), "PRIYA7");
    assert.equal(cleanRefCode("ABC"), null);
    assert.equal(cleanRefCode("A".repeat(20)), "A".repeat(20));
    assert.equal(cleanRefCode("A".repeat(21)), null);
    assert.equal(cleanRefCode("AB-12"), null);
    assert.equal(cleanRefCode(42), null);
    assert.equal(cleanRefCode(undefined), null);
  });

  it("tags when the counter is down, not when it says inactive", () => {
    assert.equal(shouldTag("error"), true);
    assert.equal(shouldTag({ active: true }), true);
    assert.equal(shouldTag({ active: false }), false);
  });
});

describe("fraud flags at sign-up", () => {
  it("same device wins, then IP burst flags the extras past 10", () => {
    assert.equal(BURST_MAX, 10);
    assert.equal(signupFlag({ knownDevice: false, earlierFromNetwork: 0 }), null);
    assert.equal(signupFlag({ knownDevice: true, earlierFromNetwork: 0 }), "same_device");
    assert.equal(signupFlag({ knownDevice: true, earlierFromNetwork: 50 }), "same_device");
    assert.equal(signupFlag({ knownDevice: false, earlierFromNetwork: 9 }), null); // the 10th
    assert.equal(signupFlag({ knownDevice: false, earlierFromNetwork: 10 }), "ip_burst"); // the 11th
  });

  it("hashes the /24 or /48, never the address", () => {
    assert.equal(networkPrefix("203.0.113.77"), "203.0.113.0/24");
    assert.equal(networkPrefix("::ffff:198.51.100.9"), "198.51.100.0/24");
    assert.equal(networkPrefix("2001:db8:abcd:12::1"), "2001:db8:abcd::/48");
    assert.equal(networkPrefix("2001:db8::1"), "2001:db8:0::/48");
    assert.equal(networkPrefix("999.1.1.1"), null);
    assert.equal(networkPrefix("nonsense"), null);
    assert.equal(networkPrefix(""), null);
  });
});

describe("real property data", () => {
  const real = { addressLine1: "Flat 402, Lake View Towers", city: "Pune", state: "Maharashtra", pincode: "411001" };

  it("accepts a plausible Indian address", () => {
    assert.equal(looksLikeRealProperty(real), true);
    assert.equal(looksLikeRealProperty({ ...real, city: "Goa", state: "Goa", pincode: "403 001" }), true);
  });

  it("rejects filler", () => {
    assert.equal(looksLikeRealProperty({ ...real, pincode: "111111" }), false);
    assert.equal(looksLikeRealProperty({ ...real, pincode: "012345" }), false);
    assert.equal(looksLikeRealProperty({ ...real, pincode: "1234" }), false);
    assert.equal(looksLikeRealProperty({ ...real, addressLine1: "test" }), false);
    assert.equal(looksLikeRealProperty({ ...real, addressLine1: "asdfasdf" }), false);
    assert.equal(looksLikeRealProperty({ ...real, addressLine1: "aaaaaa" }), false);
    assert.equal(looksLikeRealProperty({ ...real, addressLine1: "12345678" }), false);
    assert.equal(looksLikeRealProperty({ ...real, city: "xyz" }), false);
    assert.equal(looksLikeRealProperty({ ...real, city: "123" }), false);
    assert.equal(looksLikeRealProperty({ ...real, state: "na" }), false);
  });
});

describe("qualification", () => {
  const base = { refCode: "PRIYA7", createdAt: T0, activatedAt: at(3), refFlagReason: null };

  it("property within 30 days", () => {
    assert.equal(ACTIVATION_DAYS, 30);
    assert.equal(activatedInTime(T0, at(30)), true);
    assert.equal(activatedInTime(T0, at(30, 1)), false);
    assert.equal(activatedInTime(T0, at(0, -1)), false);
    assert.equal(activatedInTime(T0, null), false);
  });

  it("needs a code, in-time activation and no flag", () => {
    assert.equal(isQualified(base), true);
    assert.equal(isQualified({ ...base, refCode: null }), false);
    assert.equal(isQualified({ ...base, activatedAt: at(31) }), false);
    assert.equal(isQualified({ ...base, activatedAt: null }), false);
    assert.equal(isQualified({ ...base, refFlagReason: "same_device" }), false);
    assert.equal(isQualified({ ...base, refFlagReason: "no_real_data" }), false);
  });
});
