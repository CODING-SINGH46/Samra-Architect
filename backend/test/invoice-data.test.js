import assert from "node:assert/strict";
import test from "node:test";
import { HttpsError } from "firebase-functions/v2/https";
import { projectCustomerInvoice } from "../invoice-data.js";

test("projects only issued invoice details and approved payment evidence", () => {
  const issuedAt = new Date("2026-12-03T10:00:00.000Z");
  const invoice = projectCustomerInvoice("booking-1", {
    invoiceNumber: "SAMRA-BOOKING",
    bookingId: "booking-1",
    customer: {
      name: "Customer",
      email: "customer@example.com",
      phone: "+919876543210",
      projectLocation: "Jaipur",
      internalNotes: "not public"
    },
    service: "Ground Plan",
    amountPaise: 249900,
    currency: "INR",
    paymentId: "booking-1",
    issuedBy: "admin-uid",
    issuedAt,
    status: "issued"
  }, {
    status: "approved",
    utrNumber: "NEFT-202612250001",
    utrHash: "private-hash",
    screenshotPath: "private/path",
    paymentTime: issuedAt
  });

  assert.deepEqual(invoice, {
    id: "booking-1",
    invoiceNumber: "SAMRA-BOOKING",
    bookingId: "booking-1",
    customer: {
      name: "Customer",
      email: "customer@example.com",
      phone: "+919876543210",
      projectLocation: "Jaipur"
    },
    service: "Ground Plan",
    amountPaise: 249900,
    currency: "INR",
    payment: {
      status: "approved",
      utrNumber: "NEFT-202612250001",
      paymentTime: issuedAt
    },
    issuedAt
  });
  assert.equal("issuedBy" in invoice, false);
  assert.equal("screenshotPath" in invoice.payment, false);
});

test("refuses unissued invoices and unapproved or incomplete payment data", () => {
  const invoice = {
    invoiceNumber: "SAMRA-BOOKING",
    bookingId: "booking-1",
    customer: { name: "Customer", email: "c@example.com", phone: "1234567890" },
    service: "Ground Plan",
    amountPaise: 249900,
    currency: "INR",
    status: "issued"
  };
  assert.throws(
    () => projectCustomerInvoice("booking-1", { ...invoice, status: "pending" }, {}),
    (error) => error instanceof HttpsError && error.code === "internal"
  );
  assert.throws(
    () => projectCustomerInvoice("another-booking", invoice, {}),
    (error) => error instanceof HttpsError && error.code === "internal"
  );
  assert.throws(
    () => projectCustomerInvoice("booking-1", invoice, { status: "pending_review", utrNumber: "123456789012" }),
    (error) => error instanceof HttpsError && error.code === "internal"
  );
  assert.throws(
    () => projectCustomerInvoice("booking-1", invoice, { status: "approved", utrNumber: "123" }),
    (error) => error instanceof HttpsError && error.code === "internal"
  );
});
