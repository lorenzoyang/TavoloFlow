import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPhone } from "../src/lib/phone.ts";

test("phone display groups Italian mobiles as 3xx xxx xxxx, with or without +39", () => {
  assert.equal(formatPhone("3331234567"), "333 123 4567");
  assert.equal(formatPhone("+393331234567"), "+39 333 123 4567");
  // The first mobile numbers had nine digits.
  assert.equal(formatPhone("333123456"), "333 123 456");
});

test("phone display splits Italian landlines only after their area code", () => {
  assert.equal(formatPhone("0574123456"), "0574 123456");
  assert.equal(formatPhone("0551234567"), "055 1234567");
  assert.equal(formatPhone("0212345678"), "02 12345678");
  assert.equal(formatPhone("0612345678"), "06 12345678");
  assert.equal(formatPhone("+390574123456"), "+39 0574 123456");
  // 0549 is a four-digit code that begins like no shorter one (054 is not an area code).
  assert.equal(formatPhone("0549123456"), "0549 123456");
});

test("phone display keeps foreign, unusual and already spaced numbers as received", () => {
  assert.equal(formatPhone("+14155552671"), "+14155552671");
  assert.equal(formatPhone("+8613812345678"), "+8613812345678");
  assert.equal(formatPhone("+390012345678"), "+390012345678");
  assert.equal(formatPhone("800123456"), "800123456");
  assert.equal(formatPhone("33312345678"), "33312345678");
  assert.equal(formatPhone("1234567"), "1234567");
  assert.equal(formatPhone("+39 0574 123456"), "+39 0574 123456");
});
