import assert from "node:assert/strict";
import test from "node:test";
import { HttpsError } from "firebase-functions/v2/https";
import { formatSequenceNumber, nextSequenceValue } from "../sequence.js";

test("starts sequential numbers at 0001 and pads later values", () => {
  assert.equal(formatSequenceNumber(nextSequenceValue({ exists: false })), "0001");
  assert.equal(
    formatSequenceNumber(nextSequenceValue({ exists: true, get: () => 8 })),
    "0009"
  );
  assert.equal(formatSequenceNumber(10000), "10000");
});

test("rejects invalid and exhausted document number sequences", () => {
  for (const value of [-1, 1.5, Number.MAX_SAFE_INTEGER, "2"]) {
    assert.throws(
      () => nextSequenceValue({ exists: true, get: () => value }),
      (error) => error instanceof HttpsError && error.code === "internal"
    );
  }
  assert.throws(
    () => formatSequenceNumber(0),
    (error) => error instanceof HttpsError && error.code === "internal"
  );
});
