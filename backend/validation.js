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
const INVOICE_LOGO_PATH_PATTERN = /^public\/invoice\/[A-Za-z0-9_-]+\.(?:jpe?g|png|webp)$/i;
const INVOICE_SETTING_FIELDS = new Set([
  "gstEnabled", "taxInclusive", "gstRate", "currency", "legalName", "tradeName",
  "sellerGstin", "country", "address", "city", "state", "postalCode", "logoPath",
  "bankName", "accountNumber", "ifscCode", "branch", "footerText", "terms",
  "signature", "invoicePrefix", "pdfDownloadsEnabled"
]);
const DEFAULT_INVOICE_SETTINGS = Object.freeze({
  gstEnabled: false,
  taxInclusive: true,
  gstRate: 18,
  currency: "INR",
  legalName: "Samra Architect",
  tradeName: "Samra Architect",
  sellerGstin: "",
  country: "India",
  address: "",
  city: "",
  state: "",
  postalCode: "",
  logoPath: "",
  bankName: "",
  accountNumber: "",
  ifscCode: "",
  branch: "",
  footerText: "Thank you for your business!",
  terms: "Payment received against this invoice. Digital service; access is non-transferable. Refunds subject to the applicable Refund Policy. This is an electronically generated invoice. For queries, quote the Invoice No. and Order ID.",
  signature: "",
  invoicePrefix: "INV",
  pdfDownloadsEnabled: true
});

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

export function validateInvoiceSettings(value, { requireSeller = false } = {}) {
  const data = requireRecord(value, "invoice settings");
  const unknownFields = Object.keys(data).filter(
    (field) => !INVOICE_SETTING_FIELDS.has(field) && !["createdAt", "updatedAt"].includes(field)
  );
  if (unknownFields.length) invalid(`Unsupported invoice setting "${unknownFields[0]}".`);

  const settings = { ...DEFAULT_INVOICE_SETTINGS };
  settings.gstEnabled = data.gstEnabled === undefined
    ? settings.gstEnabled
    : requireBoolean(data.gstEnabled, "gstEnabled");
  settings.taxInclusive = data.taxInclusive === undefined
    ? settings.taxInclusive
    : requireBoolean(data.taxInclusive, "taxInclusive");
  settings.gstRate = data.gstRate === undefined
    ? settings.gstRate
    : requireNumber(data.gstRate, "gstRate", { max: 100 });
  if (settings.gstEnabled && settings.gstRate <= 0) invalid("gstRate must be greater than 0 when GST is enabled.");
  if (data.currency !== undefined && data.currency !== "INR") invalid("currency must be INR.");

  const textFields = {
    legalName: { max: 160, required: true },
    tradeName: { max: 160 },
    sellerGstin: { max: 15, required: true },
    country: { max: 80, required: true },
    address: { max: 500, required: true },
    city: { max: 120, required: true },
    state: { max: 120, required: true },
    postalCode: { max: 20, required: true },
    bankName: { max: 120 },
    accountNumber: { max: 60 },
    ifscCode: { max: 20 },
    branch: { max: 120 },
    footerText: { max: 500 },
    terms: { max: 3000 },
    signature: { max: 120 },
    invoicePrefix: { max: 20, required: true }
  };
  for (const [field, options] of Object.entries(textFields)) {
    const required = requireSeller &&
      options.required &&
      (field !== "sellerGstin" || settings.gstEnabled);
    if (required && data[field] === undefined) invalid(`${field} is required.`);
    const current = data[field] === undefined ? settings[field] : data[field];
    settings[field] = requireString(current, field, {
      min: required ? 1 : 0,
      max: options.max
    });
  }
  settings.sellerGstin = settings.sellerGstin.toUpperCase();
  if (settings.sellerGstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(settings.sellerGstin)) {
    invalid("sellerGstin must be a valid 15-character GSTIN.");
  }
  if (!/^[A-Za-z0-9_-]{1,20}$/.test(settings.invoicePrefix)) {
    invalid("invoicePrefix may contain only letters, digits, underscores, and hyphens.");
  }

  settings.logoPath = data.logoPath === undefined
    ? settings.logoPath
    : requireString(data.logoPath, "logoPath", { max: 240 });
  if (settings.logoPath && !INVOICE_LOGO_PATH_PATTERN.test(settings.logoPath)) {
    invalid("logoPath must reference an image in the public invoice folder.");
  }
  settings.pdfDownloadsEnabled = data.pdfDownloadsEnabled === undefined
    ? settings.pdfDownloadsEnabled
    : requireBoolean(data.pdfDownloadsEnabled, "pdfDownloadsEnabled");
  settings.currency = "INR";
  return settings;
}

export function calculateTax(totalPricePaise, { enabled = false, inclusive = true, ratePercent = 18 } = {}) {
  const gstRate = requireNumber(ratePercent, "gstRate", { max: 100 });
  const gstEnabled = requireBoolean(enabled, "gstEnabled");
  const taxInclusive = requireBoolean(inclusive, "taxInclusive");
  if (gstEnabled && gstRate <= 0) invalid("gstRate must be greater than 0 when GST is enabled.");

  if (!gstEnabled) {
    return {
      subtotalPaise: totalPricePaise,
      taxablePaise: totalPricePaise,
      cgstPaise: 0,
      sgstPaise: 0,
      gstPaise: 0,
      totalPaise: totalPricePaise,
      gstEnabled,
      taxInclusive,
      gstRate
    };
  }

  const subtotalPaise = taxInclusive
    ? Math.round(totalPricePaise * 100 / (100 + gstRate))
    : totalPricePaise;
  const gstPaise = taxInclusive
    ? totalPricePaise - subtotalPaise
    : Math.round(subtotalPaise * gstRate / 100);
  const cgstPaise = Math.floor(gstPaise / 2);
  const sgstPaise = gstPaise - cgstPaise;
  const totalPaise = taxInclusive ? totalPricePaise : subtotalPaise + gstPaise;
  if (!Number.isSafeInteger(totalPaise)) {
    throw new HttpsError("failed-precondition", "The configured price is outside the supported range.");
  }

  return {
    subtotalPaise,
    taxablePaise: subtotalPaise,
    cgstPaise,
    sgstPaise,
    gstPaise,
    totalPaise,
    gstEnabled,
    taxInclusive,
    gstRate
  };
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
