import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpsError } from "firebase-functions/v2/https";
import { calculateTax } from "./validation.js";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9]{10,13}$/;
const UTR_PATTERN = /^[A-Za-z0-9][A-Za-z0-9/_-]{5,34}$/;
const BOOKING_ID_PATTERN = /^[A-Za-z0-9_-]{20}$/;
const SCREENSHOT_ID_PATTERN = /^[A-Za-z0-9_-]{20,64}$/;
const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const SCREENSHOT_TYPES = Object.freeze({
  jpg: new Set(["image/jpeg"]),
  jpeg: new Set(["image/jpeg"]),
  png: new Set(["image/png"]),
  webp: new Set(["image/webp"]),
  pdf: new Set(["application/pdf"])
});

function invalid(message) {
  throw new HttpsError("invalid-argument", message);
}

function requiredString(value, name, maxLength) {
  if (typeof value !== "string") invalid(`${name} must be a string.`);
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) invalid(`${name} is invalid.`);
  return normalized;
}

export function validateBookingInput(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    invalid("Booking details are required.");
  }

  const allowed = new Set([
    "name", "email", "phone", "projectLocation",
    "serviceId", "areaSqFt", "termsAccepted"
  ]);
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    invalid("Booking contains unsupported fields.");
  }

  const name = requiredString(value.name, "name", 120);
  const email = requiredString(value.email, "email", 254).toLowerCase();
  const phone = requiredString(value.phone, "phone", 20).replace(/[\s()-]/g, "");
  const projectLocation = typeof value.projectLocation === "string"
    ? value.projectLocation.trim()
    : "";
  const serviceId = value.serviceId;

  if (!EMAIL_PATTERN.test(email)) invalid("A valid email address is required.");
  if (!PHONE_PATTERN.test(phone)) invalid("A valid phone number is required.");
  if (projectLocation.length > 300) invalid("Project location must be 300 characters or fewer.");
  if (typeof serviceId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(serviceId)) {
    invalid("A valid service must be selected.");
  }
  if (value.termsAccepted !== true) invalid("Accept the terms to create a booking.");

  const areaSqFt = value.areaSqFt;
  if (
    areaSqFt !== undefined &&
    (typeof areaSqFt !== "number" || !Number.isInteger(areaSqFt) || areaSqFt < 1 || areaSqFt > 100000)
  ) {
    invalid("Project area must be a whole number between 1 and 100000 square feet.");
  }

  return { name, email, phone, projectLocation, serviceId, areaSqFt };
}

export function calculateQuote(service, areaSqFt, taxSettings = {}) {
  if (!service || service.active !== true || typeof service.name !== "string") {
    throw new HttpsError("failed-precondition", "This service is unavailable.");
  }

  if (
    typeof service.price !== "number" ||
    !Number.isFinite(service.price) ||
    service.price < 0 ||
    service.price > 100000000 ||
    Math.abs(service.price * 100 - Math.round(service.price * 100)) > 1e-7
  ) {
    throw new HttpsError("failed-precondition", "This service has an invalid configured price.");
  }

  const unitPricePaise = Math.round(service.price * 100);
  let totalPaise;
  if (service.priceType === "perSqft") {
    if (!Number.isInteger(areaSqFt) || areaSqFt < 1 || areaSqFt > 100000) {
      invalid("Project area is required for this service.");
    }
    totalPaise = unitPricePaise * areaSqFt;
  } else if (service.priceType === "fixed") {
    if (areaSqFt !== undefined) invalid("Project area is not applicable to this fixed-price service.");
    totalPaise = unitPricePaise;
  } else {
    throw new HttpsError("failed-precondition", "This service has an invalid pricing type.");
  }

  if (!Number.isSafeInteger(totalPaise) || totalPaise <= 0) {
    throw new HttpsError("failed-precondition", "The configured price is outside the supported range.");
  }

  const tax = calculateTax(totalPaise, {
    enabled: taxSettings.gstEnabled ?? false,
    inclusive: taxSettings.taxInclusive ?? true,
    ratePercent: taxSettings.gstRate ?? 18
  });

  return {
    serviceId: service.id,
    serviceName: service.name,
    priceType: service.priceType,
    unitPricePaise,
    areaSqFt: service.priceType === "perSqft" ? areaSqFt : null,
    ...tax,
    currency: "INR"
  };
}

export function validateBookingId(value) {
  if (typeof value !== "string" || !BOOKING_ID_PATTERN.test(value)) {
    invalid("A valid booking reference is required.");
  }
  return value;
}

export function createBookingAccessToken() {
  return randomBytes(32).toString("base64url");
}

export function hashBookingAccessToken(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) {
    return null;
  }
  return createHash("sha256").update(value).digest();
}

export function hasBookingAccess(booking, accessToken, auth) {
  if (typeof booking?.accessTokenHash === "string") {
    const providedHash = hashBookingAccessToken(accessToken);
    const storedHash = Buffer.from(booking.accessTokenHash, "hex");
    return providedHash !== null &&
      storedHash.length === providedHash.length &&
      timingSafeEqual(storedHash, providedHash);
  }
  return Boolean(auth?.uid && booking?.ownerUid === auth.uid);
}

export function decodePaymentScreenshot(data, extension) {
  const maxBase64Length = Math.ceil(MAX_SCREENSHOT_BYTES / 3) * 4;
  if (
    typeof data !== "string" ||
    data.length === 0 ||
    data.length > maxBase64Length ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data)
  ) {
    invalid("Payment screenshot data is invalid or exceeds 5 MB.");
  }

  const bytes = Buffer.from(data, "base64");
  if (bytes.length < 4 || bytes.length > MAX_SCREENSHOT_BYTES || bytes.toString("base64") !== data) {
    invalid("Payment screenshot data is invalid or exceeds 5 MB.");
  }

  const signatures = {
    jpg: bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
    jpeg: bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
    png: bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    webp: bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "WEBP",
    pdf: bytes.subarray(0, 5).toString("ascii") === "%PDF-"
  };
  if (!signatures[extension]) {
    invalid("Payment screenshot content does not match its file type.");
  }
  return bytes;
}

export function validatePaymentInput(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    invalid("Payment submission details are required.");
  }

  const allowed = new Set([
    "bookingId", "accessToken", "utrNumber", "paymentDateTime",
    "screenshotId", "screenshotExtension", "screenshotData"
  ]);
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    invalid("Payment submission contains unsupported fields.");
  }

  const bookingId = validateBookingId(value.bookingId);
  const accessToken = value.accessToken === undefined
    ? undefined
    : typeof value.accessToken === "string" && /^[A-Za-z0-9_-]{43}$/.test(value.accessToken)
      ? value.accessToken
      : invalid("A valid booking access token is required.");
  const utrNumber = typeof value.utrNumber === "string" ? value.utrNumber.trim() : "";
  if (!UTR_PATTERN.test(utrNumber)) {
    invalid("UTR/reference number must contain 6–35 letters, digits, hyphens, underscores, or slashes.");
  }

  const paymentTime = typeof value.paymentDateTime === "string"
    ? new Date(value.paymentDateTime)
    : new Date(Number.NaN);
  const now = Date.now();
  if (
    !Number.isFinite(paymentTime.getTime()) ||
    paymentTime.getTime() > now + 5 * 60 * 1000 ||
    paymentTime.getTime() < now - 30 * 24 * 60 * 60 * 1000
  ) {
    invalid("Payment date and time must be within the last 30 days and not in the future.");
  }

  const screenshotId = value.screenshotId;
  if (typeof screenshotId !== "string" || !SCREENSHOT_ID_PATTERN.test(screenshotId)) {
    invalid("A valid screenshot upload reference is required.");
  }
  const screenshotExtension = value.screenshotExtension;
  if (typeof screenshotExtension !== "string" || !Object.hasOwn(SCREENSHOT_TYPES, screenshotExtension)) {
    invalid("Screenshot must be a JPG, PNG, WebP, or PDF file.");
  }
  const screenshotBytes = decodePaymentScreenshot(value.screenshotData, screenshotExtension);

  return {
    bookingId,
    accessToken,
    utrNumber,
    paymentTime,
    screenshotId,
    screenshotExtension,
    screenshotBytes
  };
}

export function validateScreenshotMetadata(metadata, extension) {
  const expectedTypes = SCREENSHOT_TYPES[extension];
  const size = Number(metadata?.size);
  const contentType = metadata?.contentType;
  if (
    !expectedTypes ||
    !Number.isInteger(size) ||
    size < 1 ||
    size > MAX_SCREENSHOT_BYTES ||
    typeof contentType !== "string" ||
    !expectedTypes.has(contentType)
  ) {
    throw new HttpsError("invalid-argument", "Uploaded screenshot must be a valid JPG, PNG, WebP, or PDF up to 5 MB.");
  }
  return { size, contentType };
}

export function hashUtr(utrNumber) {
  return createHash("sha256").update(utrNumber.toUpperCase()).digest("hex");
}

export { MAX_SCREENSHOT_BYTES };
