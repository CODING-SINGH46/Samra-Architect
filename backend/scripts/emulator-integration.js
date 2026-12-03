import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { initializeApp as initializeAdminApp, deleteApp as deleteAdminApp } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { getFirestore as getAdminFirestore } from "firebase-admin/firestore";
import { initializeApp, deleteApp } from "firebase/app";
import {
  connectAuthEmulator,
  inMemoryPersistence,
  initializeAuth,
  signInWithEmailAndPassword
} from "firebase/auth";
import { connectFirestoreEmulator, doc, getFirestore, setDoc } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";
import { connectStorageEmulator, getStorage, ref, uploadBytes, getBytes } from "firebase/storage";

const projectId = process.env.GCLOUD_PROJECT;
if (!projectId?.startsWith("demo-")) {
  throw new Error("Integration checks require a Firebase demo project (for example demo-samra-architect).");
}

const ports = {
  auth: Number(process.env.SAMRA_AUTH_EMULATOR_PORT || 9099),
  functions: Number(process.env.SAMRA_FUNCTIONS_EMULATOR_PORT || 5001),
  firestore: Number(process.env.SAMRA_FIRESTORE_EMULATOR_PORT || 8080),
  storage: Number(process.env.SAMRA_STORAGE_EMULATOR_PORT || 9199)
};
process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${ports.auth}`;
process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${ports.firestore}`;

const adminApp = initializeAdminApp({ projectId }, `integration-admin-${randomUUID()}`);
const adminAuth = getAdminAuth(adminApp);
const adminDb = getAdminFirestore(adminApp);
const testPassword = `Emulator-${randomUUID()}!`;
const identities = {};
const clients = [];

async function createClient(email, password) {
  const app = initializeApp(
    {
      apiKey: "demo-api-key",
      authDomain: `${projectId}.firebaseapp.com`,
      projectId,
      storageBucket: `${projectId}.firebasestorage.app`,
      appId: `demo-${randomUUID()}`
    },
    `integration-client-${randomUUID()}`
  );
  clients.push(app);

  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  const db = getFirestore(app);
  const functions = getFunctions(app, "us-central1");
  const storage = getStorage(app);
  connectAuthEmulator(auth, `http://127.0.0.1:${ports.auth}`, { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", ports.firestore);
  connectFunctionsEmulator(functions, "127.0.0.1", ports.functions);
  connectStorageEmulator(storage, "127.0.0.1", ports.storage);
  await signInWithEmailAndPassword(auth, email, password);

  return {
    app,
    auth,
    db,
    functions,
    storage,
    call: async (name, data = {}) => (await httpsCallable(functions, name)(data)).data
  };
}

function expectError(promise, code) {
  return assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    return true;
  });
}

function expectCallableError(promise, code) {
  return expectError(promise, `functions/${code}`);
}

function randomUtr() {
  return String(randomInt(0, 1_000_000_000_000)).padStart(12, "0");
}

async function createBooking(customer, serviceId = "ground-plan") {
  return customer.call("createBooking", {
    name: "Emulator Customer",
    email: identities.customer.email,
    phone: "9876543210",
    projectLocation: "Test address",
    serviceId,
    termsAccepted: true
  });
}

async function submitPayment(customer, bookingId) {
  const screenshotId = randomUUID().replaceAll("-", "");
  const screenshotPath = `private/paymentScreenshots/${customer.auth.currentUser.uid}/${bookingId}/${screenshotId}.png`;
  await uploadBytes(ref(customer.storage, screenshotPath), new Uint8Array([137, 80, 78, 71]), {
    contentType: "image/png"
  });
  return {
    screenshotPath,
    result: await customer.call("submitPayment", {
      bookingId,
      utrNumber: randomUtr(),
      paymentDateTime: new Date().toISOString(),
      screenshotId,
      screenshotExtension: "png"
    })
  };
}

try {
  identities.customer = {
    email: `customer-${randomUUID()}@example.test`,
    password: testPassword
  };
  identities.otherCustomer = {
    email: `other-${randomUUID()}@example.test`,
    password: testPassword
  };
  identities.admin = {
    email: `admin-${randomUUID()}@example.test`,
    password: testPassword
  };

  await Promise.all(Object.values(identities).map(async (identity) => {
    const user = await adminAuth.createUser({
      email: identity.email,
      password: identity.password,
      emailVerified: true
    });
    identity.uid = user.uid;
  }));
  await adminAuth.setCustomUserClaims(identities.admin.uid, { admin: true });

  await adminDb.collection("services").doc("ground-plan").set({
    name: "Ground Plan",
    description: "Integration test service",
    category: "plans",
    price: 2499,
    priceType: "fixed",
    active: true,
    sortOrder: 1
  });
  await adminDb.collection("siteSettings").doc("public").set({ upiId: "samra@example.test" });

  const [customer, otherCustomer, admin] = await Promise.all([
    createClient(identities.customer.email, testPassword),
    createClient(identities.otherCustomer.email, testPassword),
    createClient(identities.admin.email, testPassword)
  ]);

  await expectCallableError(customer.call("verifyAdminAccess"), "permission-denied");
  await expectError(
    setDoc(doc(customer.db, "bookings", randomUUID()), { status: "payment_approved" }),
    "permission-denied"
  );
  await expectCallableError(
    customer.call("createBooking", {
      name: "Emulator Customer",
      email: identities.customer.email,
      phone: "9876543210",
      serviceId: "ground-plan",
      termsAccepted: true,
      totalPaise: 1
    }),
    "invalid-argument"
  );

  const booking = await createBooking(customer);
  assert.equal(booking.quote.totalPaise, 249900);
  assert.equal(booking.upiId, "samra@example.test");
  assert.equal((await customer.call("getBookingForCustomer", { bookingId: booking.bookingId })).status, "awaiting_payment");
  await expectCallableError(
    otherCustomer.call("getBookingForCustomer", { bookingId: booking.bookingId }),
    "not-found"
  );
  await expectError(
    uploadBytes(
      ref(otherCustomer.storage, `private/paymentScreenshots/${otherCustomer.auth.currentUser.uid}/${booking.bookingId}/${randomUUID().replaceAll("-", "")}.png`),
      new Uint8Array([1]),
      { contentType: "image/png" }
    ),
    "storage/unauthorized"
  );
  const screenshotDirectory = `private/paymentScreenshots/${customer.auth.currentUser.uid}/${booking.bookingId}`;
  await expectError(
    uploadBytes(ref(customer.storage, `${screenshotDirectory}/${randomUUID().replaceAll("-", "")}.png`), new Uint8Array([1]), {
      contentType: "text/plain"
    }),
    "storage/unauthorized"
  );
  await expectError(
    uploadBytes(ref(customer.storage, `${screenshotDirectory}/${randomUUID().replaceAll("-", "")}.png`), new Uint8Array(5 * 1024 * 1024 + 1), {
      contentType: "image/png"
    }),
    "storage/unauthorized"
  );

  const payment = await submitPayment(customer, booking.bookingId);
  assert.equal(payment.result.status, "payment_submitted");
  assert.equal(payment.result.alreadySubmitted, false);
  await expectError(
    getBytes(ref(customer.storage, payment.screenshotPath)),
    "storage/unauthorized"
  );
  assert.equal((await customer.call("getBookingForCustomer", { bookingId: booking.bookingId })).invoiceAvailable, false);

  const approved = await admin.call("adminReviewPayment", {
    bookingId: booking.bookingId,
    decision: "approve"
  });
  assert.equal(approved.paymentStatus, "approved");
  assert.ok(approved.invoiceId);
  const invoice = await customer.call("getInvoiceForCustomer", { bookingId: booking.bookingId });
  assert.equal(invoice.amountPaise, booking.quote.totalPaise);
  assert.equal(invoice.bookingId, booking.bookingId);
  await expectCallableError(
    otherCustomer.call("getInvoiceForCustomer", { bookingId: booking.bookingId }),
    "not-found"
  );
  assert.deepEqual(
    new Uint8Array(await getBytes(ref(admin.storage, payment.screenshotPath))),
    new Uint8Array([137, 80, 78, 71])
  );

  const rejectedBooking = await createBooking(customer);
  await submitPayment(customer, rejectedBooking.bookingId);
  const rejected = await admin.call("adminReviewPayment", {
    bookingId: rejectedBooking.bookingId,
    decision: "reject",
    reason: "Integration test rejection"
  });
  assert.equal(rejected.paymentStatus, "rejected");
  assert.equal(rejected.invoiceId, null);
  await expectCallableError(
    customer.call("getInvoiceForCustomer", { bookingId: rejectedBooking.bookingId }),
    "failed-precondition"
  );
  await expectCallableError(
    customer.call("adminReviewPayment", {
      bookingId: booking.bookingId,
      decision: "approve"
    }),
    "permission-denied"
  );

  console.log("Firebase emulator integration checks passed: rules, ownership, bookings, payments, admin review, and invoices.");
} finally {
  await Promise.all(clients.map((client) => deleteApp(client)));
  await deleteAdminApp(adminApp);
}
