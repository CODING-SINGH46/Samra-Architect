import assert from "node:assert/strict";
import test from "node:test";
import { HttpsError } from "firebase-functions/v2/https";
import {
  validateCollection,
  validateDocumentData,
  validateDocumentId,
  validatePageSize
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

test("bounds pagination and document identifiers", () => {
  assert.equal(validatePageSize(undefined), 25);
  assert.equal(validatePageSize(100), 100);
  assert.throws(() => validatePageSize(101), HttpsError);
  assert.equal(validateDocumentId("site_settings-v1"), "site_settings-v1");
  assert.throws(() => validateDocumentId("../private"), HttpsError);
});
