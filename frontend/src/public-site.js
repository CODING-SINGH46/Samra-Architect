function setWebsiteSettings(settings) {
  for (const element of document.querySelectorAll("[data-site-name]")) {
    if (settings.siteName) element.textContent = settings.siteName;
  }
  for (const element of document.querySelectorAll("[data-site-setting]")) {
    const setting = element.dataset.siteSetting;
    const value = settings[setting];
    if (!value) continue;
    element.textContent = value;
    if (setting === "contactEmail") element.href = `mailto:${value}`;
    if (setting === "contactPhone") {
      const phone = value.replace(/[^\d+]/g, "");
      element.href = `tel:${phone}`;
    }
  }
}

function renderManagedContent(items) {
  const section = document.getElementById("managed-content");
  const container = document.getElementById("managed-content-items");
  if (!items.length) return;
  for (const item of items) {
    const article = document.createElement("article");
    article.className = "managed-content-item";
    article.append(document.createElement("h2"));
    article.lastElementChild.textContent = item.title;
    if (item.subtitle) {
      const subtitle = document.createElement("p");
      subtitle.className = "section-description";
      subtitle.textContent = item.subtitle;
      article.append(subtitle);
    }
    if (item.body) {
      const body = document.createElement("p");
      body.textContent = item.body;
      article.append(body);
    }
    if (item.imagePath) {
      const image = document.createElement("img");
      image.alt = item.title;
      image.loading = "lazy";
      image.src = item.imageUrl;
      article.append(image);
    }
    container.append(article);
  }
  section.hidden = false;
}

function renderPortfolio(items) {
  if (!items.length) return;
  const grid = document.querySelector(".portfolio-grid");
  if (!grid) return;
  grid.replaceChildren();
  for (const item of items) {
    const card = document.createElement("article");
    card.className = "portfolio-item";
    const image = document.createElement("img");
    image.src = item.imageUrl;
    image.alt = item.title;
    image.loading = "lazy";
    const overlay = document.createElement("div");
    overlay.className = "portfolio-overlay";
    const title = document.createElement("h3");
    title.textContent = item.title;
    const description = document.createElement("p");
    description.textContent = [item.category, item.year].filter(Boolean).join(" • ");
    overlay.append(title, description);
    card.append(image, overlay);
    grid.append(card);
  }
}

async function loadManagedPublicContent() {
  try {
    const [
      { functions, storage },
      { httpsCallable },
      { getDownloadURL, ref }
    ] = await Promise.all([
      import("./firebase.js"),
      import("firebase/functions"),
      import("firebase/storage")
    ]);
    const getPublicSiteData = httpsCallable(functions, "getPublicSiteData");
    const response = await getPublicSiteData();
    const data = response.data;
    setWebsiteSettings(data.siteSettings || {});
    const [portfolio, siteContent] = await Promise.all(
      [data.portfolio || [], data.siteContent || []].map((items) => Promise.all(
        items.map(async (item) => ({
          ...item,
          imageUrl: item.imagePath
            ? await getDownloadURL(ref(storage, item.imagePath))
            : ""
        }))
      ))
    );
    renderPortfolio(portfolio);
    renderManagedContent(siteContent);
  } catch (error) {
    console.error("Could not load managed website content; showing the published static content.", error);
  }
}

loadManagedPublicContent();
