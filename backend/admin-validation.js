import { HttpsError } from "firebase-functions/v2/https";
import { validateBookingId } from "./booking-validation.js";

export function validatePaymentReviewInput(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpsError("invalid-argument", "Payment review details are required.");
  }
  const allowed = new Set(["bookingId", "decision", "reason"]);
  if (Object.keys(value).some((key) => !allowed.has(key))) {
    throw new HttpsError("invalid-argument", "Payment review contains unsupported fields.");
  }
  if (!["approve", "reject"].includes(value.decision)) {
    throw new HttpsError("invalid-argument", "Choose approve or reject.");
  }
  const reason = value.reason === undefined ? "" : value.reason;
  if (typeof reason !== "string" || reason.trim().length > 500) {
    throw new HttpsError("invalid-argument", "The rejection reason must be 500 characters or fewer.");
  }
  if (value.decision === "reject" && !reason.trim()) {
    throw new HttpsError("invalid-argument", "Provide a reason when rejecting a payment.");
  }
  return {
    bookingId: validateBookingId(value.bookingId),
    decision: value.decision,
    reason: reason.trim()
  };
}
