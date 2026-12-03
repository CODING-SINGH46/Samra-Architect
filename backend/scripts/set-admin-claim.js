import { applicationDefault, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { parseAdminClaimArguments } from "../admin-claim-arguments.js";

async function main() {
  const { email, projectId, action } = parseAdminClaimArguments(process.argv.slice(2));
  const app = initializeApp({
    credential: applicationDefault(),
    projectId
  });

  try {
    const auth = getAuth(app);
    const user = await auth.getUserByEmail(email);

    if (action === "grant" && !user.emailVerified) {
      throw new Error("Admin claims can only be granted to an email-verified account.");
    }

    const claims = { ...user.customClaims };
    if (action === "grant") {
      claims.admin = true;
    } else {
      delete claims.admin;
    }

    await auth.setCustomUserClaims(user.uid, claims);
    console.log(`Admin claim ${action === "grant" ? "granted to" : "removed from"} ${email} in ${projectId}.`);
    console.log("The account must sign in again or refresh its ID token before the change takes effect.");
  } finally {
    await app.delete();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
