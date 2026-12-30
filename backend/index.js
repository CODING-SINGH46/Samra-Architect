import { getApps, initializeApp } from "firebase-admin/app";
import { FieldPath, FieldValue, getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { defineString } from "firebase-functions/params";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { requireAdmin } from "./authorization.js";
import { validatePaymentReviewInput } from "./admin-validation.js";
import { projectCustomerInvoice, snapshotInvoiceTax } from "./invoice-data.js";
import { formatSequenceNumber, nextSequenceValue } from "./sequence.js";
import {
  validateCollection,
  validateDocumentData,
  validateDocumentId,
  validatePageSize,
  validateInvoiceSettings,
  validatePublicSiteSettings
} from "./validation.js";
import {
  calculateQuote,
  createBookingAccessToken,
  decodePaymentScreenshot,
  hasBookingAccess,
  hashBookingAccessToken,
  hashUtr,
  validateBookingId,
  validateBookingInput,
  validatePaymentInput,
  validateScreenshotMetadata,
} from "./booking-validation.js";

const app = getApps().length ? getApps()[0] : initializeApp();
const db = getFirestore(app);
const callableOptions = { region: "us-central1", maxInstances: 10 };
const storageBucketName = defineString("STORAGE_BUCKET_NAME");
const INVOICE_LOGO_PATH_PATTERN = /^public\/invoice\/([A-Za-z0-9_-]+)\.(jpe?g|png|webp)$/i;
const NUMBER_SEQUENCES = "numberSequences";
const ADMIN_BOOKING_STATUSES = Object.freeze([
  "payment_submitted",
  "payment_approved",
  "payment_rejected",
  "cancelled"
]);

function serializeValue(value) {
  if (value && typeof value.toDate === "function") {
    return value.toDate().toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(serializeValue);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [key, serializeValue(nestedValue)])
    );
  }
  return value;
}

async function attachInvoiceLogo(invoice) {
  if (!invoice.logoPath) return invoice;
  const match = INVOICE_LOGO_PATH_PATTERN.exec(invoice.logoPath);
  if (!match) {
    throw new HttpsError("internal", "The saved invoice logo path is invalid.");
  }

  const extension = match[2].toLowerCase();
  const contentType = extension === "png"
    ? "image/png"
    : extension === "webp"
      ? "image/webp"
      : "image/jpeg";
  const file = getStorage(app).bucket(storageBucketName.value()).file(invoice.logoPath);
  const [metadata] = await file.getMetadata();
  const size = Number(metadata.size);
  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > 2 * 1024 * 1024 ||
    metadata.contentType !== contentType
  ) {
    throw new HttpsError("internal", "The saved invoice logo has invalid metadata.");
  }
  const [bytes] = await file.download();
  if (bytes.length !== size) {
    throw new HttpsError("internal", "The saved invoice logo could not be verified.");
  }

  return {
    ...invoice,
    logoDataUrl: `data:${contentType};base64,${bytes.toString("base64")}`
  };
}

async function writeAuditLog(actorUid, action, collection, documentId = null, metadata = {}) {
  await db.collection("adminLogs").add({
    actorUid,
    action,
    collection,
    documentId,
    metadata,
    createdAt: FieldValue.serverTimestamp()
  });
}

function stageNextSequence(transaction, sequenceRef, sequenceSnapshot) {
  const value = nextSequenceValue(sequenceSnapshot);
  transaction.set(sequenceRef, {
    value,
    updatedAt: FieldValue.serverTimestamp()
  });
  return formatSequenceNumber(value);
}

export const verifyAdminAccess = onCall(callableOptions, async (request) => {
  const admin = requireAdmin(request.auth);
  await writeAuditLog(admin.uid, "verifyAdminAccess", "adminLogs");
  return { uid: admin.uid };
});

export const adminListDocuments = onCall(callableOptions, async (request) => {
  const admin = requireAdmin(request.auth);
  const collectionName = validateCollection(request.data?.collection);
  const limit = validatePageSize(request.data?.limit);
  const cursor = validateDocumentId(request.data?.cursor, { optional: true });
  const collection = db.collection(collectionName);
  let query = collectionName === "adminLogs"
    ? collection.orderBy("createdAt", "desc").orderBy(FieldPath.documentId())
    : collectionName === "bookings"
      ? collection.where("status", "in", ADMIN_BOOKING_STATUSES).orderBy(FieldPath.documentId())
    : collection.orderBy(FieldPath.documentId());

  if (cursor) {
    const cursorSnapshot = await collection.doc(cursor).get();
    if (!cursorSnapshot.exists) {
      throw new HttpsError("invalid-argument", "cursor does not identify a document in this collection.");
    }
    query = query.startAfter(cursorSnapshot);
  }

  const snapshot = await query.limit(limit + 1).get();
  const hasMore = snapshot.docs.length > limit;
  const page = snapshot.docs.slice(0, limit);
  await writeAuditLog(admin.uid, "list", collectionName, null, { resultCount: page.length });
  const items = await Promise.all(page.map(async (document) => {
    const item = { ...serializeValue(document.data()), id: document.id };
    if (collectionName === "bookings") {
      const payment = await db.collection("payments").doc(document.id).get();
      item.payment = payment.exists
        ? {
            status: payment.get("status"),
            utrNumber: payment.get("utrNumber"),
            paymentTime: serializeValue(payment.get("paymentTime"))
          }
        : null;
    }
    return item;
  }));

  return {
    items,
    nextPageCursor: hasMore ? page.at(-1).id : null
  };
});

export const adminListBillingRecords = onCall(callableOptions, async (request) => {
  const admin = requireAdmin(request.auth);
  const limit = validatePageSize(request.data?.limit);
  const cursor = validateDocumentId(request.data?.cursor, { optional: true });
  const payments = db.collection("payments");
  let query = payments.orderBy(FieldPath.documentId());
  if (cursor) {
    const cursorSnapshot = await payments.doc(cursor).get();
    if (!cursorSnapshot.exists) {
      throw new HttpsError("invalid-argument", "cursor does not identify a payment record.");
    }
    query = query.startAfter(cursorSnapshot);
  }

  const snapshot = await query.limit(limit + 1).get();
  const hasMore = snapshot.docs.length > limit;
  const page = snapshot.docs.slice(0, limit);
  await writeAuditLog(admin.uid, "listBillingRecords", "payments", null, { resultCount: page.length });
  const items = await Promise.all(page.map(async (paymentDocument) => {
    const invoiceSnapshot = await db.collection("invoices").doc(paymentDocument.id).get();
    const payment = serializeValue(paymentDocument.data());
    const invoice = invoiceSnapshot.exists ? serializeValue(invoiceSnapshot.data()) : {};
    return {
      ...payment,
      id: paymentDocument.id,
      bookingId: payment.bookingId || paymentDocument.id,
      invoiceNumber: invoice.invoiceNumber || null,
      bookingNumber: invoice.bookingNumber || invoice.bookingId || null,
      issuedAt: invoice.issuedAt || null
    };
  }));

  return {
    items,
    nextPageCursor: hasMore ? page.at(-1).id : null
  };
});

export const getAdminDashboardStats = onCall(callableOptions, async (request) => {
  const admin = requireAdmin(request.auth);
  const [bookings, pendingPayments, approvedPayments, services, portfolio, siteContent, invoices] =
    await Promise.all([
      db.collection("bookings").where("status", "in", ADMIN_BOOKING_STATUSES).count().get(),
      db.collection("payments").where("status", "==", "pending_review").count().get(),
      db.collection("payments").where("status", "==", "approved").count().get(),
      db.collection("services").count().get(),
      db.collection("portfolio").count().get(),
      db.collection("siteContent").count().get(),
      db.collection("invoices").count().get()
    ]);
  await writeAuditLog(admin.uid, "viewDashboard", "adminLogs");
  return {
    bookings: bookings.data().count,
    pendingPayments: pendingPayments.data().count,
    approvedPayments: approvedPayments.data().count,
    services: services.data().count,
    portfolio: portfolio.data().count,
    siteContent: siteContent.data().count,
    invoices: invoices.data().count
  };
});

export const adminGetPaymentScreenshot = onCall(callableOptions, async (request) => {
  requireAdmin(request.auth);
  const bookingId = validateBookingId(request.data?.bookingId);
  const paymentSnapshot = await db.collection("payments").doc(bookingId).get();
  if (!paymentSnapshot.exists) {
    throw new HttpsError("not-found", "The payment screenshot was not found.");
  }

  const screenshotPath = paymentSnapshot.get("screenshotPath");
  const pathParts = typeof screenshotPath === "string" ? screenshotPath.split("/") : [];
  const [privateDirectory, paymentDirectory, owner, storedBookingId, fileName] = pathParts;
  const fileMatch = typeof fileName === "string"
    ? /^([A-Za-z0-9_-]{20,64})\.(jpg|jpeg|png|webp|pdf)$/.exec(fileName)
    : null;
  if (
    pathParts.length !== 5 ||
    privateDirectory !== "private" ||
    paymentDirectory !== "paymentScreenshots" ||
    !/^(?:public|[A-Za-z0-9_-]{1,128})$/.test(owner) ||
    storedBookingId !== bookingId ||
    !fileMatch
  ) {
    throw new HttpsError("not-found", "The payment screenshot was not found.");
  }

  const file = getStorage(app).bucket(storageBucketName.value()).file(screenshotPath);
  const [metadata] = await file.getMetadata();
  const screenshotMetadata = validateScreenshotMetadata(
    { size: metadata.size, contentType: metadata.contentType },
    fileMatch[2]
  );
  const [bytes] = await file.download();
  if (bytes.length !== screenshotMetadata.size) {
    throw new HttpsError("internal", "The payment screenshot could not be verified.");
  }

  return {
    data: bytes.toString("base64"),
    contentType: screenshotMetadata.contentType
  };
});

export const adminReviewPayment = onCall(callableOptions, async (request) => {
  const admin = requireAdmin(request.auth);
  const input = validatePaymentReviewInput(request.data);
  const bookingRef = db.collection("bookings").doc(input.bookingId);
  const paymentRef = db.collection("payments").doc(input.bookingId);
  const invoiceRef = db.collection("invoices").doc(input.bookingId);
  const invoiceSettingsRef = db.collection("siteSettings").doc("invoice");
  const invoiceSequenceRef = db.collection(NUMBER_SEQUENCES).doc("invoices");
  const bookingSequenceRef = db.collection(NUMBER_SEQUENCES).doc("bookings");
  const auditRef = db.collection("adminLogs").doc();

  return db.runTransaction(async (transaction) => {
    const [bookingSnapshot, paymentSnapshot, invoiceSnapshot, invoiceSettingsSnapshot] = await Promise.all([
      transaction.get(bookingRef),
      transaction.get(paymentRef),
      transaction.get(invoiceRef),
      transaction.get(invoiceSettingsRef)
    ]);
    if (!bookingSnapshot.exists || !paymentSnapshot.exists) {
      throw new HttpsError("not-found", "The booking payment was not found.");
    }

    const payment = paymentSnapshot.data();
    if (payment.status !== "pending_review" || bookingSnapshot.get("status") !== "payment_submitted") {
      throw new HttpsError("failed-precondition", "This payment has already been reviewed.");
    }

    const approved = input.decision === "approve";
    const booking = bookingSnapshot.data();
    let invoiceNumber = null;
    let bookingNumber = booking.bookingNumber || null;
    if (approved) {
      if (invoiceSnapshot.exists) {
        throw new HttpsError("already-exists", "An invoice already exists for this booking.");
      }
      const invoiceSequenceSnapshot = await transaction.get(invoiceSequenceRef);
      const bookingSequenceSnapshot = bookingNumber
        ? null
        : await transaction.get(bookingSequenceRef);
      invoiceNumber = stageNextSequence(transaction, invoiceSequenceRef, invoiceSequenceSnapshot);
      if (!bookingNumber) {
        bookingNumber = stageNextSequence(transaction, bookingSequenceRef, bookingSequenceSnapshot);
      }
    }

    const now = FieldValue.serverTimestamp();
    transaction.update(paymentRef, {
      status: approved ? "approved" : "rejected",
      reviewReason: approved ? null : input.reason,
      reviewedBy: admin.uid,
      reviewedAt: now,
      updatedAt: now
    });
    transaction.update(bookingRef, {
      status: approved ? "payment_approved" : "payment_rejected",
      ...(approved ? { bookingNumber } : {}),
      payment: {
        status: approved ? "approved" : "rejected",
        utrNumber: payment.utrNumber,
        paymentTime: payment.paymentTime
      },
      updatedAt: now
    });

    if (approved) {
      const invoiceSettings = invoiceSettingsSnapshot.exists
        ? validateInvoiceSettings(invoiceSettingsSnapshot.data())
        : validateInvoiceSettings({});
      const taxSnapshot = snapshotInvoiceTax(booking.quote);
      transaction.create(invoiceRef, {
        bookingId: input.bookingId,
        bookingNumber,
        invoiceNumber: `${invoiceSettings.invoicePrefix}-${invoiceNumber}`,
        customer: booking.customer,
        service: booking.quote.serviceName,
        amountPaise: booking.quote.totalPaise,
        currency: booking.quote.currency,
        ...invoiceSettings,
        ...taxSnapshot,
        paymentId: paymentRef.id,
        status: "issued",
        issuedBy: admin.uid,
        issuedAt: now,
        createdAt: now,
        updatedAt: now
      });
    }

    transaction.create(auditRef, {
      actorUid: admin.uid,
      action: approved ? "approvePayment" : "rejectPayment",
      collection: "payments",
      documentId: input.bookingId,
      metadata: approved ? {} : { reason: input.reason },
      createdAt: now
    });
    return {
      bookingId: input.bookingId,
      ...(approved ? { bookingNumber } : {}),
      paymentStatus: approved ? "approved" : "rejected",
      invoiceId: approved ? invoiceRef.id : null
    };
  });
});

export const adminCancelBooking = onCall(callableOptions, async (request) => {
  const admin = requireAdmin(request.auth);
  const bookingId = validateBookingId(request.data?.bookingId);
  const bookingRef = db.collection("bookings").doc(bookingId);
  const paymentRef = db.collection("payments").doc(bookingId);
  const auditRef = db.collection("adminLogs").doc();

  await db.runTransaction(async (transaction) => {
    const [bookingSnapshot, paymentSnapshot] = await Promise.all([
      transaction.get(bookingRef),
      transaction.get(paymentRef)
    ]);
    if (!bookingSnapshot.exists) {
      throw new HttpsError("not-found", "The booking was not found.");
    }
    if (bookingSnapshot.get("status") === "payment_approved") {
      throw new HttpsError("failed-precondition", "An approved booking cannot be cancelled.");
    }
    if (bookingSnapshot.get("status") === "cancelled") {
      throw new HttpsError("failed-precondition", "This booking is already cancelled.");
    }

    const now = FieldValue.serverTimestamp();
    transaction.update(bookingRef, {
      status: "cancelled",
      ...(bookingSnapshot.get("payment")
        ? { "payment.status": "cancelled" }
        : {}),
      updatedAt: now
    });
    if (paymentSnapshot.exists && paymentSnapshot.get("status") === "pending_review") {
      transaction.update(paymentRef, {
        status: "cancelled",
        reviewReason: "Booking cancelled by administrator.",
        reviewedBy: admin.uid,
        reviewedAt: now,
        updatedAt: now
      });
    }
    transaction.create(auditRef, {
      actorUid: admin.uid,
      action: "cancelBooking",
      collection: "bookings",
      documentId: bookingId,
      metadata: { previousStatus: bookingSnapshot.get("status") },
      createdAt: now
    });
  });

  return { bookingId, status: "cancelled" };
});

export const adminDeleteBooking = onCall(callableOptions, async (request) => {
  const admin = requireAdmin(request.auth);
  const bookingId = validateBookingId(request.data?.bookingId);
  const bookingRef = db.collection("bookings").doc(bookingId);
  const paymentRef = db.collection("payments").doc(bookingId);
  const invoiceRef = db.collection("invoices").doc(bookingId);
  const auditRef = db.collection("adminLogs").doc();
  let screenshotPath;

  await db.runTransaction(async (transaction) => {
    const [bookingSnapshot, paymentSnapshot, invoiceSnapshot] = await Promise.all([
      transaction.get(bookingRef),
      transaction.get(paymentRef),
      transaction.get(invoiceRef)
    ]);
    if (!bookingSnapshot.exists) {
      throw new HttpsError("not-found", "The booking was not found.");
    }

    screenshotPath = paymentSnapshot.exists ? paymentSnapshot.get("screenshotPath") : null;
    transaction.delete(bookingRef);
    if (paymentSnapshot.exists) transaction.delete(paymentRef);
    if (invoiceSnapshot.exists) transaction.delete(invoiceRef);
    transaction.create(auditRef, {
      actorUid: admin.uid,
      action: "deleteBooking",
      collection: "bookings",
      documentId: bookingId,
      metadata: {
        hadPayment: paymentSnapshot.exists,
        hadInvoice: invoiceSnapshot.exists
      },
      createdAt: FieldValue.serverTimestamp()
    });
  });

  let screenshotCleanupWarning;
  if (screenshotPath) {
    try {
      await getStorage(app).bucket(storageBucketName.value()).file(screenshotPath)
        .delete({ ignoreNotFound: true });
    } catch (error) {
      console.error("Booking was deleted but its payment screenshot could not be removed.", error);
      screenshotCleanupWarning = "Booking records were deleted, but the payment screenshot could not be removed.";
    }
  }

  return { bookingId, deleted: true, ...(screenshotCleanupWarning ? { warning: screenshotCleanupWarning } : {}) };
});

export const adminUpsertDocument = onCall(callableOptions, async (request) => {
  const admin = requireAdmin(request.auth);
  const collectionName = validateCollection(request.data?.collection, { writable: true });
  const documentId = validateDocumentId(request.data?.documentId, { optional: true });
  const data = validateDocumentData(collectionName, request.data?.data);
  const collection = db.collection(collectionName);
  const document = documentId ? collection.doc(documentId) : collection.doc();
  const audit = db.collection("adminLogs").doc();
  let created = false;

  await db.runTransaction(async (transaction) => {
    const existing = await transaction.get(document);
    created = !existing.exists;
    transaction.set(document, {
      ...data,
      createdAt: existing.exists
        ? existing.get("createdAt") ?? FieldValue.serverTimestamp()
        : FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    transaction.set(audit, {
      actorUid: admin.uid,
      action: created ? "create" : "update",
      collection: collectionName,
      documentId: document.id,
      metadata: {},
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { id: document.id, created };
});

export const adminSaveInvoiceSettings = onCall(callableOptions, async (request) => {
  const admin = requireAdmin(request.auth);
  const settings = validateInvoiceSettings(request.data?.settings, { requireSeller: true });
  const document = db.collection("siteSettings").doc("invoice");
  const audit = db.collection("adminLogs").doc();

  await db.runTransaction(async (transaction) => {
    const existing = await transaction.get(document);
    transaction.set(document, {
      ...settings,
      createdAt: existing.exists
        ? existing.get("createdAt") ?? FieldValue.serverTimestamp()
        : FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    transaction.set(audit, {
      actorUid: admin.uid,
      action: "updateInvoiceSettings",
      collection: "siteSettings",
      documentId: document.id,
      metadata: {},
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { saved: true };
});

export const adminDeleteDocument = onCall(callableOptions, async (request) => {
  const admin = requireAdmin(request.auth);
  const collectionName = validateCollection(request.data?.collection, { writable: true });
  const documentId = validateDocumentId(request.data?.documentId);
  const document = db.collection(collectionName).doc(documentId);
  const audit = db.collection("adminLogs").doc();

  await db.runTransaction(async (transaction) => {
    const existing = await transaction.get(document);
    if (!existing.exists) {
      throw new HttpsError("not-found", "The requested document does not exist.");
    }
    transaction.delete(document);
    transaction.set(audit, {
      actorUid: admin.uid,
      action: "delete",
      collection: collectionName,
      documentId,
      metadata: {},
      createdAt: FieldValue.serverTimestamp()
    });
  });

  return { id: documentId, deleted: true };
});

export const getPublicSiteData = onCall(callableOptions, async () => {
  const [services, portfolio, siteContent, siteSettings, invoiceSettingsSnapshot] = await Promise.all([
    db.collection("services").where("active", "==", true).get(),
    db.collection("portfolio").where("published", "==", true).limit(100).get(),
    db.collection("siteContent").where("published", "==", true).limit(100).get(),
    db.collection("siteSettings").doc("public").get(),
    db.collection("siteSettings").doc("invoice").get()
  ]);

  const projectPublicDocuments = (documents, fields) => documents
    .map((document) => {
      const data = document.data();
      return {
        id: document.id,
        ...Object.fromEntries(
          fields
            .filter((field) => data[field] !== undefined)
            .map((field) => [field, serializeValue(data[field])])
        )
      };
    })
    .sort((left, right) => (left.sortOrder ?? 0) - (right.sortOrder ?? 0));

  const invoiceSettings = invoiceSettingsSnapshot.exists
    ? validateInvoiceSettings(invoiceSettingsSnapshot.data())
    : validateInvoiceSettings({});

  return {
    services: projectPublicDocuments(services.docs, [
      "name", "description", "category", "price", "priceType", "sortOrder"
    ]),
    portfolio: projectPublicDocuments(portfolio.docs, [
      "title", "description", "category", "imagePath", "year", "sortOrder"
    ]),
    siteContent: projectPublicDocuments(siteContent.docs, [
      "title", "subtitle", "body", "imagePath"
    ]),
    siteSettings: siteSettings.exists ? validatePublicSiteSettings(siteSettings.data()) : {},
    taxSettings: {
      gstEnabled: invoiceSettings.gstEnabled,
      taxInclusive: invoiceSettings.taxInclusive,
      gstRate: invoiceSettings.gstRate
    }
  };
});

export const createBooking = onCall(callableOptions, async (request) => {
  const input = validateBookingInput(request.data);
  const serviceRef = db.collection("services").doc(input.serviceId);
  const settingsRef = db.collection("siteSettings").doc("public");
  const invoiceSettingsRef = db.collection("siteSettings").doc("invoice");
  const bookingRef = db.collection("bookings").doc();
  const bookingSequenceRef = db.collection(NUMBER_SEQUENCES).doc("bookings");
  const auditRef = db.collection("adminLogs").doc();
  const accessToken = createBookingAccessToken();

  const booking = await db.runTransaction(async (transaction) => {
    const [serviceSnapshot, settingsSnapshot, invoiceSettingsSnapshot, bookingSequenceSnapshot] = await Promise.all([
      transaction.get(serviceRef),
      transaction.get(settingsRef),
      transaction.get(invoiceSettingsRef),
      transaction.get(bookingSequenceRef)
    ]);

    if (!serviceSnapshot.exists) {
      throw new HttpsError("failed-precondition", "The selected service is unavailable.");
    }

    const service = { id: serviceSnapshot.id, ...serviceSnapshot.data() };
    const invoiceSettings = invoiceSettingsSnapshot.exists
      ? validateInvoiceSettings(invoiceSettingsSnapshot.data())
      : validateInvoiceSettings({});
    const quote = calculateQuote(service, input.areaSqFt, invoiceSettings);
    const publicSettings = settingsSnapshot.exists
      ? validatePublicSiteSettings(settingsSnapshot.data())
      : {};
    const bookingNumber = stageNextSequence(transaction, bookingSequenceRef, bookingSequenceSnapshot);

    transaction.create(bookingRef, {
      bookingNumber,
      accessTokenHash: hashBookingAccessToken(accessToken).toString("hex"),
      customer: {
        name: input.name,
        email: input.email,
        phone: input.phone,
        projectLocation: input.projectLocation
      },
      quote,
      status: "awaiting_payment",
      termsAccepted: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });

    transaction.create(auditRef, {
      actorUid: request.auth?.uid || "public",
      action: "customerBookingCreated",
      collection: "bookings",
      documentId: bookingRef.id,
      metadata: { serviceId: quote.serviceId },
      createdAt: FieldValue.serverTimestamp()
    });

    return {
      bookingId: bookingRef.id,
      bookingNumber,
      accessToken,
      quote,
      upiId: publicSettings.upiId ?? null
    };
  });

  return booking;
});

export const getBookingForCustomer = onCall(callableOptions, async (request) => {
  const bookingId = validateBookingId(request.data?.bookingId);
  const [bookingSnapshot, paymentSnapshot, invoiceSnapshot] = await Promise.all([
    db.collection("bookings").doc(bookingId).get(),
    db.collection("payments").doc(bookingId).get(),
    db.collection("invoices").doc(bookingId).get()
  ]);

  if (!bookingSnapshot.exists ||
      !hasBookingAccess(bookingSnapshot.data(), request.data?.accessToken, request.auth)) {
    throw new HttpsError("not-found", "Booking was not found.");
  }

  const booking = bookingSnapshot.data();
  const settingsSnapshot = await db.collection("siteSettings").doc("public").get();
  const settings = settingsSnapshot.exists
    ? validatePublicSiteSettings(settingsSnapshot.data())
    : {};

  return {
    bookingId: bookingSnapshot.id,
    bookingNumber: booking.bookingNumber || null,
    customer: booking.customer,
    quote: booking.quote,
    status: booking.status,
    createdAt: serializeValue(booking.createdAt),
    payment: paymentSnapshot.exists
      ? {
          status: paymentSnapshot.get("status"),
          utrNumber: paymentSnapshot.get("utrNumber"),
          paymentTime: serializeValue(paymentSnapshot.get("paymentTime"))
        }
      : null,
    invoiceAvailable: paymentSnapshot.exists
      && paymentSnapshot.get("status") === "approved"
      && invoiceSnapshot.exists
      && invoiceSnapshot.get("status") === "issued",
    upiId: settings.upiId ?? null
  };
});

export const getInvoiceForCustomer = onCall(callableOptions, async (request) => {
  const bookingId = validateBookingId(request.data?.bookingId);
  const bookingRef = db.collection("bookings").doc(bookingId);
  const paymentRef = db.collection("payments").doc(bookingId);
  const invoiceRef = db.collection("invoices").doc(bookingId);
  const invoiceSettingsRef = db.collection("siteSettings").doc("invoice");
  const [bookingSnapshot, paymentSnapshot, invoiceSnapshot, invoiceSettingsSnapshot] = await Promise.all([
    bookingRef.get(),
    paymentRef.get(),
    invoiceRef.get(),
    invoiceSettingsRef.get()
  ]);
  if (!bookingSnapshot.exists ||
      !hasBookingAccess(bookingSnapshot.data(), request.data?.accessToken, request.auth)) {
    throw new HttpsError("not-found", "Invoice was not found.");
  }
  if (!paymentSnapshot.exists || paymentSnapshot.get("status") !== "approved") {
    throw new HttpsError("failed-precondition", "An invoice is available only after payment approval.");
  }
  if (!invoiceSnapshot.exists || invoiceSnapshot.get("status") !== "issued") {
    throw new HttpsError("failed-precondition", "The approved payment does not have an issued invoice yet.");
  }

  const invoice = invoiceSnapshot.data();
  const payment = paymentSnapshot.data();
  const booking = bookingSnapshot.data();
  if (
    invoiceSnapshot.id !== bookingId ||
    invoice.bookingId !== bookingId ||
    invoice.paymentId !== paymentSnapshot.id ||
    payment.bookingId !== bookingId ||
    invoice.amountPaise !== payment.amountPaise ||
    invoice.amountPaise !== booking.quote?.totalPaise
  ) {
    throw new HttpsError("internal", "The invoice does not match the approved booking payment.");
  }

  return serializeValue(await attachInvoiceLogo(projectCustomerInvoice(
    invoiceSnapshot.id,
    invoice,
    payment,
    {
      pdfDownloadsEnabled: invoiceSettingsSnapshot.exists
        ? validateInvoiceSettings(invoiceSettingsSnapshot.data()).pdfDownloadsEnabled
        : true
    }
  )));
});

export const adminGetInvoice = onCall(callableOptions, async (request) => {
  requireAdmin(request.auth);
  const bookingId = validateBookingId(request.data?.bookingId);
  const invoiceSettingsRef = db.collection("siteSettings").doc("invoice");
  const [bookingSnapshot, paymentSnapshot, invoiceSnapshot, invoiceSettingsSnapshot] = await Promise.all([
    db.collection("bookings").doc(bookingId).get(),
    db.collection("payments").doc(bookingId).get(),
    db.collection("invoices").doc(bookingId).get(),
    invoiceSettingsRef.get()
  ]);
  if (!bookingSnapshot.exists || !paymentSnapshot.exists || !invoiceSnapshot.exists) {
    throw new HttpsError("not-found", "The issued invoice was not found.");
  }

  const booking = bookingSnapshot.data();
  const payment = paymentSnapshot.data();
  const invoice = invoiceSnapshot.data();
  if (
    invoiceSnapshot.id !== bookingId ||
    invoice.bookingId !== bookingId ||
    invoice.paymentId !== paymentSnapshot.id ||
    payment.bookingId !== bookingId ||
    invoice.amountPaise !== payment.amountPaise ||
    invoice.amountPaise !== booking.quote?.totalPaise
  ) {
    throw new HttpsError("internal", "The invoice does not match the approved booking payment.");
  }

  return serializeValue(await attachInvoiceLogo(projectCustomerInvoice(invoiceSnapshot.id, invoice, payment, {
    pdfDownloadsEnabled: invoiceSettingsSnapshot.exists
      ? validateInvoiceSettings(invoiceSettingsSnapshot.data()).pdfDownloadsEnabled
      : true
  })));
});

export const submitPayment = onCall(callableOptions, async (request) => {
  const input = validatePaymentInput(request.data);
  const bookingRef = db.collection("bookings").doc(input.bookingId);
  const paymentRef = db.collection("payments").doc(input.bookingId);
  const auditRef = db.collection("adminLogs").doc();
  const [initialBooking, initialPayment] = await Promise.all([
    bookingRef.get(),
    paymentRef.get()
  ]);
  if (!initialBooking.exists ||
      !hasBookingAccess(initialBooking.data(), input.accessToken, request.auth)) {
    throw new HttpsError("not-found", "Booking was not found.");
  }

  const utrHash = hashUtr(input.utrNumber);
  if (initialPayment.exists) {
    if (
      initialBooking.get("status") === "payment_submitted" &&
      initialPayment.get("utrHash") === utrHash
    ) {
      return { bookingId: input.bookingId, status: "payment_submitted", alreadySubmitted: true };
    }
    throw new HttpsError("failed-precondition", "Payment details have already been submitted for this booking.");
  }
  if (initialBooking.get("status") !== "awaiting_payment") {
    throw new HttpsError("failed-precondition", "This booking is not accepting payment submissions.");
  }

  const uid = request.auth?.uid;
  const screenshotOwner = initialBooking.get("accessTokenHash") ? "public" : uid;
  if (!screenshotOwner) {
    throw new HttpsError("not-found", "Booking was not found.");
  }
  const screenshotPath =
    `private/paymentScreenshots/${screenshotOwner}/${input.bookingId}/${input.screenshotId}.${input.screenshotExtension}`;
  const screenshot = getStorage(app).bucket(storageBucketName.value()).file(screenshotPath);
  const contentTypes = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    pdf: "application/pdf"
  };
  await screenshot.save(input.screenshotBytes, {
    resumable: false,
    metadata: {
      contentType: contentTypes[input.screenshotExtension],
      metadata: { bookingId: input.bookingId }
    },
    preconditionOpts: { ifGenerationMatch: 0 }
  });

  try {
    return await db.runTransaction(async (transaction) => {
      const bookingSnapshot = await transaction.get(bookingRef);
      const paymentSnapshot = await transaction.get(paymentRef);

      if (!bookingSnapshot.exists ||
          !hasBookingAccess(bookingSnapshot.data(), input.accessToken, request.auth)) {
        throw new HttpsError("not-found", "Booking was not found.");
      }

      if (bookingSnapshot.get("status") === "payment_submitted" && paymentSnapshot.exists) {
        if (
          paymentSnapshot.get("utrHash") === utrHash &&
          paymentSnapshot.get("screenshotPath") === screenshotPath
        ) {
          return { bookingId: input.bookingId, status: "payment_submitted", alreadySubmitted: true };
        }
        throw new HttpsError("failed-precondition", "Payment details have already been submitted for this booking.");
      }
      if (bookingSnapshot.get("status") !== "awaiting_payment" || paymentSnapshot.exists) {
        throw new HttpsError("failed-precondition", "This booking is not accepting payment submissions.");
      }

      const paymentTime = input.paymentTime;
      const bookingCreatedAt = bookingSnapshot.get("createdAt");
      if (bookingCreatedAt && paymentTime.getTime() < bookingCreatedAt.toMillis()) {
        throw new HttpsError("invalid-argument", "Payment time cannot be earlier than the booking.");
      }

      const duplicateQuery = db.collection("payments")
        .where("utrHash", "==", utrHash)
        .limit(1);
      const duplicateSnapshot = await transaction.get(duplicateQuery);
      if (!duplicateSnapshot.empty) {
        throw new HttpsError("already-exists", "This UTR/reference number has already been submitted.");
      }

      transaction.create(paymentRef, {
        bookingId: input.bookingId,
        ownerUid: uid || null,
        customer: bookingSnapshot.get("customer"),
        service: bookingSnapshot.get("quote.serviceName"),
        amountPaise: bookingSnapshot.get("quote.totalPaise"),
        currency: "INR",
        utrNumber: input.utrNumber,
        utrHash,
        paymentTime,
        screenshotPath,
        screenshotSize: input.screenshotBytes.length,
        screenshotContentType: contentTypes[input.screenshotExtension],
        status: "pending_review",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
      transaction.update(bookingRef, {
        status: "payment_submitted",
        payment: {
          status: "pending_review",
          utrNumber: input.utrNumber,
          paymentTime
        },
        updatedAt: FieldValue.serverTimestamp()
      });
      transaction.create(auditRef, {
        actorUid: uid || "public",
        action: "customerPaymentSubmitted",
        collection: "payments",
        documentId: input.bookingId,
        metadata: { status: "pending_review" },
        createdAt: FieldValue.serverTimestamp()
      });

      return { bookingId: input.bookingId, status: "payment_submitted", alreadySubmitted: false };
    });
  } catch (error) {
    try {
      await screenshot.delete({ ignoreNotFound: true });
    } catch (cleanupError) {
      console.error("Payment submission failed and its uploaded screenshot could not be removed.", cleanupError);
    }
    throw error;
  }
});
