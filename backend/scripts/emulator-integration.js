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

async function createClient(email, password, signIn = true) {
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
  if (signIn) await signInWithEmailAndPassword(auth, email, password);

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

async function submitPayment(customer, booking) {
  const screenshotId = randomUUID().replaceAll("-", "");
  const screenshotBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return {
    result: await customer.call("submitPayment", {
      bookingId: booking.bookingId,
      accessToken: booking.accessToken,
      utrNumber: randomUtr(),
      paymentDateTime: new Date().toISOString(),
      screenshotId,
      screenshotExtension: "png",
      screenshotData: Buffer.from(screenshotBytes).toString("base64")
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
  await adminDb.collection("siteSettings").doc("public").delete();

  const [customer, otherCustomer, admin] = await Promise.all([
    createClient(identities.customer.email, testPassword),
    createClient(identities.otherCustomer.email, testPassword),
    createClient(identities.admin.email, testPassword)
  ]);
  const publicCustomer = await createClient("", "", false);

  const manualBooking = await createBooking(publicCustomer);
  assert.match(manualBooking.bookingNumber, /^\d{4,}$/);
  assert.equal(manualBooking.bookingNumber, "0001");
  const concurrentBookings = await Promise.all([
    createBooking(publicCustomer),
    createBooking(publicCustomer)
  ]);
  assert.equal(
    new Set([manualBooking, ...concurrentBookings].map((booking) => booking.bookingNumber)).size,
    concurrentBookings.length + 1,
    "Concurrent booking creation must allocate unique display numbers."
  );
  assert.equal(manualBooking.upiId, null);
  assert.equal(
    (await adminDb.collection("payments").doc(manualBooking.bookingId).get()).exists,
    false,
    "Opening checkout must not create a payment record."
  );
  const bookingsBeforePayment = await admin.call("adminListDocuments", {
    collection: "bookings",
    limit: 50
  });
  assert.equal(
    bookingsBeforePayment.items.some((item) => item.id === manualBooking.bookingId),
    false,
    "A booking awaiting payment must not appear in the Admin bookings table."
  );
  assert.equal(
    (await publicCustomer.call("getBookingForCustomer", {
      bookingId: manualBooking.bookingId,
      accessToken: manualBooking.accessToken
    })).status,
    "awaiting_payment"
  );
  await expectCallableError(publicCustomer.call("getBookingForCustomer", {
    bookingId: manualBooking.bookingId,
    accessToken: "x".repeat(43)
  }), "not-found");
  const manualPayment = await submitPayment(publicCustomer, manualBooking);
  assert.equal(manualPayment.result.status, "payment_submitted");
  assert.equal(
    (await adminDb.collection("payments").doc(manualBooking.bookingId).get()).exists,
    true,
    "Submitting payment details must create the payment record."
  );
  const bookingsAfterPayment = await admin.call("adminListDocuments", {
    collection: "bookings",
    limit: 50
  });
  assert.equal(
    bookingsAfterPayment.items.some((item) => item.id === manualBooking.bookingId),
    true,
    "Submitting payment details must make the booking visible to Admin."
  );
  const cancelled = await admin.call("adminCancelBooking", { bookingId: manualBooking.bookingId });
  assert.equal(cancelled.status, "cancelled");
  const cancelledPaymentRecords = await admin.call("adminListDocuments", {
    collection: "payments",
    limit: 50
  });
  assert.equal(
    cancelledPaymentRecords.items.find((item) => item.bookingId === manualBooking.bookingId).status,
    "cancelled"
  );
  assert.equal(
    (await publicCustomer.call("getBookingForCustomer", {
      bookingId: manualBooking.bookingId,
      accessToken: manualBooking.accessToken
    })).status,
    "cancelled"
  );
  const removed = await admin.call("adminDeleteBooking", { bookingId: manualBooking.bookingId });
  assert.equal(removed.deleted, true);
  await expectCallableError(publicCustomer.call("getBookingForCustomer", {
    bookingId: manualBooking.bookingId,
    accessToken: manualBooking.accessToken
  }), "not-found");
  await adminDb.collection("siteSettings").doc("public").set({ upiId: "samra@example.test" });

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

  const booking = await createBooking(publicCustomer);
  assert.equal(booking.quote.totalPaise, 249900);
  assert.equal(booking.upiId, "samra@example.test");
  assert.equal((await publicCustomer.call("getBookingForCustomer", {
    bookingId: booking.bookingId,
    accessToken: booking.accessToken
  })).status, "awaiting_payment");
  await expectCallableError(
    otherCustomer.call("getBookingForCustomer", {
      bookingId: booking.bookingId,
      accessToken: `${booking.accessToken[0] === "a" ? "b" : "a"}${booking.accessToken.slice(1)}`
    }),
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

  const payment = await submitPayment(publicCustomer, booking);
  assert.equal(payment.result.status, "payment_submitted");
  assert.equal(payment.result.alreadySubmitted, false);
  const adminPayments = await admin.call("adminListDocuments", { collection: "payments", limit: 50 });
  const savedPayment = adminPayments.items.find((item) => item.bookingId === booking.bookingId);
  assert.deepEqual(savedPayment.customer, {
    name: "Emulator Customer",
    email: identities.customer.email,
    phone: "9876543210",
    projectLocation: "Test address"
  });
  assert.equal(savedPayment.service, "Ground Plan");
  const billingBeforeApproval = await admin.call("adminListBillingRecords", { limit: 50 });
  const pendingBillingRecord = billingBeforeApproval.items.find((item) => item.bookingId === booking.bookingId);
  assert.equal(pendingBillingRecord.status, "pending_review");
  assert.equal(pendingBillingRecord.invoiceNumber, null);
  await expectCallableError(
    customer.call("adminListBillingRecords", { limit: 50 }),
    "permission-denied"
  );
  const adminBookings = await admin.call("adminListDocuments", { collection: "bookings", limit: 50 });
  const savedBooking = adminBookings.items.find((item) => item.id === booking.bookingId);
  assert.equal(savedBooking.payment.status, "pending_review");
  assert.equal(savedBooking.payment.utrNumber, savedPayment.utrNumber);
  await expectError(
    getBytes(ref(customer.storage, savedPayment.screenshotPath)),
    "storage/unauthorized"
  );
  await expectCallableError(
    customer.call("adminGetPaymentScreenshot", { bookingId: booking.bookingId }),
    "permission-denied"
  );
  const screenshot = await admin.call("adminGetPaymentScreenshot", { bookingId: booking.bookingId });
  assert.equal(screenshot.contentType, "image/png");
  assert.deepEqual(
    Buffer.from(screenshot.data, "base64"),
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  );
  assert.equal((await publicCustomer.call("getBookingForCustomer", {
    bookingId: booking.bookingId,
    accessToken: booking.accessToken
  })).invoiceAvailable, false);

  const approved = await admin.call("adminReviewPayment", {
    bookingId: booking.bookingId,
    decision: "approve"
  });
  assert.equal(approved.paymentStatus, "approved");
  assert.ok(approved.invoiceId);
  const invoice = await publicCustomer.call("getInvoiceForCustomer", {
    bookingId: booking.bookingId,
    accessToken: booking.accessToken
  });
  assert.equal(invoice.amountPaise, booking.quote.totalPaise);
  assert.equal(invoice.bookingId, booking.bookingId);
  assert.equal(invoice.bookingNumber, booking.bookingNumber);
  assert.equal(invoice.invoiceNumber, "INV-0001");
  const adminInvoices = await admin.call("adminListDocuments", { collection: "invoices", limit: 50 });
  const savedInvoice = adminInvoices.items.find((item) => item.bookingId === booking.bookingId);
  assert.equal(savedInvoice.customer.email, identities.customer.email);
  await expectCallableError(
    customer.call("adminGetInvoice", { bookingId: booking.bookingId }),
    "permission-denied"
  );
  const adminInvoice = await admin.call("adminGetInvoice", { bookingId: booking.bookingId });
  assert.equal(adminInvoice.invoiceNumber, invoice.invoiceNumber);
  assert.equal(adminInvoice.payment.utrNumber, savedPayment.utrNumber);
  const billingAfterApproval = await admin.call("adminListBillingRecords", { limit: 50 });
  const issuedBillingRecord = billingAfterApproval.items.find((item) => item.bookingId === booking.bookingId);
  assert.equal(issuedBillingRecord.invoiceNumber, invoice.invoiceNumber);
  assert.ok(issuedBillingRecord.issuedAt);
  await expectCallableError(
    otherCustomer.call("getInvoiceForCustomer", {
      bookingId: booking.bookingId,
      accessToken: `${booking.accessToken[0] === "a" ? "b" : "a"}${booking.accessToken.slice(1)}`
    }),
    "not-found"
  );
  assert.deepEqual(
    new Uint8Array(await getBytes(ref(admin.storage, savedPayment.screenshotPath))),
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  );

  const rejectedBooking = await createBooking(publicCustomer);
  await submitPayment(publicCustomer, rejectedBooking);
  const rejected = await admin.call("adminReviewPayment", {
    bookingId: rejectedBooking.bookingId,
    decision: "reject",
    reason: "Integration test rejection"
  });
  assert.equal(rejected.paymentStatus, "rejected");
  assert.equal(rejected.invoiceId, null);
  await expectCallableError(
    publicCustomer.call("getInvoiceForCustomer", {
      bookingId: rejectedBooking.bookingId,
      accessToken: rejectedBooking.accessToken
    }),
    "failed-precondition"
  );
  await expectCallableError(
    customer.call("adminReviewPayment", {
      bookingId: booking.bookingId,
      decision: "approve"
    }),
    "permission-denied"
  );

  console.log("Firebase emulator integration checks passed: public booking tokens, payments, admin cancellation/deletion, review, and invoices.");
} finally {
  await Promise.all(clients.map((client) => deleteApp(client)));
  await deleteAdminApp(adminApp);
}
