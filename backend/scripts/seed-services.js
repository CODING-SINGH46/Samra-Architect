import { applicationDefault, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

const services = [
  { id: "registry", name: "Registry of Plot", description: "Official plot documentation.", category: "blueprint", price: 299, priceType: "fixed", active: true, sortOrder: 10 },
  { id: "patta", name: "Patta of Plot", description: "Land ownership documentation.", category: "blueprint", price: 499, priceType: "fixed", active: true, sortOrder: 20 },
  { id: "construction", name: "House Construction Plan", description: "House construction plan.", category: "blueprint", price: 799, priceType: "fixed", active: true, sortOrder: 30 },
  { id: "ground", name: "Ground Plan", description: "Ground floor plan.", category: "layout", price: 2499, priceType: "fixed", active: true, sortOrder: 40 },
  { id: "groundfirst", name: "Ground + First Floor", description: "Ground and first floor plan.", category: "layout", price: 4499, priceType: "fixed", active: true, sortOrder: 50 },
  { id: "front3d", name: "3D Elevation Front", description: "Front 3D elevation priced per square foot.", category: "layout", price: 11, priceType: "perSqft", active: true, sortOrder: 60 },
  { id: "corner3d", name: "3D Elevation Corner House", description: "Corner-house 3D elevation priced per square foot.", category: "layout", price: 13, priceType: "perSqft", active: true, sortOrder: 70 },
  { id: "fullplan", name: "Full Plans with Elevation", description: "Full plans with elevation priced per square foot.", category: "layout", price: 15, priceType: "perSqft", active: true, sortOrder: 80 }
];

function getProjectId(args) {
  const projectIndex = args.indexOf("--project-id");
  const projectId = projectIndex >= 0 ? args[projectIndex + 1] : "";
  if (
    !projectId ||
    projectId.startsWith("--") ||
    projectId === "your-firebase-project-id" ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId)
  ) {
    throw new Error("Usage: npm run seed:services -- --project-id <real-project-id>");
  }
  return projectId;
}

async function main() {
  const projectId = getProjectId(process.argv.slice(2));
  const app = initializeApp({ credential: applicationDefault(), projectId });
  const db = getFirestore(app);

  try {
    const serviceResults = await Promise.all(services.map(async ({ id, ...service }) => {
      const reference = db.collection("services").doc(id);
      try {
        await reference.create({
          ...service,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });
        return { id, created: true };
      } catch (error) {
        if (error.code === 6 || error.code === "already-exists") {
          return { id, created: false };
        }
        throw error;
      }
    }));

    const settings = db.collection("siteSettings").doc("public");
    try {
      await settings.create({
        siteName: "Samra Architect",
        upiId: "samraarchitect@ybl",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
      console.log("Created initial public site settings.");
    } catch (error) {
      if (error.code !== 6 && error.code !== "already-exists") throw error;
      console.log("Public site settings already exist; left unchanged.");
    }

    console.log(`Seeded ${serviceResults.filter((result) => result.created).length} new services in ${projectId}.`);
    console.log("Existing service documents were left unchanged so admin-edited prices are preserved.");
  } finally {
    await app.delete();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
