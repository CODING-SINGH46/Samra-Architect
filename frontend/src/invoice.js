import { jsPDF } from "jspdf";
import { getBookingAccessToken } from "./booking-access.js";

const query = new URLSearchParams(window.location.search);
const bookingId = query.get("bookingId");
const adminMode = query.get("admin") === "true";
const accessToken = bookingId ? getBookingAccessToken(bookingId) : null;
const loading = document.getElementById("invoice-loading");
const errorMessage = document.getElementById("invoice-error");
const invoiceDocument = document.getElementById("invoice-document");
const invoiceActions = document.getElementById("invoice-actions");
const pdfDisabledMessage = document.getElementById("pdf-disabled-message");
const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2
});
const pdfCurrency = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const dateTime = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short"
});

let issuedInvoice;
let storage;
let getBytes;
let storageRef;

function setText(id, value) {
  document.getElementById(id).textContent = value || "—";
}

function formatPdfAmount(amountPaise) {
  return `INR ${pdfCurrency.format(amountPaise / 100)}`;
}

function createInvoiceRow(label, amountPaise, isBold = false) {
  const row = document.createElement("div");
  row.className = `invoice-total${isBold ? " grand-total" : ""}`;
  const labelElement = document.createElement("span");
  labelElement.textContent = label;
  const amountElement = document.createElement("span");
  amountElement.textContent = currency.format(amountPaise / 100);
  row.append(labelElement, amountElement);
  return row;
}

function addText(doc, text, x, y, width, lineHeight = 5) {
  const lines = doc.splitTextToSize(String(text || ""), width);
  doc.text(lines, x, y);
  return y + lines.length * lineHeight;
}

function getAmountInWords(amountPaise) {
  const ones = [
    "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
    "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
    "Seventeen", "Eighteen", "Nineteen"
  ];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  function underThousand(value) {
    const words = [];
    if (value >= 100) {
      words.push(`${ones[Math.floor(value / 100)]} Hundred`);
      value %= 100;
    }
    if (value >= 20) {
      words.push(tens[Math.floor(value / 10)]);
      value %= 10;
    }
    if (value > 0) words.push(ones[value]);
    return words.join(" ");
  }

  let rupees = Math.floor(amountPaise / 100);
  const paise = amountPaise % 100;
  const parts = [];
  for (const [size, name] of [
    [100000000000, "Kharab"],
    [1000000000, "Arab"],
    [10000000, "Crore"],
    [100000, "Lakh"],
    [1000, "Thousand"],
    [1, ""]
  ]) {
    const value = Math.floor(rupees / size);
    if (value) parts.push(`${underThousand(value)}${name ? ` ${name}` : ""}`);
    rupees %= size;
  }
  let words = `${parts.join(" ") || "Zero"} Rupees`;
  if (paise) words += ` and ${underThousand(paise)} Paise`;
  return `${words} Only`;
}

function getImageDataUrl(bytes, path) {
  const extension = path.split(".").pop().toLowerCase();
  const mime = extension === "jpg" || extension === "jpeg"
    ? "image/jpeg"
    : extension === "png"
      ? "image/png"
      : extension === "webp"
        ? "image/webp"
        : null;
  if (!mime) throw new Error("The saved invoice logo must be a JPG, PNG, or WebP image to embed it in the PDF.");
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

async function loadInvoice() {
  if (!bookingId || !/^[A-Za-z0-9_-]{20}$/.test(bookingId)) {
    throw new Error("A valid booking reference is required to retrieve this invoice.");
  }

  const [{ functions, storage: firebaseStorage }, { httpsCallable }, storageModule] = await Promise.all([
    import("./firebase.js"),
    import("firebase/functions"),
    import("firebase/storage")
  ]);
  storage = firebaseStorage;
  getBytes = storageModule.getBytes;
  storageRef = storageModule.ref;

  const getInvoice = httpsCallable(
    functions,
    adminMode ? "adminGetInvoice" : "getInvoiceForCustomer"
  );
  const response = await getInvoice(adminMode
    ? { bookingId }
    : { bookingId, ...(accessToken ? { accessToken } : {}) });
  issuedInvoice = response.data;
  const issuedDate = issuedInvoice.issuedAt ? new Date(issuedInvoice.issuedAt) : null;
  const paymentDate = issuedInvoice.payment.paymentTime ? new Date(issuedInvoice.payment.paymentTime) : null;
  if (!issuedDate || Number.isNaN(issuedDate.getTime()) || !paymentDate || Number.isNaN(paymentDate.getTime())) {
    throw new Error("The issued invoice is missing required dates. Please contact support.");
  }

  const seller = issuedInvoice.seller || {};
  const bank = issuedInvoice.bank || {};
  const tax = issuedInvoice.tax || { enabled: false, taxablePaise: issuedInvoice.amountPaise };
  const sellerAddress = [
    seller.address,
    [seller.city, seller.state, seller.postalCode].filter(Boolean).join(", "),
    seller.country
  ].filter(Boolean).join("\n");

  setText("seller-name", seller.legalName || "Samra Architect");
  const tradeName = document.getElementById("seller-trade");
  tradeName.textContent = seller.tradeName || "";
  tradeName.hidden = !seller.tradeName;
  const gstin = document.getElementById("seller-gstin");
  gstin.textContent = seller.gstin ? `GSTIN: ${seller.gstin}` : "";
  gstin.hidden = !seller.gstin;
  setText("seller-address", sellerAddress);
  setText("invoice-title", tax.enabled ? "TAX INVOICE" : "PAYMENT INVOICE");
  setText("invoice-number", issuedInvoice.invoiceNumber);
  setText("customer-name", issuedInvoice.customer.name);
  setText("customer-email", issuedInvoice.customer.email);
  setText("customer-phone", issuedInvoice.customer.phone);
  setText("customer-location", issuedInvoice.customer.projectLocation);
  setText("booking-id", issuedInvoice.bookingId);
  setText("issued-at", dateTime.format(issuedDate));
  setText("invoice-currency", issuedInvoice.currency || "INR");
  setText("payment-utr", issuedInvoice.payment.utrNumber);
  setText("payment-date", dateTime.format(paymentDate));

  const invoiceLines = document.getElementById("invoice-lines");
  const serviceRow = document.createElement("tr");
  const description = document.createElement("td");
  description.textContent = issuedInvoice.service || "Architectural service";
  const quantity = document.createElement("td");
  quantity.textContent = "1";
  const amount = document.createElement("td");
  amount.textContent = currency.format((tax.taxablePaise ?? issuedInvoice.amountPaise) / 100);
  serviceRow.append(description, quantity, amount);
  invoiceLines.replaceChildren(serviceRow);

  const subtotalPaise = tax.taxablePaise ?? issuedInvoice.amountPaise;
  setText("subtotal-amount", currency.format(subtotalPaise / 100));
  const taxLines = document.getElementById("tax-lines");
  taxLines.replaceChildren();
  if (tax.enabled) {
    const halfRate = Number((tax.ratePercent / 2).toFixed(2));
    taxLines.append(
      createInvoiceRow(`CGST (${halfRate}%)`, tax.cgstPaise || 0),
      createInvoiceRow(`SGST (${halfRate}%)`, tax.sgstPaise || 0)
    );
  }
  setText("total-paid", currency.format(issuedInvoice.amountPaise / 100));

  const bankEntries = [
    ["Bank name", bank.name],
    ["Account number", bank.accountNumber],
    ["IFSC code", bank.ifscCode],
    ["Branch", bank.branch]
  ].filter(([, value]) => value);
  const bankSection = document.getElementById("invoice-bank");
  bankSection.hidden = bankEntries.length === 0;
  document.getElementById("bank-details").replaceChildren(...bankEntries.map(([label, value]) => {
    const line = document.createElement("p");
    line.textContent = `${label}: ${value}`;
    return line;
  }));

  const termsSection = document.getElementById("invoice-terms");
  termsSection.hidden = !issuedInvoice.terms;
  setText("terms-text", issuedInvoice.terms);
  const signature = document.getElementById("invoice-signature");
  signature.hidden = !issuedInvoice.signature;
  signature.textContent = issuedInvoice.signature ? `Authorized signatory\n${issuedInvoice.signature}` : "";
  setText("invoice-footer", issuedInvoice.footerText || "Thank you for your business!");

  if (issuedInvoice.logoPath) {
    const logo = document.getElementById("seller-logo");
    try {
      const logoUrl = await storageModule.getDownloadURL(storageRef(storage, issuedInvoice.logoPath));
      logo.src = logoUrl;
      logo.hidden = false;
    } catch (error) {
      console.error("Could not load the saved invoice logo.", error);
      errorMessage.textContent = "The invoice was loaded, but its saved logo could not be displayed.";
      errorMessage.hidden = false;
    }
  }

  const confirmationUrl = `thankyou.html?bookingId=${encodeURIComponent(issuedInvoice.bookingId)}`;
  document.getElementById("confirmation-link").href = confirmationUrl;
  document.getElementById("back-to-confirmation").href = confirmationUrl;
  if (adminMode) {
    document.getElementById("confirmation-link").hidden = true;
    document.getElementById("back-to-confirmation").hidden = true;
  }

  const pdfEnabled = issuedInvoice.pdfDownloadsEnabled !== false;
  document.getElementById("download-invoice").hidden = !pdfEnabled;
  pdfDisabledMessage.hidden = pdfEnabled;
  loading.hidden = true;
  invoiceDocument.hidden = false;
  invoiceActions.hidden = false;
  if (pdfEnabled && query.get("download") === "true") {
    window.requestAnimationFrame(downloadInvoicePdf);
  }
}

async function downloadInvoicePdf() {
  const button = document.getElementById("download-invoice");
  button.disabled = true;
  errorMessage.hidden = true;
  try {
    const doc = new jsPDF({ format: "a4", unit: "mm" });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const left = 16;
    const right = pageWidth - 16;
    let y = 16;
    const seller = issuedInvoice.seller || {};
    const tax = issuedInvoice.tax || { enabled: false, taxablePaise: issuedInvoice.amountPaise };

    doc.setProperties({
      title: `Invoice ${issuedInvoice.invoiceNumber}`,
      subject: "Samra Architect payment invoice",
      author: seller.legalName || "Samra Architect",
      creator: "Samra Architect invoice system"
    });
    doc.setFillColor(44, 62, 80);
    doc.rect(0, 0, pageWidth, 4, "F");

    let logoWidth = 0;
    let logoWarning = "";
    if (issuedInvoice.logoPath) {
      try {
        const bytes = await getBytes(storageRef(storage, issuedInvoice.logoPath), 2 * 1024 * 1024);
        const imageData = getImageDataUrl(bytes, issuedInvoice.logoPath);
        const logoExtension = issuedInvoice.logoPath.split(".").pop().toLowerCase();
        const logoFormat = logoExtension === "png" ? "PNG" : logoExtension === "webp" ? "WEBP" : "JPEG";
        doc.addImage(imageData, logoFormat, left, y, 34, 22);
        logoWidth = 40;
      } catch (error) {
        console.error("Could not embed the saved invoice logo in the PDF.", error);
        logoWarning = " The PDF was downloaded without the invoice logo because the saved logo could not be embedded.";
      }
    }

    const sellerX = left + logoWidth;
    const sellerWidth = right - sellerX;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.setTextColor(44, 62, 80);
    doc.text(seller.legalName || "Samra Architect", sellerX, y + 5);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(55, 65, 75);
    let sellerY = y + 10;
    for (const line of [
      seller.tradeName && `Trade name: ${seller.tradeName}`,
      seller.gstin && `GSTIN: ${seller.gstin}`,
      seller.address,
      [seller.city, seller.state, seller.postalCode].filter(Boolean).join(", "),
      seller.country
    ].filter(Boolean)) {
      sellerY = addText(doc, line, sellerX, sellerY, sellerWidth, 3.8);
    }
    y = Math.max(y + 28, sellerY + 4);
    doc.setDrawColor(201, 161, 74);
    doc.setLineWidth(0.8);
    doc.line(left, y, right, y);
    y += 9;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.setTextColor(201, 161, 74);
    doc.text(tax.enabled ? "TAX INVOICE" : "PAYMENT INVOICE", left, y);
    doc.setFontSize(8);
    doc.setTextColor(44, 62, 80);
    doc.text("PAYMENT APPROVED", right, y, { align: "right" });
    y += 7;
    doc.setFont("helvetica", "normal");
    doc.setTextColor(25, 30, 35);
    doc.text(`Invoice No: ${issuedInvoice.invoiceNumber}`, left, y);
    doc.text(`Booking ID: ${issuedInvoice.bookingId}`, right, y, { align: "right" });
    y += 5;
    doc.text(`Issued: ${dateTime.format(new Date(issuedInvoice.issuedAt))}`, left, y);
    y += 10;

    doc.setFont("helvetica", "bold");
    doc.setTextColor(44, 62, 80);
    doc.text("BILL TO", left, y);
    doc.text("PAYMENT DETAILS", pageWidth / 2 + 4, y);
    y += 5;
    doc.setFont("helvetica", "normal");
    doc.setTextColor(25, 30, 35);
    let customerY = y;
    for (const line of [
      issuedInvoice.customer.name,
      issuedInvoice.customer.email,
      issuedInvoice.customer.phone,
      issuedInvoice.customer.projectLocation
    ].filter(Boolean)) {
      customerY = addText(doc, line, left, customerY, 82, 4);
    }
    let paymentY = y;
    for (const line of [
      "Status: Approved",
      "Method: Manual bank/UPI transfer",
      `UTR/reference: ${issuedInvoice.payment.utrNumber}`,
      `Payment date: ${dateTime.format(new Date(issuedInvoice.payment.paymentTime))}`
    ]) {
      paymentY = addText(doc, line, pageWidth / 2 + 4, paymentY, 80, 4);
    }
    y = Math.max(customerY, paymentY) + 8;

    function addTableHeader() {
      doc.setFillColor(44, 62, 80);
      doc.rect(left, y, right - left, 9, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(255, 255, 255);
      doc.text("DESCRIPTION", left + 3, y + 6);
      doc.text("QTY", right - 39, y + 6, { align: "right" });
      doc.text("AMOUNT", right - 3, y + 6, { align: "right" });
      y += 9;
    }
    function ensurePageSpace(height) {
      if (y + height <= pageHeight - 30) return;
      doc.addPage();
      y = 18;
    }
    const descriptionLines = doc.splitTextToSize(issuedInvoice.service || "Architectural service", right - left - 58);
    const serviceRowHeight = Math.max(12, descriptionLines.length * 4 + 6);
    ensurePageSpace(9 + serviceRowHeight + 4);
    addTableHeader();
    doc.setDrawColor(225, 228, 232);
    doc.rect(left, y, right - left, serviceRowHeight);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(25, 30, 35);
    doc.text(descriptionLines, left + 3, y + 5);
    doc.text("1", right - 39, y + 5, { align: "right" });
    doc.text(formatPdfAmount(tax.taxablePaise ?? issuedInvoice.amountPaise), right - 3, y + 5, { align: "right" });
    y += serviceRowHeight + 4;

    const summaries = [
      ["Subtotal", tax.taxablePaise ?? issuedInvoice.amountPaise]
    ];
    if (tax.enabled) {
      const halfRate = Number((tax.ratePercent / 2).toFixed(2));
      summaries.push(
        [`CGST (${halfRate}%)`, tax.cgstPaise || 0],
        [`SGST (${halfRate}%)`, tax.sgstPaise || 0]
      );
    }
    for (const [label, amountPaise] of summaries) {
      ensurePageSpace(7);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(45, 50, 55);
      doc.text(label, right - 67, y, { align: "right" });
      doc.text(formatPdfAmount(amountPaise), right - 3, y, { align: "right" });
      y += 6;
    }
    ensurePageSpace(9);
    doc.setDrawColor(201, 161, 74);
    doc.line(right - 72, y, right, y);
    y += 6;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(44, 62, 80);
    doc.text("TOTAL PAID", right - 67, y, { align: "right" });
    doc.text(formatPdfAmount(issuedInvoice.amountPaise), right - 3, y, { align: "right" });
    y += 7;
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8);
    doc.setTextColor(90, 95, 100);
    y = addText(doc, `Amount in words: ${getAmountInWords(issuedInvoice.amountPaise)}`, left, y, right - left, 4);
    y += 5;

    const bank = issuedInvoice.bank || {};
    const bankLines = [
      bank.name && `Bank name: ${bank.name}`,
      bank.accountNumber && `Account number: ${bank.accountNumber}`,
      bank.ifscCode && `IFSC code: ${bank.ifscCode}`,
      bank.branch && `Branch: ${bank.branch}`
    ].filter(Boolean);
    if (bankLines.length) {
      ensurePageSpace(10 + bankLines.length * 5);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(44, 62, 80);
      doc.text("BANK DETAILS", left, y);
      y += 5;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(25, 30, 35);
      for (const line of bankLines) {
        y = addText(doc, line, left, y, right - left, 4);
      }
      y += 4;
    }

    if (issuedInvoice.terms) {
      const termLines = doc.splitTextToSize(issuedInvoice.terms, right - left);
      ensurePageSpace(10 + termLines.length * 4);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(44, 62, 80);
      doc.text("TERMS & CONDITIONS", left, y);
      y += 5;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(25, 30, 35);
      doc.text(termLines, left, y);
      y += termLines.length * 4 + 5;
    }

    if (issuedInvoice.signature) {
      ensurePageSpace(15);
      const signX = right - 62;
      doc.setDrawColor(135, 144, 154);
      doc.line(signX, y + 6, right, y + 6);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(45, 50, 55);
      doc.text("Authorized signatory", right, y + 10, { align: "right" });
      doc.setFont("helvetica", "bold");
      doc.text(issuedInvoice.signature, right, y + 14, { align: "right" });
    }

    const pageCount = doc.internal.getNumberOfPages();
    for (let page = 1; page <= pageCount; page += 1) {
      doc.setPage(page);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.setTextColor(120, 125, 130);
      const footer = issuedInvoice.footerText || "Thank you for your business!";
      doc.text(doc.splitTextToSize(footer, right - left), pageWidth / 2, pageHeight - 22, { align: "center" });
      doc.text(`Page ${page} of ${pageCount}`, right, pageHeight - 7, { align: "right" });
    }

    const safeInvoiceNumber = String(issuedInvoice.invoiceNumber).replace(/[^A-Za-z0-9_-]/g, "_");
    doc.save(`Invoice_${safeInvoiceNumber}.pdf`);
    if (logoWarning) {
      errorMessage.textContent = logoWarning.trim();
      errorMessage.hidden = false;
    }
  } catch (error) {
    console.error("Could not generate the invoice PDF.", error);
    errorMessage.textContent = error.message || "The invoice PDF could not be generated. Please try again.";
    errorMessage.hidden = false;
  } finally {
    button.disabled = false;
  }
}

document.getElementById("download-invoice").addEventListener("click", downloadInvoicePdf);

loadInvoice().catch((error) => {
  console.error("Could not load the issued invoice.", error);
  loading.hidden = true;
  errorMessage.textContent = error.message || "Invoice unavailable. It is shown only after payment approval.";
  errorMessage.hidden = false;
});
