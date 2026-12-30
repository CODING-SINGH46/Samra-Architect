import assert from "node:assert/strict";
import test from "node:test";
import { HttpsError } from "firebase-functions/v2/https";
import {
  calculateQuote,
  createBookingAccessToken,
  hasBookingAccess,
  hashBookingAccessToken,
  hashUtr,
  validateBookingId,
  validateBookingInput,
  validatePaymentInput,
  validateScreenshotMetadata
} from "../booking-validation.js";

test("public booking access tokens are secret, scoped to a booking, and securely verifiable", () => {
  const token = createBookingAccessToken();
  const booking = { accessTokenHash: hashBookingAccessToken(token).toString("hex") };
  const wrongToken = `${token[0] === "a" ? "b" : "a"}${token.slice(1)}`;
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(hasBookingAccess(booking, token), true);
  assert.equal(hasBookingAccess(booking, wrongToken), false);
  assert.equal(hasBookingAccess(booking, undefined), false);
  assert.equal(hasBookingAccess({ ownerUid: "legacy-user" }, undefined, { uid: "legacy-user" }), true);
});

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

test("applies GST to new quotes with inclusive and exclusive rounding", () => {
  const service = {
    id: "consultation", name: "Consultation", active: true, price: 100, priceType: "fixed"
  };
  const inclusive = calculateQuote(service, undefined, {
    gstEnabled: true, taxInclusive: true, gstRate: 18
  });
  assert.equal(inclusive.subtotalPaise, 8475);
  assert.equal(inclusive.gstPaise, 1525);
  assert.equal(inclusive.totalPaise, 10000);
  assert.equal(inclusive.cgstPaise + inclusive.sgstPaise, inclusive.gstPaise);

  const exclusive = calculateQuote(service, undefined, {
    gstEnabled: true, taxInclusive: false, gstRate: 18
  });
  assert.equal(exclusive.subtotalPaise, 10000);
  assert.equal(exclusive.gstPaise, 1800);
  assert.equal(exclusive.totalPaise, 11800);

  const withoutGst = calculateQuote(service);
  assert.equal(withoutGst.totalPaise, 10000);
  assert.equal(withoutGst.gstPaise, 0);
});

test("validates booking references and payment evidence", () => {
  const bookingId = "a".repeat(20);
  assert.equal(validateBookingId(bookingId), bookingId);
  assert.throws(() => validateBookingId("short"), HttpsError);
  const screenshotData = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");

  const payment = validatePaymentInput({
    bookingId,
    accessToken: "a".repeat(43),
    utrNumber: "123456789012",
    paymentDateTime: new Date().toISOString(),
    screenshotId: "b".repeat(32),
    screenshotExtension: "png",
    screenshotData
  });
  assert.equal(payment.utrNumber, "123456789012");
  assert.equal(payment.accessToken, "a".repeat(43));
  assert.equal(
    validatePaymentInput({
      bookingId,
      utrNumber: "NEFT-202612250001",
      paymentDateTime: new Date().toISOString(),
      screenshotId: "c".repeat(32),
      screenshotExtension: "png",
      screenshotData
    }).utrNumber,
    "NEFT-202612250001"
  );
  assert.throws(
    () => validatePaymentInput({
      bookingId,
      utrNumber: "short",
      paymentDateTime: new Date().toISOString(),
      screenshotId: "d".repeat(32),
      screenshotExtension: "png",
      screenshotData
    }),
    HttpsError
  );
  assert.ok(payment.paymentTime instanceof Date);
  assert.deepEqual(
    validateScreenshotMetadata({ size: "1024", contentType: "image/png" }, "png"),
    { size: 1024, contentType: "image/png" }
  );
  assert.throws(
    () => validateScreenshotMetadata({ size: 6 * 1024 * 1024, contentType: "image/png" }, "png"),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
  assert.throws(
    () => validatePaymentInput({
      bookingId,
      utrNumber: "123456789012",
      paymentDateTime: new Date().toISOString(),
      screenshotId: "e".repeat(32),
      screenshotExtension: "png",
      screenshotData: Buffer.from("not a PNG").toString("base64")
    }),
    HttpsError
  );
});

test("hashes UTR values deterministically without storing them as deduplication keys", () => {
  assert.equal(hashUtr("123456789012"), hashUtr("123456789012"));
  assert.equal(hashUtr("neft-202612250001"), hashUtr("NEFT-202612250001"));
  assert.notEqual(hashUtr("123456789012"), hashUtr("123456789013"));
});
