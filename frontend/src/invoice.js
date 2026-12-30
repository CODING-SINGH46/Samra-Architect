import { getBookingAccessToken } from "./booking-access.js";

const bookingId = new URLSearchParams(window.location.search).get("bookingId");
const query = new URLSearchParams(window.location.search);
const adminMode = query.get("admin") === "true";
const printOnLoad = adminMode && query.get("print") === "true";
const accessToken = bookingId ? getBookingAccessToken(bookingId) : null;
const loading = document.getElementById("invoice-loading");
const errorMessage = document.getElementById("invoice-error");
const invoiceDocument = document.getElementById("invoice-document");
const invoiceActions = document.getElementById("invoice-actions");
const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2
});
const dateTime = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short"
});

function setText(id, value) {
  document.getElementById(id).textContent = value || "—";
}

async function loadInvoice() {
  if (!bookingId || !/^[A-Za-z0-9_-]{20}$/.test(bookingId)) {
    throw new Error("A valid booking reference is required to retrieve this invoice.");
  }
  const [{ functions }, { httpsCallable }] = await Promise.all([
    import("./firebase.js"),
    import("firebase/functions")
  ]);

  const getInvoice = httpsCallable(
    functions,
    adminMode ? "adminGetInvoice" : "getInvoiceForCustomer"
  );
  const response = await getInvoice(adminMode
    ? { bookingId }
    : { bookingId, ...(accessToken ? { accessToken } : {}) });
  const invoice = response.data;
  const issuedDate = invoice.issuedAt ? new Date(invoice.issuedAt) : null;
  const paymentDate = invoice.payment.paymentTime ? new Date(invoice.payment.paymentTime) : null;
  if (!issuedDate || Number.isNaN(issuedDate.getTime()) || !paymentDate || Number.isNaN(paymentDate.getTime())) {
    throw new Error("The issued invoice is missing required dates. Please contact support.");
  }

  setText("invoice-number", invoice.invoiceNumber);
  setText("customer-name", invoice.customer.name);
  setText("customer-email", invoice.customer.email);
  setText("customer-phone", invoice.customer.phone);
  setText("customer-location", invoice.customer.projectLocation);
  setText("booking-id", invoice.bookingId);
  setText("issued-at", dateTime.format(issuedDate));
  setText("service-name", invoice.service);
  setText("line-amount", currency.format(invoice.amountPaise / 100));
  setText("total-paid", currency.format(invoice.amountPaise / 100));
  setText("payment-utr", invoice.payment.utrNumber);
  setText("payment-date", dateTime.format(paymentDate));

  const confirmationUrl = `thankyou.html?bookingId=${encodeURIComponent(invoice.bookingId)}`;
  document.getElementById("confirmation-link").href = confirmationUrl;
  document.getElementById("back-to-confirmation").href = confirmationUrl;
  if (adminMode) {
    document.getElementById("confirmation-link").hidden = true;
    document.getElementById("back-to-confirmation").hidden = true;
  }
  loading.hidden = true;
  invoiceDocument.hidden = false;
  invoiceActions.hidden = false;
  if (printOnLoad) {
    window.requestAnimationFrame(() => window.print());
  }
}

document.getElementById("print-invoice").addEventListener("click", () => window.print());

loadInvoice().catch((error) => {
  console.error("Could not load the issued invoice.", error);
  loading.hidden = true;
  errorMessage.textContent = error.message || "Invoice unavailable. It is shown only after payment approval.";
  errorMessage.hidden = false;
});
