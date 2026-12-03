import assert from "node:assert/strict";
import test from "node:test";
import { HttpsError } from "firebase-functions/v2/https";
import { validatePaymentReviewInput } from "../admin-validation.js";

test("validates admin approval requests", () => {
  const result = validatePaymentReviewInput({
    bookingId: "a".repeat(20),
    decision: "approve"
  });
  assert.deepEqual(result, {
    bookingId: "a".repeat(20),
    decision: "approve",
    reason: ""
  });
});

test("requires a bounded rejection reason and rejects unsupported data", () => {
  assert.deepEqual(
    validatePaymentReviewInput({
      bookingId: "b".repeat(20),
      decision: "reject",
      reason: "Screenshot is unreadable"
    }),
    {
      bookingId: "b".repeat(20),
      decision: "reject",
      reason: "Screenshot is unreadable"
    }
  );
  for (const value of [
    { bookingId: "b".repeat(20), decision: "reject" },
    { bookingId: "b".repeat(20), decision: "reject", reason: " ".repeat(2) },
    { bookingId: "b".repeat(20), decision: "approve", admin: true },
    { bookingId: "short", decision: "approve" },
    { bookingId: "b".repeat(20), decision: "invalid" },
    { bookingId: "b".repeat(20), decision: "reject", reason: "x".repeat(501) }
  ]) {
    assert.throws(
      () => validatePaymentReviewInput(value),
      (error) => error instanceof HttpsError && error.code === "invalid-argument"
    );
  }
});
