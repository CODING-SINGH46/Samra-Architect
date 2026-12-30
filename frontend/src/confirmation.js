import { getBookingAccessToken } from "./booking-access.js";

const bookingId = new URLSearchParams(window.location.search).get("bookingId");
const accessToken = bookingId ? getBookingAccessToken(bookingId) : null;
const statusMessage = document.getElementById("confirmationStatus");
const errorMessage = document.getElementById("confirmationError");
const invoiceLink = document.getElementById("invoice-link");
const invoiceAvailability = document.getElementById("invoice-availability");
const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2
});

function setText(id, value) {
  document.getElementById(id).textContent = value || "—";
}

function readableStatus(value) {
  return value ? value.replaceAll("_", " ") : "not submitted";
}

async function loadBooking() {
  if (!bookingId || !/^[A-Za-z0-9_-]{20}$/.test(bookingId)) {
    throw new Error("A valid booking reference is required. Please return to the booking page.");
  }

  const [{ functions }, { httpsCallable }] = await Promise.all([
    import("./firebase.js"),
    import("firebase/functions")
  ]);

  const getBookingForCustomer = httpsCallable(functions, "getBookingForCustomer");
  const response = await getBookingForCustomer({
    bookingId,
    ...(accessToken ? { accessToken } : {})
  });
  const booking = response.data;
  setText("bookingId", booking.bookingNumber || booking.bookingId);
  setText("serviceName", booking.quote.serviceName);
  setText("quoteAmount", currency.format(booking.quote.totalPaise / 100));
  setText("bookingStatus", readableStatus(booking.status));
  setText("paymentStatus", readableStatus(booking.payment?.status));
  setText("utrNumber", booking.payment?.utrNumber);
  setText(
    "paymentTime",
    booking.payment?.paymentTime
      ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" })
        .format(new Date(booking.payment.paymentTime))
      : "—"
  );
  setText("customerName", booking.customer.name);
  setText("customerEmail", booking.customer.email);
  setText("customerPhone", booking.customer.phone);
  setText("projectLocation", booking.customer.projectLocation);

  statusMessage.textContent = booking.payment?.status === "pending_review"
    ? "Payment details were received and are awaiting verification. No invoice is issued until payment is approved."
    : booking.payment?.status === "approved"
      ? booking.invoiceAvailable
        ? "Your payment has been approved. Your invoice is ready."
        : "Your payment has been approved. The invoice is not available yet."
      : booking.payment?.status === "rejected"
        ? "Your payment submission was not approved. Please contact us for assistance."
        : "Your booking is saved. Payment details have not been submitted.";

  if (booking.invoiceAvailable) {
    invoiceLink.href = `invoice.html?bookingId=${encodeURIComponent(booking.bookingId)}`;
    invoiceLink.hidden = false;
  } else if (booking.payment?.status === "pending_review") {
    invoiceAvailability.textContent = "An invoice will be available here after your payment has been approved.";
    invoiceAvailability.hidden = false;
  }
}

loadBooking().catch((error) => {
  console.error("Could not load booking confirmation.", error);
  statusMessage.textContent = "We couldn't load this booking.";
  errorMessage.textContent = error.message || "Please check your connection and booking reference.";
  errorMessage.hidden = false;
});
