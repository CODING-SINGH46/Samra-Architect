import { HttpsError } from "firebase-functions/v2/https";

export function projectCustomerInvoice(invoiceId, invoice, payment) {
  if (
    !invoice ||
    invoiceId !== invoice.bookingId ||
    invoice.status !== "issued" ||
    typeof invoice.invoiceNumber !== "string" ||
    typeof invoice.bookingId !== "string" ||
    !invoice.customer ||
    typeof invoice.customer.name !== "string" ||
    typeof invoice.customer.email !== "string" ||
    typeof invoice.customer.phone !== "string" ||
    typeof invoice.service !== "string" ||
    !Number.isSafeInteger(invoice.amountPaise) ||
    invoice.amountPaise < 1 ||
    invoice.currency !== "INR" ||
    !(invoice.issuedAt instanceof Date || typeof invoice.issuedAt?.toDate === "function")
  ) {
    throw new HttpsError("internal", "The issued invoice record is incomplete.");
  }
  if (
    !payment ||
    payment.status !== "approved" ||
    typeof payment.utrNumber !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9/_-]{5,34}$/.test(payment.utrNumber) ||
    !(payment.paymentTime instanceof Date || typeof payment.paymentTime?.toDate === "function")
  ) {
    throw new HttpsError("internal", "The invoice payment record is incomplete.");
  }

  return {
    id: invoiceId,
    invoiceNumber: invoice.invoiceNumber,
    bookingId: invoice.bookingId,
    customer: {
      name: invoice.customer.name,
      email: invoice.customer.email,
      phone: invoice.customer.phone,
      projectLocation: typeof invoice.customer.projectLocation === "string"
        ? invoice.customer.projectLocation
        : ""
    },
    service: invoice.service,
    amountPaise: invoice.amountPaise,
    currency: invoice.currency,
    payment: {
      status: payment.status,
      utrNumber: payment.utrNumber,
      paymentTime: payment.paymentTime
    },
    issuedAt: invoice.issuedAt
  };
}
