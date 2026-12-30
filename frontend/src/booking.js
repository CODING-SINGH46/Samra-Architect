import { formatServiceCategory } from "./service-category.js";

const form = document.getElementById("bookingForm");
const categorySelect = document.getElementById("category");
const serviceSelect = document.getElementById("service");
const planGroup = document.getElementById("planGroup");
const areaGroup = document.getElementById("sqftGroup");
const areaInput = document.getElementById("sqft");
const priceSummary = document.getElementById("priceSummary");
const serviceName = document.getElementById("serviceName");
const servicePrice = document.getElementById("servicePrice");
const taxSummary = document.getElementById("taxSummary");
const taxLabel = document.getElementById("taxLabel");
const taxAmount = document.getElementById("taxAmount");
const totalSummary = document.getElementById("totalSummary");
const totalAmount = document.getElementById("totalAmount");
const errorMessage = document.getElementById("bookingError");
const submitButton = document.getElementById("bookingSubmit");
const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2
});

let services = [];
let createBooking;
let taxSettings = { gstEnabled: false, taxInclusive: true, gstRate: 18 };

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
}

function resetSelection() {
  serviceSelect.replaceChildren(new Option("Choose plan...", ""));
  serviceSelect.disabled = true;
  planGroup.style.display = "none";
  areaGroup.style.display = "none";
  areaInput.required = false;
  areaInput.value = "";
  priceSummary.style.display = "none";
  taxSummary.hidden = true;
  totalSummary.hidden = true;
}

function updateEstimate() {
  const service = services.find((item) => item.id === serviceSelect.value);
  if (!service) {
    priceSummary.style.display = "none";
    return;
  }

  const perSquareFoot = service.priceType === "perSqft";
  const area = Number(areaInput.value);
  const hasArea = Number.isInteger(area) && area > 0;
  serviceName.textContent = perSquareFoot && hasArea
    ? `${service.name} (${area.toLocaleString("en-IN")} sq.ft)`
    : service.name;
  const hasEstimate = !perSquareFoot || hasArea;
  const serviceAmountPaise = Math.round(service.price * 100) * (perSquareFoot && hasArea ? area : 1);
  let taxablePaise = serviceAmountPaise;
  let gstPaise = 0;
  let totalPaise = serviceAmountPaise;
  if (taxSettings.gstEnabled && hasEstimate) {
    if (taxSettings.taxInclusive) {
      taxablePaise = Math.round(serviceAmountPaise * 100 / (100 + taxSettings.gstRate));
      gstPaise = serviceAmountPaise - taxablePaise;
    } else {
      gstPaise = Math.round(serviceAmountPaise * taxSettings.gstRate / 100);
      totalPaise += gstPaise;
    }
  }
  servicePrice.textContent = perSquareFoot && !hasArea
    ? `${currency.format(service.price)} per sq.ft`
    : currency.format(taxablePaise / 100);
  taxSummary.hidden = !taxSettings.gstEnabled || !hasEstimate;
  totalSummary.hidden = !taxSettings.gstEnabled || !hasEstimate;
  taxLabel.textContent = `GST${taxSettings.taxInclusive ? " included" : ""} (${taxSettings.gstRate}%)`;
  taxAmount.textContent = currency.format(gstPaise / 100);
  totalAmount.textContent = currency.format(totalPaise / 100);
  priceSummary.style.display = "block";
}

function populateServices() {
  const category = categorySelect.value;
  resetSelection();
  if (!category) return;

  const matchingServices = services.filter((service) => service.category === category);
  for (const service of matchingServices) {
    serviceSelect.add(new Option(
      `${service.name} — ${currency.format(service.price)}${service.priceType === "perSqft" ? " per sq.ft" : ""}`,
      service.id
    ));
  }
  serviceSelect.disabled = matchingServices.length === 0;
  planGroup.style.display = "block";
  if (matchingServices.length === 0) {
    showError("There are currently no services available in this category.");
  }
}

async function initializeBooking() {
  try {
    const [{ functions }, { httpsCallable }] = await Promise.all([
      import("./firebase.js"),
      import("firebase/functions")
    ]);
    const getPublicSiteData = httpsCallable(functions, "getPublicSiteData");
    createBooking = httpsCallable(functions, "createBooking");
    const response = await getPublicSiteData();
    services = response.data.services;
    if (response.data.taxSettings) taxSettings = response.data.taxSettings;

    if (!Array.isArray(services) || services.length === 0) {
      showError("Online booking is temporarily unavailable. Please contact us directly.");
      categorySelect.replaceChildren(new Option("No categories available", ""));
      submitButton.disabled = true;
      return;
    }

    const categories = [...new Set(services.map((service) => service.category))];
    categorySelect.replaceChildren(new Option("Choose category...", ""));
    for (const category of categories) {
      categorySelect.add(new Option(formatServiceCategory(category), category));
    }
    categorySelect.disabled = false;
    populateServices();
  } catch (error) {
    console.error("Could not load booking services.", error);
    showError("Could not load current services. Please refresh the page or contact us.");
    submitButton.disabled = true;
  }
}

categorySelect.addEventListener("change", () => {
  errorMessage.hidden = true;
  populateServices();
});

serviceSelect.addEventListener("change", () => {
  const service = services.find((item) => item.id === serviceSelect.value);
  const perSquareFoot = service?.priceType === "perSqft";
  areaGroup.style.display = perSquareFoot ? "block" : "none";
  areaInput.required = perSquareFoot;
  if (!perSquareFoot) areaInput.value = "";
  updateEstimate();
});

areaInput.addEventListener("input", updateEstimate);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorMessage.hidden = true;

  const selectedService = services.find((item) => item.id === serviceSelect.value);
  if (!selectedService) {
    showError("Select an available service before continuing.");
    return;
  }

  submitButton.disabled = true;
  try {
    const payload = {
      name: document.getElementById("name").value.trim(),
      email: document.getElementById("email").value.trim(),
      phone: document.getElementById("phone").value.trim(),
      projectLocation: document.getElementById("address").value.trim(),
      serviceId: selectedService.id,
      termsAccepted: document.getElementById("terms").checked
    };
    if (selectedService.priceType === "perSqft") {
      payload.areaSqFt = Number(areaInput.value);
    }

    const response = await createBooking(payload);
    const next = new URL("payment.html", window.location.href);
    next.searchParams.set("bookingId", response.data.bookingId);
    next.searchParams.set("accessToken", response.data.accessToken);
    window.location.assign(next);
  } catch (error) {
    console.error("Booking creation failed.", error);
    if (error.code === "functions/failed-precondition") {
      showError(error.message || "This service is unavailable. Please refresh and try again.");
    } else if (error.code === "functions/invalid-argument") {
      showError(error.message || "Check your details and try again.");
    } else {
      showError("We couldn't create your booking. Please check your connection and try again.");
    }
    submitButton.disabled = false;
  }
});

initializeBooking();
