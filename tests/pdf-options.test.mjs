import test from "node:test";
import assert from "node:assert/strict";
import {
  MARGINS,
  PAGE_SIZES,
  copyName,
  marginPoints,
  passwordProblem,
} from "../src/features/pdf/options.mjs";

test("passwords every PDF reader encodes the same way are accepted", () => {
  assert.equal(passwordProblem("abcd"), "");
  assert.equal(passwordProblem("P@ss w0rd!#$%^&*()"), "");
  assert.equal(passwordProblem("x".repeat(32)), "");
  assert.equal(passwordProblem("secret12", "secret12"), "");
});

test("unusable passwords are refused with the reason", () => {
  assert.match(passwordProblem(""), /Enter a password/);
  assert.match(passwordProblem("abc"), /at least 4/);
  assert.match(passwordProblem("x".repeat(33)), /at most 32/);
  assert.match(passwordProblem("pässword"), /English letters/);
  assert.match(passwordProblem("پاسورڈ1"), /English letters/);
  assert.match(passwordProblem(" abcd"), /start or end with a space/);
  assert.match(passwordProblem("abcd "), /start or end with a space/);
  assert.match(passwordProblem("secret12", "secret13"), /do not match/);
});

test("page sizes and margins match what the native writer accepts", () => {
  assert.deepEqual(PAGE_SIZES.map((size) => size.id), ["a4", "letter", "legal", "a5", "fit"]);
  assert.ok(MARGINS.every((margin) => margin.points >= 0 && margin.points <= 72));
  assert.equal(marginPoints("none"), 0);
  assert.equal(marginPoints("normal"), 36);
  assert.equal(marginPoints("unknown"), 0);
});

test("copies are named after the original, without doubling the extension", () => {
  assert.equal(copyName("Invoice.pdf", "watermarked"), "Invoice watermarked.pdf");
  assert.equal(copyName("Photo.JPG", "signed"), "Photo signed.pdf");
  assert.equal(copyName("", "signed"), "Document signed.pdf");
  const long = copyName("x".repeat(200), "watermarked");
  assert.ok(long.length <= 100 && long.endsWith(" watermarked.pdf"));
});
