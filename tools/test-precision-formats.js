"use strict";
const assert = require("node:assert/strict");
const { FORMATS, encode, decode, limits, parseDecimal } = require("../assets/precision-formats.js");

const examples = [
  ["fp16", 13.25, 13.25, "0100101010100000"],
  ["bf16", 13.25, 13.25, "0100000101010100"],
  ["e4m3", 13.25, 13, "01010101"],
  ["e5m2", 13.25, 14, "01001011"],
  ["e2m1", 13.25, 6, "0111"],
  ["fp16", 0.1, 0.0999755859375],
  ["bf16", 0.1, 0.10009765625],
  ["e4m3", 0.1, 0.1015625],
  ["e5m2", 0.1, 0.09375],
  ["e2m1", 0.1, 0]
];
for (const [key, value, expected, bits] of examples) {
  const actual = encode(value, key);
  assert.equal(actual.value, expected, key + ": " + value);
  if (bits) assert.equal(actual.bits, bits);
}

let encodingsChecked = 0;
for (const [key, f] of Object.entries(FORMATS)) {
  const range = limits(key);
  assert(Object.is(encode(-0, key).value, -0), key + " negative zero");
  assert(Object.is(encode(0, key).value, 0), key + " positive zero");
  assert.equal(encode(range.minSubnormal, key).category, "subnormal");
  assert.equal(encode(range.minNormal, key).category, "normal");
  assert.equal(encode(range.minSubnormal / 2, key).value, 0, key + " zero midpoint");
  assert(Object.is(encode(-range.minSubnormal / 2, key).value, -0));
  assert.equal(encode(range.minSubnormal * 1.5, key).value, range.minSubnormal * 2, key + " odd midpoint");
  assert.equal(encode(range.minNormal - range.minSubnormal / 2, key).value, range.minNormal, key + " normal boundary midpoint");
  assert.equal(encode(range.max * 2, key).value, range.max);
  assert.equal(encode(-range.max * 2, key).value, -range.max);
  assert.equal(encode(range.max * 2, key).saturated, true);
  assert.equal(encode(range.max, key).saturated, false);

  // Every finite encoding, including both signed zeros, round-trips exactly.
  for (let raw = 0; raw < 2 ** (1 + f.exponentBits + f.fractionBits); raw += 1) {
    const decoded = decode(raw, key);
    if (!Number.isFinite(decoded)) continue;
    assert.equal(encode(decoded, key).raw, raw, key + " raw=" + raw);
    encodingsChecked += 1;
  }
  assert.throws(() => encode(Infinity, key), TypeError);
  assert.throws(() => encode(NaN, key), TypeError);
  assert.throws(() => encode("0", key), TypeError);
  assert.throws(() => decode(-1, key), RangeError);
}

assert.equal(encode(13.5, "e4m3").value, 14);
assert.equal(encode(12.5, "e4m3").value, 12);
assert.equal(encode(13, "e5m2").value, 12);
assert.equal(encode(15, "e5m2").value, 16);
assert.equal(encode(-13.5, "e4m3").value, -14);
assert.equal(encode(1 + 2 ** -11, "fp16").value, 1);
assert.equal(encode(1 + 3 * 2 ** -11, "fp16").value, 1 + 2 ** -9);
assert.equal(decode(0x7c00, "fp16"), Infinity);
assert.equal(decode(0xfc00, "fp16"), -Infinity);
assert(Number.isNaN(decode(0x7e00, "fp16")));
assert(Number.isNaN(decode(0x7f, "e4m3")));
assert.equal(decode(0x7e, "e4m3"), 448);
assert.equal(decode(0x7, "e2m1"), 6);
assert.equal(decode(0xf, "e2m1"), -6);
for (const text of ["", " ", "Infinity", "NaN", "1e309", "0x10", "hello", "1e-999"]) assert(parseDecimal(text).error, text);
assert.equal(parseDecimal("13.25").value, 13.25);
assert.equal(parseDecimal(".5").value, 0.5);
assert.equal(parseDecimal(" 1e-8 ").value, 1e-8);
assert(Object.is(parseDecimal("-0").value, -0));
assert.equal(parseDecimal("0e-999").value, 0);
assert.throws(() => encode(1, "unknown"), RangeError);
console.log(`Precision lab passed: ${examples.length} example conversions; ${encodingsChecked} finite encodings; signed zero, subnormal/normal boundaries, ties-to-even, saturation, special decoding and invalid-input checks.`);
