import { HttpsError } from "firebase-functions/v2/https";

export function requireAdmin(auth) {
  if (!auth) {
    throw new HttpsError("unauthenticated", "Sign-in is required.");
  }

  if (auth.token.admin !== true) {
    throw new HttpsError("permission-denied", "Administrator access is required.");
  }

  return auth;
}
