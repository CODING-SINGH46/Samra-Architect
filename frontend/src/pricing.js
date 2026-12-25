import { formatServiceCategory } from "./service-category.js";

const catalog = document.getElementById("pricing-catalog");
const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2
});

function createCategorySection(category, services) {
  const section = document.createElement("section");
  section.className = "container";
  if (catalog.childElementCount > 0) section.style.marginTop = "80px";
  const normalizedCategory = category.toLowerCase();

  const header = document.createElement("div");
  header.className = "price-card";
  const title = document.createElement("h2");
  title.className = "section-title";
  title.textContent = formatServiceCategory(category);
  const description = document.createElement("p");
  description.className = "section-description";
  description.textContent = normalizedCategory === "blueprint"
    ? "Official documentation for plot registration, ownership, and construction approval"
    : normalizedCategory === "layout"
      ? "Detailed architectural designs for residential and commercial spaces"
      : "Available services and pricing";
  header.append(title, description);

  const cards = document.createElement("div");
  cards.className = "price-cards";
  for (const service of services) {
    const card = document.createElement("article");
    card.className = service.id === "registry" || service.id === "groundfirst"
      ? "price-card highlight"
      : "price-card";
    card.dataset.serviceId = service.id;

    const name = document.createElement("h3");
    name.textContent = service.name;
    const detail = document.createElement("p");
    detail.className = "duration";
    detail.textContent = service.description ||
      (service.priceType === "perSqft" ? "Per square foot" : "Fixed price");
    const price = document.createElement("h2");
    price.textContent = `${currency.format(service.price)}${service.priceType === "perSqft" ? "/sq.ft" : "/-"}`;
    const bookLink = document.createElement("a");
    bookLink.href = "book.html";
    bookLink.className = "btn";
    bookLink.textContent = "Book Now";

    card.append(name, detail, price, bookLink);
    cards.append(card);
  }

  section.append(header, cards);
  return section;
}

async function loadPrices() {
  try {
    const [{ functions }, { httpsCallable }] = await Promise.all([
      import("./firebase.js"),
      import("firebase/functions")
    ]);
    const getPublicSiteData = httpsCallable(functions, "getPublicSiteData");
    const response = await getPublicSiteData();
    const services = response.data.services;
    if (!Array.isArray(services)) throw new Error("The current service list is unavailable.");
    const servicesByCategory = new Map();
    for (const service of services) {
      const group = servicesByCategory.get(service.category) || [];
      group.push(service);
      servicesByCategory.set(service.category, group);
    }
    catalog.replaceChildren();
    if (servicesByCategory.size === 0) {
      const emptyMessage = document.createElement("p");
      emptyMessage.className = "section-description";
      emptyMessage.textContent = "Pricing is currently unavailable. Please contact us for details.";
      catalog.append(emptyMessage);
      return;
    }

    for (const [category, categoryServices] of servicesByCategory) {
      catalog.append(createCategorySection(category, categoryServices));
    }
  } catch (error) {
    console.error("Could not load current service pricing.", error);
    catalog.textContent = "Current pricing is unavailable. Please try again later.";
  }
}

loadPrices();
