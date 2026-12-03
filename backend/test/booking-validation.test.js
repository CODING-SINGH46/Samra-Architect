import assert from "node:assert/strict";
import test from "node:test";
import { HttpsError } from "firebase-functions/v2/https";
import {
  calculateQuote,
  hashUtr,
  validateBookingId,
  validateBookingInput,
  validatePaymentInput,
  validateScreenshotMetadata
} from "../booking-validation.js";

test("validates booking fields and normalizes customer contact details", () => {
  assert.deepEqual(
    validateBookingInput({
      name: " Samra Customer ",
      email: "CUSTOMER@example.com",
      phone: "+91 (98765) 43210",
      projectLocation: " Jaipur ",
      serviceId: "front3d",
      areaSqFt: 1250,
      termsAccepted: true
    }),
    {
      name: "Samra Customer",
      email: "customer@example.com",
      phone: "+919876543210",
      projectLocation: "Jaipur",
      serviceId: "front3d",
      areaSqFt: 1250
    }
  );
  assert.throws(
    () => validateBookingInput({
      name: "Customer", email: "customer@example.com", phone: "9876543210",
      serviceId: "ground", termsAccepted: true, price: 1
    }),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
});

test("calculates fixed and per-square-foot quotes in paise", () => {
  assert.equal(
    calculateQuote({
      id: "registry", name: "Registry of Plot", active: true, price: 299, priceType: "fixed"
    }).totalPaise,
    29900
  );
  const quote = calculateQuote({
    id: "front3d", name: "3D Elevation Front", active: true, price: 11, priceType: "perSqft"
  }, 1250);
  assert.equal(quote.unitPricePaise, 1100);
  assert.equal(quote.totalPaise, 1375000);
  assert.throws(
    () => calculateQuote({
      id: "front3d", name: "3D Elevation Front", active: true, price: 11, priceType: "perSqft"
    }),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
});

test("validates booking references and payment evidence", () => {
  const bookingId = "a".repeat(20);
  assert.equal(validateBookingId(bookingId), bookingId);
  assert.throws(() => validateBookingId("short"), HttpsError);

  const payment = validatePaymentInput({
    bookingId,
    utrNumber: "123456789012",
    paymentDateTime: new Date().toISOString(),
    screenshotId: "b".repeat(32),
    screenshotExtension: "png"
  });
  assert.equal(payment.utrNumber, "123456789012");
  assert.ok(payment.paymentTime instanceof Date);
  assert.deepEqual(
    validateScreenshotMetadata({ size: "1024", contentType: "image/png" }, "png"),
    { size: 1024, contentType: "image/png" }
  );
  assert.throws(
    () => validateScreenshotMetadata({ size: 6 * 1024 * 1024, contentType: "image/png" }, "png"),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
});

test("hashes UTR values deterministically without storing them as deduplication keys", () => {
  assert.equal(hashUtr("123456789012"), hashUtr("123456789012"));
  assert.notEqual(hashUtr("123456789012"), hashUtr("123456789013"));
});
