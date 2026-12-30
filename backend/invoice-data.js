import { HttpsError } from "firebase-functions/v2/https";

export function snapshotInvoiceTax(quote) {
  if (!quote || !Number.isSafeInteger(quote.totalPaise) || quote.totalPaise < 1) {
    throw new HttpsError("internal", "The booking quote is incomplete.");
  }
  const gstEnabled = quote.gstEnabled === true;
  const taxablePaise = Number.isSafeInteger(quote.taxablePaise)
    ? quote.taxablePaise
    : quote.totalPaise;
  const cgstPaise = Number.isSafeInteger(quote.cgstPaise) ? quote.cgstPaise : 0;
  const sgstPaise = Number.isSafeInteger(quote.sgstPaise) ? quote.sgstPaise : 0;
  const gstPaise = Number.isSafeInteger(quote.gstPaise) ? quote.gstPaise : 0;
  const subtotalPaise = Number.isSafeInteger(quote.subtotalPaise)
    ? quote.subtotalPaise
    : taxablePaise;
  if (
    taxablePaise < 0 ||
    subtotalPaise !== taxablePaise ||
    gstPaise !== cgstPaise + sgstPaise ||
    quote.totalPaise !== taxablePaise + gstPaise ||
    (gstEnabled && (
      !Number.isSafeInteger(quote.taxablePaise) ||
      !Number.isSafeInteger(quote.cgstPaise) ||
      !Number.isSafeInteger(quote.sgstPaise) ||
      !Number.isSafeInteger(quote.gstPaise)
    )) ||
    (gstEnabled && (!Number.isFinite(quote.gstRate) || quote.gstRate <= 0 || quote.gstRate > 100)) ||
    (!gstEnabled && gstPaise !== 0)
  ) {
    throw new HttpsError("internal", "The booking quote tax totals are inconsistent.");
  }

  return {
    subtotalPaise,
    taxablePaise,
    gstEnabled,
    taxInclusive: typeof quote.taxInclusive === "boolean" ? quote.taxInclusive : true,
    gstRate: Number.isFinite(quote.gstRate) ? quote.gstRate : 18,
    cgstPaise,
    sgstPaise,
    gstPaise
  };
}

export function projectCustomerInvoice(
  invoiceId,
  invoice,
  payment,
  { pdfDownloadsEnabled = invoice?.pdfDownloadsEnabled !== false } = {}
) {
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
  if (invoice.taxablePaise !== undefined) {
    const taxFields = [
      invoice.taxablePaise,
      invoice.cgstPaise,
      invoice.sgstPaise,
      invoice.gstPaise
    ];
    if (
      taxFields.some((amount) => !Number.isSafeInteger(amount) || amount < 0) ||
      typeof invoice.gstEnabled !== "boolean" ||
      typeof invoice.taxInclusive !== "boolean" ||
      invoice.subtotalPaise !== invoice.taxablePaise ||
      invoice.gstPaise !== invoice.cgstPaise + invoice.sgstPaise ||
      invoice.amountPaise !== invoice.taxablePaise + invoice.gstPaise ||
      (invoice.gstEnabled !== true && invoice.gstPaise !== 0) ||
      (invoice.gstEnabled === true && (
        !Number.isFinite(invoice.gstRate) ||
        invoice.gstRate <= 0 ||
        invoice.gstRate > 100
      ))
    ) {
      throw new HttpsError("internal", "The issued invoice tax totals are inconsistent.");
    }
  }

  return {
    id: invoiceId,
    invoiceNumber: invoice.invoiceNumber,
    bookingNumber: typeof invoice.bookingNumber === "string"
      ? invoice.bookingNumber
      : invoice.bookingId,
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
    tax: {
      enabled: invoice.gstEnabled === true,
      inclusive: invoice.taxInclusive !== false,
      ratePercent: Number.isFinite(invoice.gstRate) ? invoice.gstRate : 18,
      taxablePaise: Number.isSafeInteger(invoice.taxablePaise)
        ? invoice.taxablePaise
        : invoice.amountPaise,
      cgstPaise: Number.isSafeInteger(invoice.cgstPaise) ? invoice.cgstPaise : 0,
      sgstPaise: Number.isSafeInteger(invoice.sgstPaise) ? invoice.sgstPaise : 0,
      totalPaise: Number.isSafeInteger(invoice.gstPaise) ? invoice.gstPaise : 0
    },
    seller: {
      legalName: invoice.legalName || "Samra Architect",
      tradeName: invoice.tradeName || "",
      gstin: invoice.sellerGstin || "",
      country: invoice.country || "India",
      address: invoice.address || "",
      city: invoice.city || "",
      state: invoice.state || "",
      postalCode: invoice.postalCode || ""
    },
    bank: {
      name: invoice.bankName || "",
      accountNumber: invoice.accountNumber || "",
      ifscCode: invoice.ifscCode || "",
      branch: invoice.branch || ""
    },
    logoPath: invoice.logoPath || "",
    footerText: invoice.footerText || "Thank you for your business!",
    terms: invoice.terms || "",
    signature: invoice.signature || "",
    pdfDownloadsEnabled,
    payment: {
      status: payment.status,
      utrNumber: payment.utrNumber,
      paymentTime: payment.paymentTime
    },
    issuedAt: invoice.issuedAt
  };
}
