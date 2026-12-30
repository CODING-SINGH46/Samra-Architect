import assert from "node:assert/strict";
import test from "node:test";
import { HttpsError } from "firebase-functions/v2/https";
import { projectCustomerInvoice, snapshotInvoiceTax } from "../invoice-data.js";

test("projects only issued invoice details and approved payment evidence", () => {
  const issuedAt = new Date("2026-12-03T10:00:00.000Z");
  const invoice = projectCustomerInvoice("booking-1", {
    invoiceNumber: "SAMRA-BOOKING",
    bookingNumber: "0001",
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
    bookingNumber: "0001",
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
    tax: {
      enabled: false,
      inclusive: true,
      ratePercent: 18,
      taxablePaise: 249900,
      cgstPaise: 0,
      sgstPaise: 0,
      totalPaise: 0
    },
    seller: {
      legalName: "Samra Architect",
      tradeName: "",
      gstin: "",
      country: "India",
      address: "",
      city: "",
      state: "",
      postalCode: ""
    },
    bank: { name: "", accountNumber: "", ifscCode: "", branch: "" },
    logoPath: "",
    footerText: "Thank you for your business!",
    terms: "",
    signature: "",
    pdfDownloadsEnabled: true,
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

test("snapshots quote tax and remains compatible with bookings created before GST settings", () => {
  assert.deepEqual(snapshotInvoiceTax({ totalPaise: 249900 }), {
    subtotalPaise: 249900,
    taxablePaise: 249900,
    gstEnabled: false,
    taxInclusive: true,
    gstRate: 18,
    cgstPaise: 0,
    sgstPaise: 0,
    gstPaise: 0
  });
  assert.deepEqual(snapshotInvoiceTax({
    totalPaise: 10000,
    subtotalPaise: 8475,
    taxablePaise: 8475,
    gstEnabled: true,
    taxInclusive: true,
    gstRate: 18,
    cgstPaise: 762,
    sgstPaise: 763,
    gstPaise: 1525
  }), {
    subtotalPaise: 8475,
    taxablePaise: 8475,
    gstEnabled: true,
    taxInclusive: true,
    gstRate: 18,
    cgstPaise: 762,
    sgstPaise: 763,
    gstPaise: 1525
  });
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

test("projects the immutable tax breakdown and applies the current PDF download policy", () => {
  const issuedAt = new Date("2026-12-03T10:00:00.000Z");
  const result = projectCustomerInvoice("booking-1", {
    invoiceNumber: "INV-BOOKING",
    bookingNumber: "0002",
    bookingId: "booking-1",
    customer: { name: "Customer", email: "c@example.com", phone: "9876543210" },
    service: "Consultation",
    amountPaise: 11800,
    currency: "INR",
    subtotalPaise: 10000,
    taxablePaise: 10000,
    gstEnabled: true,
    taxInclusive: false,
    gstRate: 18,
    cgstPaise: 900,
    sgstPaise: 900,
    gstPaise: 1800,
    legalName: "Samra Architect Pvt Ltd",
    sellerGstin: "08ABCDE1234F1Z5",
    status: "issued",
    issuedAt
  }, {
    status: "approved",
    utrNumber: "NEFT-202612250001",
    paymentTime: issuedAt
  }, { pdfDownloadsEnabled: false });

  assert.deepEqual(result.tax, {
    enabled: true,
    inclusive: false,
    ratePercent: 18,
    taxablePaise: 10000,
    cgstPaise: 900,
    sgstPaise: 900,
    totalPaise: 1800
  });
  assert.equal(result.seller.legalName, "Samra Architect Pvt Ltd");
  assert.equal(result.seller.gstin, "08ABCDE1234F1Z5");
  assert.equal(result.pdfDownloadsEnabled, false);
});
