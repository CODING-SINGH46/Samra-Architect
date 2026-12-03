import { HttpsError } from "firebase-functions/v2/https";

export const COLLECTIONS = Object.freeze([
  "bookings",
  "payments",
  "invoices",
  "services",
  "portfolio",
  "siteContent",
  "siteSettings",
  "adminLogs"
]);

const WRITABLE_FIELDS = Object.freeze({
  services: new Set(["name", "description", "category", "price", "priceType", "active", "sortOrder"]),
  portfolio: new Set(["title", "description", "category", "imagePath", "year", "published", "sortOrder"]),
  siteContent: new Set(["title", "subtitle", "body", "imagePath", "published"]),
  siteSettings: new Set(["siteName", "contactEmail", "contactPhone", "address", "upiId"])
});

const DOCUMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const STORAGE_PATH_PATTERN = /^public\/(?:portfolio|content)\/[A-Za-z0-9_-]+\.(?:avif|gif|jpe?g|png|webp)$/i;

function invalid(message) {
  throw new HttpsError("invalid-argument", message);
}

function requireRecord(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    invalid(`${label} must be an object.`);
  }
  return value;
}

function requireString(value, label, { min = 0, max = 5000, optional = false } = {}) {
  if (optional && value === undefined) return undefined;
  if (typeof value !== "string") invalid(`${label} must be a string.`);
  const normalized = value.trim();
  if (normalized.length < min || normalized.length > max) {
    invalid(`${label} must be between ${min} and ${max} characters.`);
  }
  return normalized;
}

function requireBoolean(value, label) {
  if (typeof value !== "boolean") invalid(`${label} must be a boolean.`);
  return value;
}

function requireNumber(value, label, { min = 0, max = Number.MAX_SAFE_INTEGER, integer = false } = {}) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isInteger(value))
  ) {
    invalid(`${label} must be a ${integer ? "whole number" : "number"} between ${min} and ${max}.`);
  }
  return value;
}

function requireImagePath(value, label, collection) {
  const path = requireString(value, label, { min: 1, max: 240 });
  const expectedFolder = collection === "portfolio" ? "portfolio" : "content";
  if (!STORAGE_PATH_PATTERN.test(path) || !path.startsWith(`public/${expectedFolder}/`)) {
    invalid(`${label} must reference an image in the public portfolio or content folder.`);
  }
  return path;
}

export function validateCollection(value, { writable = false } = {}) {
  if (typeof value !== "string" || !COLLECTIONS.includes(value)) {
    invalid("collection is not supported.");
  }
  if (writable && !WRITABLE_FIELDS[value]) {
    throw new HttpsError("permission-denied", "This collection is read-only through this operation.");
  }
  return value;
}

export function validateDocumentId(value, { optional = false } = {}) {
  if (optional && value === undefined) return undefined;
  if (typeof value !== "string" || !DOCUMENT_ID_PATTERN.test(value)) {
    invalid("documentId must contain 1–128 letters, digits, underscores, or hyphens.");
  }
  return value;
}

export function validatePageSize(value) {
  if (value === undefined) return 25;
  return requireNumber(value, "limit", { min: 1, max: 100, integer: true });
}

export function validateDocumentData(collection, value) {
  validateCollection(collection, { writable: true });
  const data = requireRecord(value, "data");
  const allowedFields = WRITABLE_FIELDS[collection];

  for (const field of Object.keys(data)) {
    if (!allowedFields.has(field)) invalid(`Field "${field}" is not allowed for ${collection}.`);
  }

  let normalized;
  switch (collection) {
    case "services":
      normalized = {
        name: requireString(data.name, "name", { min: 1, max: 120 }),
        description: requireString(data.description, "description", { max: 2000 }),
        category: requireString(data.category, "category", { min: 1, max: 80 }),
        price: requireNumber(data.price, "price", { max: 100000000 }),
        priceType: requireString(data.priceType, "priceType", { min: 1, max: 20 }),
        active: requireBoolean(data.active, "active"),
        sortOrder: requireNumber(data.sortOrder, "sortOrder", { max: 10000, integer: true })
      };
      if (!["fixed", "perSqft"].includes(normalized.priceType)) {
        invalid("priceType must be either fixed or perSqft.");
      }
      break;
    case "portfolio":
      normalized = {
        title: requireString(data.title, "title", { min: 1, max: 160 }),
        description: requireString(data.description, "description", { max: 3000 }),
        category: requireString(data.category, "category", { min: 1, max: 80 }),
        imagePath: requireImagePath(data.imagePath, "imagePath", collection),
        year: requireNumber(data.year, "year", { min: 1900, max: 2200, integer: true }),
        published: requireBoolean(data.published, "published"),
        sortOrder: requireNumber(data.sortOrder, "sortOrder", { max: 10000, integer: true })
      };
      break;
    case "siteContent":
      normalized = {
        title: requireString(data.title, "title", { min: 1, max: 160 }),
        subtitle: requireString(data.subtitle, "subtitle", { max: 300, optional: true }),
        body: requireString(data.body, "body", { max: 5000, optional: true }),
        imagePath: data.imagePath === undefined
          ? undefined
          : requireImagePath(data.imagePath, "imagePath", collection),
        published: requireBoolean(data.published, "published")
      };
      break;
    case "siteSettings":
      normalized = {};
      if (data.siteName !== undefined) normalized.siteName = requireString(data.siteName, "siteName", { min: 1, max: 120 });
      if (data.contactEmail !== undefined) {
        normalized.contactEmail = requireString(data.contactEmail, "contactEmail", { max: 254 });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized.contactEmail)) invalid("contactEmail must be a valid email address.");
      }
      if (data.contactPhone !== undefined) normalized.contactPhone = requireString(data.contactPhone, "contactPhone", { max: 40 });
      if (data.address !== undefined) normalized.address = requireString(data.address, "address", { max: 500 });
      if (data.upiId !== undefined) {
        normalized.upiId = requireString(data.upiId, "upiId", { max: 100 });
        if (!/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(normalized.upiId)) {
          invalid("upiId must be a valid UPI address.");
        }
      }
      if (Object.keys(normalized).length === 0) invalid("At least one site setting is required.");
      break;
    default:
      throw new HttpsError("permission-denied", "This collection is read-only through this operation.");
  }

  return Object.fromEntries(Object.entries(normalized).filter(([, fieldValue]) => fieldValue !== undefined));
}

export function validatePublicSiteSettings(value) {
  const data = requireRecord(value, "settings");
  const settings = {};
  if (data.siteName !== undefined) settings.siteName = requireString(data.siteName, "siteName", { min: 1, max: 120 });
  if (data.contactEmail !== undefined) {
    settings.contactEmail = requireString(data.contactEmail, "contactEmail", { max: 254 });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(settings.contactEmail)) invalid("contactEmail must be a valid email address.");
  }
  if (data.contactPhone !== undefined) settings.contactPhone = requireString(data.contactPhone, "contactPhone", { max: 40 });
  if (data.address !== undefined) settings.address = requireString(data.address, "address", { max: 500 });
  if (data.upiId !== undefined) settings.upiId = requireString(data.upiId, "upiId", { max: 100 });
  return settings;
}
