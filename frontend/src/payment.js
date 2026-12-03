import QRCode from "qrcode";

const bookingId = new URLSearchParams(window.location.search).get("bookingId");
const form = document.getElementById("utrForm");
const errorMessage = document.getElementById("paymentError");
const submitButton = document.getElementById("submitPayment");
const fileInput = document.getElementById("screenshot");
const filePreview = document.getElementById("filePreview");
const previewImage = document.getElementById("previewImage");
const fileName = document.getElementById("fileName");
const paymentNotice = document.getElementById("paymentNotice");
const paymentVerified = document.getElementById("paymentVerified");
const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2
});
const allowedTypes = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["application/pdf", "pdf"]
]);

let checkout;
let uploadedScreenshot;
let previewUrl;
let auth;
let storage;
let getBookingForCustomer;
let submitPayment;
let signInAnonymously;
let createStorageReference;
let uploadScreenshot;
submitButton.disabled = true;

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
}

function setFormVisible(visible) {
  document.getElementById("utrSection").classList.toggle("active", visible);
}

function updateFilePreview(file) {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = file.type.startsWith("image/") ? URL.createObjectURL(file) : "";
  previewImage.hidden = !previewUrl;
  previewImage.src = previewUrl;
  fileName.textContent = `${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)`;
  filePreview.hidden = false;
  filePreview.style.display = "block";
}

async function loadCheckout() {
  if (!bookingId || !/^[A-Za-z0-9_-]{20}$/.test(bookingId)) {
    throw new Error("A valid booking reference is required. Please start from the booking page.");
  }
  const [
    { auth: firebaseAuth, functions, storage: firebaseStorage },
    { signInAnonymously: anonymousSignIn },
    { httpsCallable },
    { ref, uploadBytes }
  ] = await Promise.all([
    import("./firebase.js"),
    import("firebase/auth"),
    import("firebase/functions"),
    import("firebase/storage")
  ]);
  auth = firebaseAuth;
  storage = firebaseStorage;
  signInAnonymously = anonymousSignIn;
  createStorageReference = ref;
  uploadScreenshot = uploadBytes;
  getBookingForCustomer = httpsCallable(functions, "getBookingForCustomer");
  submitPayment = httpsCallable(functions, "submitPayment");
  if (!auth.currentUser) await signInAnonymously(auth);

  const response = await getBookingForCustomer({ bookingId });
  checkout = response.data;
  const { quote, status } = checkout;
  document.getElementById("orderService").textContent = quote.serviceName;
  document.getElementById("orderAmount").textContent = currency.format(quote.totalPaise / 100);
  document.getElementById("bookingId").textContent = checkout.bookingId;
  document.getElementById("qrAmount").textContent = currency.format(quote.totalPaise / 100);
  document.getElementById("upiId").textContent = checkout.upiId || "Unavailable";

  if (status !== "awaiting_payment") {
    setFormVisible(false);
    const statusMessage = status === "payment_submitted"
      ? "Your payment details have been submitted and are awaiting review."
      : `This booking is ${status.replaceAll("_", " ")} and is not accepting payment details.`;
    paymentNotice.textContent = statusMessage;
    if (status === "payment_submitted") {
      paymentVerified.classList.add("show");
      paymentVerified.hidden = false;
      const link = document.createElement("a");
      link.href = `thankyou.html?bookingId=${encodeURIComponent(checkout.bookingId)}`;
      link.textContent = "View booking status";
      paymentNotice.append(" ", link);
    }
    return;
  }

  if (!checkout.upiId) throw new Error("Online payment is not available for this booking. Please contact us.");

  const upiParameters = new URLSearchParams({
    pa: checkout.upiId,
    pn: "Samra Architect",
    am: (quote.totalPaise / 100).toFixed(2),
    cu: "INR",
    tn: `Booking ${checkout.bookingId}`
  });
  await QRCode.toCanvas(
    document.getElementById("qrcode"),
    `upi://pay?${upiParameters}`,
    { width: 200, margin: 1, color: { dark: "#000000", light: "#FFFFFF" } }
  );
  const now = new Date();
  document.getElementById("paymentDateTime").value = new Date(
    now.getTime() - now.getTimezoneOffset() * 60000
  ).toISOString().slice(0, 16);
  submitButton.disabled = false;
}

fileInput.addEventListener("change", () => {
  errorMessage.hidden = true;
  const file = fileInput.files?.[0];
  uploadedScreenshot = undefined;
  if (!file) {
    filePreview.hidden = true;
    filePreview.style.display = "none";
    return;
  }
  if (!allowedTypes.has(file.type) || file.size < 1 || file.size > 5 * 1024 * 1024) {
    fileInput.value = "";
    filePreview.hidden = true;
    filePreview.style.display = "none";
    showError("Choose a JPG, PNG, WebP, or PDF file no larger than 5 MB.");
    return;
  }
  updateFilePreview(file);
});

document.getElementById("removeFile").addEventListener("click", () => {
  fileInput.value = "";
  uploadedScreenshot = undefined;
  filePreview.hidden = true;
  filePreview.style.display = "none";
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = "";
});

document.getElementById("copyUPI").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(checkout.upiId);
    paymentNotice.textContent = "UPI ID copied.";
  } catch (error) {
    console.error("Could not copy the UPI ID.", error);
    paymentNotice.textContent = "Copy is unavailable in this browser; select the UPI ID above.";
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorMessage.hidden = true;
  const file = fileInput.files?.[0];
  if (!file || !allowedTypes.has(file.type) || file.size < 1 || file.size > 5 * 1024 * 1024) {
    showError("Choose a valid payment screenshot no larger than 5 MB.");
    return;
  }

  submitButton.disabled = true;
  try {
    if (!uploadedScreenshot || uploadedScreenshot.file !== file) {
      const extension = allowedTypes.get(file.type);
      const screenshotId = crypto.randomUUID().replaceAll("-", "");
      const path = `private/paymentScreenshots/${auth.currentUser.uid}/${checkout.bookingId}/${screenshotId}.${extension}`;
      const screenshotRef = createStorageReference(storage, path);
      await uploadScreenshot(screenshotRef, file, { contentType: file.type });
      uploadedScreenshot = { file, screenshotId, extension };
    }

    const paymentDateTime = new Date(document.getElementById("paymentDateTime").value);
    if (!Number.isFinite(paymentDateTime.getTime())) {
      throw new Error("Enter a valid payment date and time.");
    }
    await submitPayment({
      bookingId: checkout.bookingId,
      utrNumber: document.getElementById("utrNumber").value.trim(),
      paymentDateTime: paymentDateTime.toISOString(),
      screenshotId: uploadedScreenshot.screenshotId,
      screenshotExtension: uploadedScreenshot.extension
    });
    window.location.assign(`thankyou.html?bookingId=${encodeURIComponent(checkout.bookingId)}`);
  } catch (error) {
    console.error("Payment details could not be submitted.", error);
    const messages = {
      "functions/already-exists": "This UTR/reference number has already been submitted.",
      "functions/failed-precondition": error.message || "This booking cannot accept payment details.",
      "functions/invalid-argument": error.message || "Check the payment details and try again.",
      "storage/unauthorized": "This booking cannot accept a screenshot upload. Refresh and try again."
    };
    showError(messages[error.code] || error.message || "Payment details could not be submitted. Please try again.");
    submitButton.disabled = false;
  }
});

document.getElementById("utrNumber").addEventListener("input", (event) => {
  event.target.value = event.target.value.replace(/\D/g, "").slice(0, 12);
});

loadCheckout().catch((error) => {
  console.error("Could not load booking payment details.", error);
  showError(error.message || "Could not load this booking. Please check the reference and try again.");
});
