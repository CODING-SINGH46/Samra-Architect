const cards = [...document.querySelectorAll(".price-card[data-service-id]")];
const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2
});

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
    const servicesById = new Map(services.map((service) => [service.id, service]));

    for (const card of cards) {
      const service = servicesById.get(card.dataset.serviceId);
      if (!service) {
        card.remove();
        continue;
      }

      const price = currency.format(service.price);
      card.querySelector("[data-price]").textContent = service.priceType === "perSqft"
        ? `${price}/sq.ft`
        : `${price}/-`;
      const priceNote = card.querySelector("[data-price-note]");
      if (priceNote) priceNote.textContent = `${price} per sq.ft`;
    }
  } catch (error) {
    console.error("Could not load current service pricing.", error);
    for (const card of cards) {
      card.querySelector("[data-price]").textContent = "Current price unavailable";
    }
  }
}

loadPrices();
