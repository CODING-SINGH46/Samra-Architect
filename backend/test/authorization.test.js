import assert from "node:assert/strict";
import test from "node:test";
import { HttpsError } from "firebase-functions/v2/https";
import { parseAdminClaimArguments } from "../admin-claim-arguments.js";
import { requireAdmin } from "../authorization.js";

test("rejects requests without an authenticated user", () => {
  assert.throws(
    () => requireAdmin(null),
    (error) => error instanceof HttpsError && error.code === "unauthenticated"
  );
});

test("rejects users without the admin custom claim", () => {
  assert.throws(
    () => requireAdmin({ uid: "customer-1", token: { admin: false } }),
    (error) => error instanceof HttpsError && error.code === "permission-denied"
  );
});

test("accepts only a strict boolean admin custom claim", () => {
  const admin = { uid: "admin-1", token: { admin: true } };
  assert.equal(requireAdmin(admin), admin);

  assert.throws(
    () => requireAdmin({ uid: "customer-2", token: { admin: "true" } }),
    (error) => error instanceof HttpsError && error.code === "permission-denied"
  );
});

test("parses an explicitly confirmed claim change", () => {
  assert.deepEqual(
    parseAdminClaimArguments([
      "--email", "Admin@Example.com",
      "--project-id", "samra-project-123",
      "--action", "grant",
      "--confirm"
    ]),
    { email: "admin@example.com", projectId: "samra-project-123", action: "grant" }
  );
});

test("requires explicit confirmation and rejects placeholder projects", () => {
  assert.throws(
    () => parseAdminClaimArguments([
      "--email", "admin@example.com",
      "--project-id", "samra-project-123",
      "--action", "grant"
    ]),
    /--confirm/
  );
  assert.throws(
    () => parseAdminClaimArguments([
      "--email", "admin@example.com",
      "--project-id", "your-firebase-project-id",
      "--action", "grant",
      "--confirm"
    ]),
    /non-placeholder/
  );
});
