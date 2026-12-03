export function parseAdminClaimArguments(args) {
  const values = new Map();
  let confirmed = false;

  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (key === "--confirm") {
      if (confirmed || index !== args.length - 1) {
        throw new Error("--confirm must appear once at the end of the command.");
      }
      confirmed = true;
      continue;
    }

    if (!["--email", "--project-id", "--action"].includes(key) || values.has(key)) {
      throw new Error(`Unexpected or duplicate argument: ${key}`);
    }

    const value = args[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for ${key}`);
    }
    values.set(key, value);
    index += 1;
  }

  const email = values.get("--email")?.trim().toLowerCase();
  const projectId = values.get("--project-id");
  const action = values.get("--action");
  if (!email || !projectId || !["grant", "revoke"].includes(action)) {
    throw new Error(
      "Usage: npm run admin:claim -- --email <verified-email> --project-id <project-id> --action <grant|revoke> --confirm"
    );
  }
  if (projectId === "your-firebase-project-id" || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)) {
    throw new Error("Provide a valid, non-placeholder Firebase project ID.");
  }
  if (!confirmed) {
    throw new Error("Pass --confirm to apply the admin claim change.");
  }

  return { email, projectId, action };
}
