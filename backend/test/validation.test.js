import assert from "node:assert/strict";
import test from "node:test";
import { HttpsError } from "firebase-functions/v2/https";
import {
  validateCollection,
  validateDocumentData,
  validateDocumentId,
  validatePageSize,
  validateInvoiceSettings,
  calculateTax
} from "../validation.js";

test("allows only the declared application collections", () => {
  for (const name of [
    "bookings", "payments", "invoices", "services",
    "portfolio", "siteContent", "siteSettings", "adminLogs"
  ]) {
    assert.equal(validateCollection(name), name);
  }
  assert.throws(
    () => validateCollection("users"),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
});

test("validates and normalizes editable service pricing", () => {
  assert.deepEqual(
    validateDocumentData("services", {
      name: " Registry of Plot ",
      description: "Documentation",
      category: "blueprint",
      price: 299,
      priceType: "fixed",
      active: true,
      sortOrder: 1
    }),
    {
      name: "Registry of Plot",
      description: "Documentation",
      category: "blueprint",
      price: 299,
      priceType: "fixed",
      active: true,
      sortOrder: 1
    }
  );
});

test("rejects invalid prices, unknown fields, and writes to protected collections", () => {
  assert.throws(
    () => validateDocumentData("services", {
      name: "Service", description: "", category: "blueprint",
      price: -1, priceType: "fixed", active: true, sortOrder: 0
    }),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
  assert.throws(
    () => validateDocumentData("services", {
      name: "Service", description: "", category: "blueprint",
      price: 1, priceType: "fixed", active: true, sortOrder: 0,
      isAdmin: true
    }),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
  assert.throws(
    () => validateCollection("payments", { writable: true }),
    (error) => error instanceof HttpsError && error.code === "permission-denied"
  );
});

test("requires managed image paths and validated public settings", () => {
  assert.throws(
    () => validateDocumentData("portfolio", {
      title: "Project", description: "", category: "Residential",
      imagePath: "https://example.com/image.jpg", year: 2026,
      published: true, sortOrder: 0
    }),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
  assert.throws(
    () => validateDocumentData("siteSettings", { contactEmail: "not-an-email" }),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
  assert.throws(
    () => validateDocumentData("siteSettings", { upiId: "not-a-upi-address" }),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
});

test("validates invoice settings and limits logo paths to managed invoice images", () => {
  const settings = validateInvoiceSettings({
    gstEnabled: true,
    legalName: "Samra Architect Pvt Ltd",
    sellerGstin: "08ABCDE1234F1Z5",
    country: "India",
    address: "Main Road",
    city: "Sri Vijaynagar",
    state: "Rajasthan",
    postalCode: "335703",
    invoicePrefix: "INV",
    logoPath: "public/invoice/logo.png"
  }, { requireSeller: true });
  assert.equal(settings.currency, "INR");
  assert.equal(settings.gstRate, 18);
  assert.throws(
    () => validateInvoiceSettings({
      ...settings,
      sellerGstin: "not-a-gstin"
    }, { requireSeller: true }),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
  const noGstin = {
    gstEnabled: false,
    legalName: "Samra Architect Pvt Ltd",
    country: "India",
    address: "Main Road",
    city: "Sri Vijaynagar",
    state: "Rajasthan",
    postalCode: "335703",
    invoicePrefix: "INV"
  };
  assert.equal(validateInvoiceSettings(noGstin, { requireSeller: true }).sellerGstin, "");
  assert.throws(
    () => validateInvoiceSettings({ ...noGstin, gstEnabled: true }, { requireSeller: true }),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
  assert.throws(
    () => validateInvoiceSettings({ ...settings, logoPath: "public/content/logo.png" }),
    (error) => error instanceof HttpsError && error.code === "invalid-argument"
  );
});

test("calculates GST with paise-safe split tax totals", () => {
  const tax = calculateTax(10001, { enabled: true, inclusive: false, ratePercent: 18 });
  assert.equal(tax.gstPaise, 1800);
  assert.equal(tax.totalPaise, 11801);
  assert.equal(tax.cgstPaise + tax.sgstPaise, tax.gstPaise);
});

test("bounds pagination and document identifiers", () => {
  assert.equal(validatePageSize(undefined), 25);
  assert.equal(validatePageSize(100), 100);
  assert.throws(() => validatePageSize(101), HttpsError);
  assert.equal(validateDocumentId("site_settings-v1"), "site_settings-v1");
  assert.throws(() => validateDocumentId("../private"), HttpsError);
});
