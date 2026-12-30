import { HttpsError } from "firebase-functions/v2/https";

export function nextSequenceValue(snapshot) {
  const currentValue = snapshot.exists ? snapshot.get("value") : 0;
  if (!Number.isSafeInteger(currentValue) || currentValue < 0 || currentValue === Number.MAX_SAFE_INTEGER) {
    throw new HttpsError("internal", "The document number sequence is invalid.");
  }
  return currentValue + 1;
}

export function formatSequenceNumber(value) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new HttpsError("internal", "The document number sequence is invalid.");
  }
  return String(value).padStart(4, "0");
}
