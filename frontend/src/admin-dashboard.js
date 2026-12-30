const PAGE_SIZE = 50;
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const imageExtensions = new Map([
  ["image/avif", "avif"],
  ["image/gif", "gif"],
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"]
]);
const schemas = {
  services: [
    { name: "name", label: "Service name", required: true, maxLength: 120 },
    { name: "description", label: "Description", type: "textarea", maxLength: 2000 },
    { name: "category", label: "Category", type: "category", required: true, maxLength: 80 },
    { name: "price", label: "Price (INR)", type: "number", min: 0, max: 100000000, step: 0.01, required: true },
    { name: "priceType", label: "Price type", type: "select", options: [["fixed", "Fixed price"], ["perSqft", "Per square foot"]] },
    { name: "active", label: "Available to customers", type: "checkbox" },
    { name: "sortOrder", label: "Display order", type: "number", min: 0, max: 10000, step: 1, required: true }
  ],
  portfolio: [
    { name: "title", label: "Project title", required: true, maxLength: 160 },
    { name: "description", label: "Description", type: "textarea", maxLength: 3000 },
    { name: "category", label: "Category", required: true, maxLength: 80 },
    { name: "imagePath", label: "Project image", type: "image", required: true },
    { name: "year", label: "Year", type: "number", min: 1900, max: 2200, step: 1, required: true },
    { name: "published", label: "Visible on the website", type: "checkbox" },
    { name: "sortOrder", label: "Display order", type: "number", min: 0, max: 10000, step: 1, required: true }
  ],
  siteContent: [
    { name: "title", label: "Title", required: true, maxLength: 160 },
    { name: "subtitle", label: "Subtitle", maxLength: 300 },
    { name: "body", label: "Body", type: "textarea", maxLength: 5000 },
    { name: "imagePath", label: "Content image", type: "image" },
    { name: "published", label: "Visible on the website", type: "checkbox" }
  ]
};

const formatCurrency = (paise) => new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2
}).format((paise || 0) / 100);

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function getNestedValue(record, key) {
  return key.split(".").reduce((value, part) => value?.[part], record);
}

function createElement(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export function startAdminDashboard({ auth, user }) {
  const dashboard = document.getElementById("admin-dashboard");
  const message = document.getElementById("dashboard-message");
  const modulePromises = {
    client: import("./firebase.js"),
    functionsSdk: import("firebase/functions"),
    storage: import("firebase/storage"),
    auth: import("firebase/auth")
  };
  let functions;
  let httpsCallable;
  let storage;
  let uploadBytes;
  let storageRef;
  let sendPasswordResetEmail;
  let dashboardStats;
  let listDocuments;
  let listBillingRecords;
  let getPaymentScreenshot;
  let upsertDocument;
  let deleteDocument;
  let reviewPayment;
  let cancelBooking;
  let deleteBooking;
  let saveInvoiceSettings;
  let getDownloadURL;
  const pages = new Map();
  const loadedPanels = new Set();
  let currentSettings = {};
  let activeImagePreview;
  let serviceCategories;

  function showMessage(text, isError = false) {
    message.textContent = text;
    message.classList.toggle("error", isError);
    message.hidden = !text;
  }

  function callableError(error, fallback) {
    console.error(fallback, error);
    return error.message || fallback;
  }

  async function getCallablePage(collection, reset = false, pageCallable = listDocuments, queryCollection = collection) {
    const state = pages.get(collection) || { cursor: null, hasMore: true, items: [] };
    if (reset) {
      state.cursor = null;
      state.hasMore = true;
      state.items = [];
    }
    if (!state.hasMore) return state.items;
    const response = await pageCallable({
      ...(queryCollection ? { collection: queryCollection } : {}),
      limit: PAGE_SIZE,
      ...(state.cursor ? { cursor: state.cursor } : {})
    });
    state.items = state.items.concat(response.data.items);
    state.cursor = response.data.nextPageCursor;
    state.hasMore = Boolean(state.cursor);
    pages.set(collection, state);
    const loadMore = document.querySelector(`[data-load-more="${collection}"]`);
    if (loadMore) loadMore.hidden = !state.hasMore;
    return state.items;
  }

  function setEmptyState(container, text) {
    container.replaceChildren(createElement("p", text, "admin-empty"));
  }

  function makeTable(container, columns, records, rowActions) {
    if (!records.length) {
      setEmptyState(container, "No records to display.");
      return;
    }
    const table = document.createElement("table");
    table.className = "admin-table";
    const head = document.createElement("thead");
    const headerRow = document.createElement("tr");
    for (const column of columns) headerRow.append(createElement("th", column.label));
    if (rowActions) headerRow.append(createElement("th", "Actions"));
    head.append(headerRow);
    table.append(head);
    const body = document.createElement("tbody");
    for (const record of records) {
      const row = document.createElement("tr");
      for (const column of columns) {
        let value = getNestedValue(record, column.key);
        if (column.format) value = column.format(value, record);
        row.append(createElement("td", value === undefined || value === null || value === "" ? "—" : String(value)));
      }
      if (rowActions) {
        const actionsCell = document.createElement("td");
        actionsCell.className = "admin-row-actions";
        rowActions(record, actionsCell);
        row.append(actionsCell);
      }
      body.append(row);
    }
    table.append(body);
    container.replaceChildren(table);
  }

  function updateStats(stats) {
    const labels = [
      ["Bookings", stats.bookings],
      ["Payments awaiting review", stats.pendingPayments],
      ["Approved payments", stats.approvedPayments],
      ["Services", stats.services],
      ["Portfolio projects", stats.portfolio],
      ["Website content items", stats.siteContent],
      ["Invoices issued", stats.invoices]
    ];
    const grid = document.getElementById("dashboard-stats");
    grid.replaceChildren(...labels.map(([label, count]) => {
      const card = createElement("article", undefined, "admin-stat-card");
      card.append(createElement("span", label), createElement("strong", String(count)));
      return card;
    }));
  }

  async function loadStats() {
    showMessage("");
    try {
      const response = await dashboardStats();
      updateStats(response.data);
    } catch (error) {
      showMessage(callableError(error, "Could not load dashboard statistics."), true);
    }
  }

  async function loadBookings(reset = false) {
    const container = document.getElementById("bookings-table");
    try {
      const bookings = await getCallablePage("bookings", reset);
      makeTable(container, [
        { key: "bookingNumber", label: "Booking ID" },
        { key: "id", label: "Booking reference" },
        { key: "customer.name", label: "Customer" },
        { key: "customer.email", label: "Email" },
        { key: "customer.phone", label: "Phone" },
        { key: "customer.projectLocation", label: "Location" },
        { key: "quote.serviceName", label: "Service" },
        { key: "quote.totalPaise", label: "Quote", format: (value) => formatCurrency(value) },
        { key: "payment.status", label: "Payment status" },
        { key: "payment.utrNumber", label: "UTR/reference" },
        { key: "payment.paymentTime", label: "Payment time", format: formatDate },
        { key: "status", label: "Status" },
        { key: "createdAt", label: "Created", format: formatDate }
      ], bookings, (record, cell) => {
        if (record.status !== "cancelled" && record.status !== "payment_approved") {
          const cancel = createElement("button", "Cancel booking", "btn btn-secondary btn-small");
          cancel.type = "button";
          cancel.addEventListener("click", () => cancelBookingRecord(record));
          cell.append(cancel);
        }
        const remove = createElement("button", "Delete", "btn btn-danger btn-small");
        remove.type = "button";
        remove.addEventListener("click", () => deleteBookingRecord(record));
        cell.append(remove);
      });
    } catch (error) {
      showMessage(callableError(error, "Could not load bookings."), true);
    }
  }

  async function cancelBookingRecord(record) {
    if (!window.confirm(`Cancel booking ${record.id} for ${record.customer?.name || "this customer"}?`)) return;
    try {
      await cancelBooking({ bookingId: record.id });
      showMessage("Booking cancelled.");
      await Promise.all([loadBookings(true), loadInvoices(true), loadStats()]);
    } catch (error) {
      showMessage(callableError(error, "Could not cancel this booking."), true);
    }
  }

  async function deleteBookingRecord(record) {
    if (!window.confirm(
      `Permanently delete booking ${record.id}, its payment record, invoice, and payment screenshot if present? This cannot be undone.`
    )) return;
    try {
      const response = await deleteBooking({ bookingId: record.id });
      showMessage(response.data.warning || "Booking and related records deleted.");
      await Promise.all([loadBookings(true), loadInvoices(true), loadStats()]);
    } catch (error) {
      showMessage(callableError(error, "Could not delete this booking."), true);
    }
  }

  async function openScreenshot(record, button) {
    button.textContent = "Loading screenshot…";
    button.disabled = true;
    try {
      const { bytes, contentType } = record.screenshotPath
        ? await fetchScreenshot(record.bookingId)
        : { bytes: null, contentType: "" };
      if (!bytes) throw new Error("The screenshot path is missing.");
      const blob = new Blob([bytes], { type: contentType });
      if (activeImagePreview) URL.revokeObjectURL(activeImagePreview);
      activeImagePreview = URL.createObjectURL(blob);
      const link = createElement("a", "Open screenshot", "btn btn-secondary btn-small");
      link.href = activeImagePreview;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.download = `payment-${record.bookingId}`;
      button.after(link);
      button.textContent = "Screenshot ready";
    } catch (error) {
      button.textContent = "Screenshot unavailable";
      button.disabled = true;
      showMessage(callableError(error, "Could not retrieve the private payment screenshot."), true);
    }
  }

  async function fetchScreenshot(bookingId) {
    const response = await getPaymentScreenshot({ bookingId });
    const binary = atob(response.data.data);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return { bytes, contentType: response.data.contentType };
  }

  async function decidePayment(record, decision) {
    let reason = "";
    if (decision === "approve" && !window.confirm(
      `Mark payment as received and issue an invoice for booking ${record.bookingId}?`
    )) return;
    if (decision === "reject") {
      reason = window.prompt("Enter a reason for rejecting this payment:");
      if (reason === null) return;
      if (!reason.trim()) {
        showMessage("A rejection reason is required.", true);
        return;
      }
      if (!window.confirm(`Reject payment for booking ${record.bookingId}?`)) return;
    }

    try {
      await reviewPayment({ bookingId: record.bookingId, decision, ...(reason ? { reason } : {}) });
      showMessage(decision === "approve"
        ? "Payment approved and invoice issued."
        : "Payment rejected. The decision has been recorded.");
      await Promise.all([loadBookings(true), loadInvoices(true), loadStats()]);
    } catch (error) {
      showMessage(callableError(error, "Could not update payment status."), true);
    }
  }

  async function loadInvoices(reset = false) {
    const container = document.getElementById("invoices-table");
    try {
      const invoices = await getCallablePage("invoices", reset, listBillingRecords, null);
      makeTable(container, [
        { key: "invoiceNumber", label: "Invoice number" },
        { key: "bookingNumber", label: "Booking ID" },
        { key: "bookingId", label: "Booking reference" },
        { key: "customer.name", label: "Customer" },
        { key: "customer.email", label: "Email" },
        { key: "customer.phone", label: "Phone" },
        { key: "customer.projectLocation", label: "Location" },
        { key: "service", label: "Service" },
        { key: "utrNumber", label: "UTR" },
        { key: "paymentTime", label: "Payment time", format: formatDate },
        { key: "status", label: "Status" },
        { key: "amountPaise", label: "Amount", format: (value) => formatCurrency(value) },
        { key: "issuedAt", label: "Issued", format: formatDate }
      ], invoices, (record, cell) => {
        if (record.screenshotPath) {
          const screenshotButton = createElement("button", "View screenshot", "btn btn-secondary btn-small");
          screenshotButton.type = "button";
          screenshotButton.addEventListener("click", () => openScreenshot(record, screenshotButton));
          cell.append(screenshotButton);
        }
        if (record.status === "pending_review") {
          for (const [decision, label] of [["approve", "Approve"], ["reject", "Reject"]]) {
            const button = createElement("button", label, decision === "reject" ? "btn btn-danger btn-small" : "btn btn-primary btn-small");
            button.type = "button";
            button.addEventListener("click", () => decidePayment(record, decision));
            cell.append(button);
          }
        }
        if (record.invoiceNumber) {
          const download = createElement("button", "Download PDF", "btn btn-primary btn-small");
          download.type = "button";
          download.title = "Opens the invoice and downloads its PDF.";
          download.addEventListener("click", () => openInvoicePdf(record));
          cell.append(download);

          const message = buildInvoiceMessage(record);
          const phone = String(record.customer?.phone || "").replace(/\D/g, "");
          const whatsappPhone = phone.length === 10
            ? `91${phone}`
            : phone.length === 11 && phone.startsWith("0")
              ? `91${phone.slice(1)}`
              : phone;
          if (whatsappPhone) {
            const whatsapp = createElement("a", "WhatsApp", "btn btn-secondary btn-small");
            whatsapp.href = `https://wa.me/${whatsappPhone}?text=${encodeURIComponent(message)}`;
            whatsapp.target = "_blank";
            whatsapp.rel = "noopener noreferrer";
            whatsapp.title = "Opens a prefilled message; confirm sending in WhatsApp.";
            cell.append(whatsapp);
          }

          if (record.customer?.email) {
            const subject = `Invoice ${record.invoiceNumber} | Samra Architect`;
            const gmail = createElement("a", "Gmail", "btn btn-secondary btn-small");
            gmail.href = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(record.customer.email)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
            gmail.target = "_blank";
            gmail.rel = "noopener noreferrer";
            gmail.title = "Opens a prefilled message; confirm sending in Gmail.";
            cell.append(gmail);
          }
        }
      });
    } catch (error) {
      showMessage(callableError(error, "Could not load issued invoices."), true);
    }
  }

  function openInvoicePdf(record) {
    const url = new URL("invoice.html", window.location.href);
    url.searchParams.set("bookingId", record.bookingId);
    url.searchParams.set("admin", "true");
    url.searchParams.set("download", "true");
    const invoiceWindow = window.open(url.href, "_blank");
    if (!invoiceWindow) {
      showMessage("Allow pop-ups to download the invoice PDF.", true);
      return;
    }
    invoiceWindow.opener = null;
  }

  function buildInvoiceMessage(invoice) {
    return [
      `Hello ${invoice.customer?.name || "Customer"},`,
      "",
      `Your Samra Architect invoice ${invoice.invoiceNumber} has been issued.`,
      `Service: ${invoice.service}`,
      `Amount paid: ${formatCurrency(invoice.amountPaise)}`,
      `Booking ID: ${invoice.bookingNumber || invoice.bookingId}`,
      `Issued: ${formatDate(invoice.issuedAt)}`,
      "",
      "Thank you for choosing Samra Architect."
    ].join("\n");
  }

  function buildField(field, value = undefined, idPrefix = "record") {
    const group = createElement("div", undefined, "form-group");
    const id = `${idPrefix}-${field.name}`;
    const label = createElement("label", field.label);
    label.htmlFor = id;
    group.append(label);
    if (field.type === "image") {
      const input = document.createElement("input");
      input.id = id;
      input.name = field.name;
      input.type = "file";
      input.accept = [...imageExtensions.keys()].join(",");
      input.required = Boolean(field.required && !value);
      group.append(input);
      const currentPath = document.createElement("input");
      currentPath.type = "hidden";
      currentPath.name = `${field.name}Path`;
      currentPath.value = value || "";
      group.append(currentPath);
      const currentLabel = createElement("small", value ? `Current image: ${value}` : "No image selected");
      group.append(currentLabel);
      input.addEventListener("change", () => {
        currentLabel.textContent = input.files?.[0]?.name || (currentPath.value ? `Current image: ${currentPath.value}` : "No image selected");
        input.required = !currentPath.value && Boolean(field.required);
      });
      return group;
    }

    let input;
    if (field.type === "textarea") {
      input = document.createElement("textarea");
      input.rows = 4;
    } else if (field.type === "select") {
      input = document.createElement("select");
      for (const [optionValue, optionLabel] of field.options) {
        input.add(new Option(optionLabel, optionValue));
      }
    } else {
      input = document.createElement("input");
      input.type = field.type || "text";
    }
    input.id = id;
    input.name = field.name;
    input.required = Boolean(field.required);
    if (field.placeholder) input.placeholder = field.placeholder;
    if (field.maxLength) input.maxLength = field.maxLength;
    if (field.min !== undefined) input.min = String(field.min);
    if (field.max !== undefined) input.max = String(field.max);
    if (field.step) input.step = String(field.step);
    if (field.type === "checkbox") input.checked = value === undefined ? field.name === "active" || field.name === "published" : Boolean(value);
    else if (value !== undefined && value !== null) input.value = String(value);
    group.append(input);
    return group;
  }

  async function loadServiceCategories() {
    if (serviceCategories) return serviceCategories;
    const categories = new Set();
    let cursor;
    do {
      const response = await listDocuments({
        collection: "services",
        limit: PAGE_SIZE,
        ...(cursor ? { cursor } : {})
      });
      for (const record of response.data.items) {
        if (record.category) categories.add(record.category);
      }
      cursor = response.data.nextPageCursor;
    } while (cursor);
    serviceCategories = [...categories].sort((left, right) => left.localeCompare(right));
    return serviceCategories;
  }

  function buildCategoryField(field, value, categories) {
    const group = createElement("div", undefined, "form-group");
    const label = createElement("label", field.label);
    const select = document.createElement("select");
    select.id = `record-${field.name}`;
    select.name = field.name;
    select.required = true;
    select.add(new Option("Choose category...", ""));
    for (const category of categories) select.add(new Option(category, category));
    if (value && !categories.includes(value)) select.add(new Option(value, value));
    select.value = value || "";
    label.htmlFor = select.id;

    const addButton = createElement("button", "Add category", "btn btn-secondary btn-small");
    addButton.type = "button";
    const categoryInput = document.createElement("input");
    categoryInput.type = "text";
    categoryInput.maxLength = field.maxLength;
    categoryInput.placeholder = "New category name";
    categoryInput.setAttribute("aria-label", "New category name");
    categoryInput.hidden = true;
    const useButton = createElement("button", "Use category", "btn btn-primary btn-small");
    useButton.type = "button";
    useButton.hidden = true;
    const cancelButton = createElement("button", "Cancel", "btn btn-secondary btn-small");
    cancelButton.type = "button";
    cancelButton.hidden = true;
    const hint = createElement(
      "small",
      "New categories are saved with this service and appear in booking when an active service uses them."
    );
    hint.hidden = true;

    addButton.addEventListener("click", () => {
      addButton.hidden = true;
      categoryInput.hidden = false;
      categoryInput.required = true;
      useButton.hidden = false;
      cancelButton.hidden = false;
      hint.hidden = false;
      categoryInput.focus();
    });
    useButton.addEventListener("click", () => {
      const newCategory = categoryInput.value.trim();
      if (!newCategory) {
        categoryInput.reportValidity();
        return;
      }
      const existing = [...select.options].find(
        (option) => option.value.toLowerCase() === newCategory.toLowerCase()
      );
      if (existing) select.value = existing.value;
      else {
        select.add(new Option(newCategory, newCategory));
        select.value = newCategory;
      }
      categoryInput.value = "";
      categoryInput.required = false;
      categoryInput.hidden = true;
      useButton.hidden = true;
      cancelButton.hidden = true;
      hint.hidden = true;
      addButton.hidden = false;
    });
    cancelButton.addEventListener("click", () => {
      categoryInput.value = "";
      categoryInput.required = false;
      categoryInput.hidden = true;
      useButton.hidden = true;
      cancelButton.hidden = true;
      hint.hidden = true;
      addButton.hidden = false;
    });

    group.append(label, select, addButton, categoryInput, useButton, cancelButton, hint);
    return group;
  }

  async function uploadImage(collection, file) {
    const extension = imageExtensions.get(file.type);
    const maxSize = collection === "invoice" ? 2 * 1024 * 1024 : MAX_IMAGE_SIZE;
    const invoiceLogoType = collection !== "invoice" || ["image/jpeg", "image/png", "image/webp"].includes(file.type);
    if (!extension || !invoiceLogoType || file.size < 1 || (collection === "invoice" ? file.size > maxSize : file.size >= maxSize)) {
      throw new Error(collection === "invoice"
        ? "Choose a JPG, PNG, or WebP logo no larger than 2 MB."
        : "Choose an AVIF, GIF, JPG, PNG, or WebP image smaller than 10 MB.");
    }
    const folder = collection === "portfolio" ? "portfolio" : collection === "invoice" ? "invoice" : "content";
    const path = `public/${folder}/${crypto.randomUUID().replaceAll("-", "")}.${extension}`;
    await uploadBytes(storageRef(storage, path), file, { contentType: file.type });
    return path;
  }

  function readFormValue(form, field) {
    const input = form.elements.namedItem(field.name);
    if (field.type === "checkbox") return input.checked;
    if (field.type === "number") return Number(input.value);
    if (field.type === "image") return form.elements.namedItem(`${field.name}Path`).value;
    return input.value.trim();
  }

  async function editRecord(collection, record) {
    const form = document.getElementById(`${collection}-form`);
    form.replaceChildren();
    const idInput = document.createElement("input");
    idInput.type = "hidden";
    idInput.name = "documentId";
    idInput.value = record?.id || "";
    form.append(idInput);
    let categories;
    if (collection === "services") {
      try {
        categories = await loadServiceCategories();
      } catch (error) {
        showMessage(callableError(error, "Could not load service categories."), true);
        return;
      }
    }
    for (const field of schemas[collection]) {
      form.append(collection === "services" && field.name === "category"
        ? buildCategoryField(field, record?.[field.name], categories)
        : buildField(field, record?.[field.name]));
    }
    const formMessage = createElement("p", "", "admin-form-message");
    formMessage.setAttribute("role", "alert");
    form.append(formMessage);
    const submit = createElement("button", record ? "Save changes" : "Create", "btn btn-primary");
    submit.type = "submit";
    const cancel = createElement("button", "Cancel", "btn btn-secondary");
    cancel.type = "button";
    cancel.addEventListener("click", () => { form.hidden = true; });
    form.append(submit, cancel);
    form.hidden = false;
    form.onsubmit = async (event) => {
      event.preventDefault();
      submit.disabled = true;
      formMessage.textContent = "";
      try {
        const data = Object.fromEntries(schemas[collection].map((field) => [
          field.name,
          readFormValue(form, field)
        ]));
        for (const field of schemas[collection].filter((item) => item.type === "image")) {
          const file = form.elements.namedItem(field.name).files?.[0];
          if (file) data[field.name] = await uploadImage(collection, file);
          else if (!field.required && !data[field.name]) delete data[field.name];
        }
        const documentId = idInput.value || undefined;
        const response = await upsertDocument({ collection, ...(documentId ? { documentId } : {}), data });
        form.hidden = true;
        if (collection === "services") serviceCategories = null;
        showMessage(`${collection} record ${response.data.created ? "created" : "updated"}.`);
        await Promise.all([loadManagedCollection(collection, true), loadStats()]);
      } catch (error) {
        formMessage.textContent = callableError(error, "Could not save this record.");
      } finally {
        submit.disabled = false;
      }
    };
  }

  async function deleteRecord(collection, record) {
    if (!window.confirm(`Delete "${record.name || record.title || record.id}"? This cannot be undone.`)) return;
    try {
      await deleteDocument({ collection, documentId: record.id });
      if (collection === "services") serviceCategories = null;
      showMessage("Record deleted.");
      await Promise.all([loadManagedCollection(collection, true), loadStats()]);
    } catch (error) {
      showMessage(callableError(error, "Could not delete this record."), true);
    }
  }

  async function loadManagedCollection(collection, reset = false) {
    const container = document.getElementById(`${collection}-table`);
    try {
      const records = await getCallablePage(collection, reset);
      if (collection === "services") {
        makeTable(container, [
          { key: "name", label: "Service" },
          { key: "category", label: "Category" },
          { key: "price", label: "Price (INR)" },
          { key: "priceType", label: "Price type" },
          { key: "active", label: "Available" }
        ], records.map((record) => ({ ...record, active: record.active ? "Yes" : "No" })), (record, cell) => {
          const edit = createElement("button", "Edit", "btn btn-secondary btn-small");
          edit.type = "button";
          edit.addEventListener("click", () => editRecord(collection, record));
          cell.append(edit, createDeleteButton(collection, record));
        });
      } else {
        makeTable(container, collection === "portfolio" ? [
          { key: "title", label: "Project" },
          { key: "category", label: "Category" },
          { key: "year", label: "Year" },
          { key: "published", label: "Published", format: (value) => value ? "Yes" : "No" },
          { key: "imagePath", label: "Image" }
        ] : [
          { key: "title", label: "Title" },
          { key: "subtitle", label: "Subtitle" },
          { key: "published", label: "Published", format: (value) => value ? "Yes" : "No" },
          { key: "imagePath", label: "Image" }
        ], records, (record, cell) => {
          const edit = createElement("button", "Edit", "btn btn-secondary btn-small");
          edit.type = "button";
          edit.addEventListener("click", () => editRecord(collection, record));
          cell.append(edit, createDeleteButton(collection, record));
        });
      }
    } catch (error) {
      showMessage(callableError(error, `Could not load ${collection}.`), true);
    }
  }

  function createDeleteButton(collection, record) {
    const button = createElement("button", "Delete", "btn btn-danger btn-small");
    button.type = "button";
    button.addEventListener("click", () => deleteRecord(collection, record));
    return button;
  }

  function buildSettingsForm() {
    const form = document.getElementById("siteSettings-form");
    form.replaceChildren();
    const fields = [
      { name: "siteName", label: "Website name", required: true, maxLength: 120 },
      { name: "contactEmail", label: "Contact email", type: "email", maxLength: 254 },
      { name: "contactPhone", label: "Contact phone", maxLength: 40 },
      { name: "address", label: "Business address", type: "textarea", maxLength: 500 },
      { name: "upiId", label: "Public UPI ID (optional)", maxLength: 100 }
    ];
    for (const field of fields) form.append(buildField(field, currentSettings[field.name]));
    const formMessage = createElement("p", "", "admin-form-message");
    formMessage.setAttribute("role", "alert");
    form.append(formMessage);
    const save = createElement("button", "Save website settings", "btn btn-primary");
    save.type = "submit";
    form.append(save);
    form.onsubmit = async (event) => {
      event.preventDefault();
      save.disabled = true;
      formMessage.textContent = "";
      try {
        const data = Object.fromEntries(fields.map((field) => {
          const value = form.elements.namedItem(field.name).value.trim();
          return [field.name, value];
        }).filter(([name, value]) => value || name === "siteName"));
        await upsertDocument({ collection: "siteSettings", documentId: "public", data });
        currentSettings = data;
        showMessage("Website settings saved.");
      } catch (error) {
        formMessage.textContent = callableError(error, "Could not save website settings.");
      } finally {
        save.disabled = false;
      }
    };
  }

  async function loadSettings() {
    try {
      const records = await getCallablePage("siteSettings", true);
      currentSettings = records.find((item) => item.id === "public") || {};
      buildSettingsForm();
    } catch (error) {
      showMessage(callableError(error, "Could not load website settings."), true);
    }
  }

  function buildInvoiceSettingsForm(settings) {
    const form = document.getElementById("invoiceSettings-form");
    form.replaceChildren();
    const defaults = {
      gstEnabled: false,
      taxInclusive: true,
      gstRate: 18,
      currency: "INR",
      legalName: "Samra Architect",
      tradeName: "Samra Architect",
      sellerGstin: "",
      country: "India",
      address: "",
      city: "",
      state: "",
      postalCode: "",
      logoPath: "",
      bankName: "",
      accountNumber: "",
      ifscCode: "",
      branch: "",
      footerText: "Thank you for your business!",
      terms: "Payment received against this invoice. Digital service; access is non-transferable. Refunds subject to the applicable Refund Policy. This is an electronically generated invoice. For queries, quote the Invoice No. and Order ID.",
      signature: "",
      invoicePrefix: "INV",
      pdfDownloadsEnabled: true
    };
    const values = { ...defaults, ...settings };
    const sections = [
      ["Tax configuration", [
        { name: "gstEnabled", label: "Enable GST", type: "checkbox" },
        { name: "taxInclusive", label: "Tax inclusive price", type: "checkbox" },
        { name: "gstRate", label: "GST rate (%)", type: "number", min: 0, max: 100, step: 0.01, required: true },
        { name: "currency", label: "Currency", type: "select", options: [["INR", "INR (₹)"]] }
      ]],
      ["Seller information", [
        { name: "legalName", label: "Legal name *", required: true, maxLength: 160 },
        { name: "tradeName", label: "Trade name", maxLength: 160 },
        { name: "sellerGstin", label: `Seller GSTIN${values.gstEnabled ? " *" : ""}`, required: values.gstEnabled, maxLength: 15, placeholder: "15-character GSTIN" },
        { name: "country", label: "Country *", required: true, maxLength: 80 },
        { name: "address", label: "Address *", type: "textarea", required: true, maxLength: 500 },
        { name: "city", label: "City *", required: true, maxLength: 120 },
        { name: "state", label: "State *", required: true, maxLength: 120, placeholder: "e.g. Rajasthan (08)" },
        { name: "postalCode", label: "Postal code *", required: true, maxLength: 20 }
      ]],
      ["Invoice logo", [
        { name: "logoPath", label: "Upload new logo", type: "image" }
      ]],
      ["Bank details", [
        { name: "bankName", label: "Bank name", maxLength: 120 },
        { name: "accountNumber", label: "Account number", maxLength: 60 },
        { name: "ifscCode", label: "IFSC code", maxLength: 20 },
        { name: "branch", label: "Branch", maxLength: 120 }
      ]],
      ["Footer & terms", [
        { name: "footerText", label: "Footer text", type: "textarea", maxLength: 500 },
        { name: "terms", label: "Terms", type: "textarea", maxLength: 3000 },
        { name: "signature", label: "Signature", maxLength: 120 }
      ]],
      ["Invoice configuration", [
        { name: "invoicePrefix", label: "Invoice prefix *", required: true, maxLength: 20 },
        { name: "pdfDownloadsEnabled", label: "Enable invoice PDF downloads", type: "checkbox" }
      ]]
    ];

    for (const [title, fields] of sections) {
      form.append(createElement("h4", title, "invoice-settings-heading"));
      if (title === "Tax configuration") {
        form.append(createElement(
          "p",
          "These values control how the backend calculates tax for new purchases. Existing bookings and issued invoices are not changed.",
          "invoice-settings-help"
        ));
      }
      for (const field of fields) {
        const group = buildField(field, values[field.name], "invoice-setting");
        form.append(group);
        if (field.name === "gstEnabled") {
          form.append(createElement(
            "small",
            "When disabled, future invoices will not contain GST components.",
            "invoice-settings-help"
          ));
        }
        if (field.name === "taxInclusive") {
          form.append(createElement(
            "small",
            "Enable when the service price already includes GST.",
            "invoice-settings-help"
          ));
        }
        if (field.name === "sellerGstin") {
          form.append(createElement(
            "small",
            "Seller GSTIN is required only when GST is enabled.",
            "invoice-settings-help"
          ));
        }
        if (field.name === "logoPath") {
          const logoPathInput = form.elements.namedItem("logoPathPath");
          const logoStatus = group.querySelector("small");
          let preview;
          if (values.logoPath) {
            logoStatus.textContent = "Current logo is saved and will be preserved on previously issued invoices.";
            preview = document.createElement("img");
            preview.className = "invoice-logo-preview";
            preview.alt = "Current invoice logo";
            getDownloadURL(storageRef(storage, values.logoPath)).then((url) => {
              preview.src = url;
              group.append(preview);
            }).catch((error) => {
              console.error("Could not load the current invoice logo.", error);
              showMessage("The current invoice logo could not be loaded.", true);
            });
          }
          const removeLogo = createElement("button", "Remove Logo", "btn btn-secondary btn-small");
          removeLogo.type = "button";
          removeLogo.hidden = !values.logoPath;
          removeLogo.addEventListener("click", () => {
            logoPathInput.value = "";
            if (preview) preview.hidden = true;
            logoStatus.textContent = "Logo will be removed from future invoices.";
            removeLogo.hidden = true;
          });
          group.append(removeLogo);
        }
        if (field.name === "pdfDownloadsEnabled") {
          form.append(createElement(
            "small",
            "Disable to hide invoice PDF downloads on customer and admin invoice pages.",
            "invoice-settings-help"
          ));
        }
      }
    }

    const gstEnabledInput = form.elements.namedItem("gstEnabled");
    const sellerGstinInput = form.elements.namedItem("sellerGstin");
    const sellerGstinLabel = form.querySelector('label[for="invoice-setting-sellerGstin"]');
    gstEnabledInput.addEventListener("change", () => {
      sellerGstinInput.required = gstEnabledInput.checked;
      sellerGstinLabel.textContent = `Seller GSTIN${gstEnabledInput.checked ? " *" : ""}`;
    });

    const formMessage = createElement("p", "", "admin-form-message");
    formMessage.setAttribute("role", "alert");
    form.append(formMessage);
    const save = createElement("button", "Save invoice settings", "btn btn-primary");
    save.type = "submit";
    form.append(save);
    form.onsubmit = async (event) => {
      event.preventDefault();
      save.disabled = true;
      formMessage.textContent = "";
      try {
        const data = Object.fromEntries(sections.flatMap(([, fields]) => fields).map((field) => [
          field.name,
          readFormValue(form, field)
        ]));
        const logoFile = form.elements.namedItem("logoPath").files?.[0];
        data.logoPath = logoFile
          ? await uploadImage("invoice", logoFile)
          : form.elements.namedItem("logoPathPath").value.trim();
        await saveInvoiceSettings({ settings: data });
        showMessage("Invoice settings saved. GST applies to new bookings, invoice details are snapshotted on approval, and PDF availability updates immediately.");
        buildInvoiceSettingsForm(data);
      } catch (error) {
        formMessage.textContent = callableError(error, "Could not save invoice settings.");
      } finally {
        save.disabled = false;
      }
    };
  }

  async function loadInvoiceSettings() {
    try {
      const records = await getCallablePage("siteSettings", true);
      buildInvoiceSettingsForm(records.find((item) => item.id === "invoice") || {});
    } catch (error) {
      showMessage(callableError(error, "Could not load invoice settings."), true);
    }
  }

  async function activatePanel(name) {
    if (loadedPanels.has(name)) return;
    loadedPanels.add(name);
    switch (name) {
      case "overview": await loadStats(); break;
      case "bookings": await loadBookings(true); break;
      case "invoices": await loadInvoices(true); break;
      case "services": await loadManagedCollection("services", true); break;
      case "portfolio": await loadManagedCollection("portfolio", true); break;
      case "content": await loadManagedCollection("siteContent", true); break;
      case "settings": await loadSettings(); break;
      case "invoice-settings": await loadInvoiceSettings(); break;
      case "profile":
        document.getElementById("profile-email").textContent = auth.currentUser?.email || "No email address";
        document.getElementById("profile-uid").textContent = auth.currentUser?.uid || "—";
        break;
      default: break;
    }
  }

  dashboard.querySelectorAll("[data-tab]").forEach((button) => {
    button.addEventListener("click", async () => {
      dashboard.querySelectorAll("[data-tab]").forEach((tab) => tab.classList.toggle("active", tab === button));
      dashboard.querySelectorAll("[data-panel]").forEach((panel) => panel.classList.toggle("active", panel.dataset.panel === button.dataset.tab));
      await activatePanel(button.dataset.tab);
    });
  });
  dashboard.querySelector("[data-refresh-stats]").addEventListener("click", loadStats);
  dashboard.querySelectorAll("[data-load-more]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      const collection = button.dataset.loadMore;
      if (collection === "bookings") await loadBookings();
      else if (collection === "invoices") await loadInvoices();
      else await loadManagedCollection(collection);
      button.disabled = false;
    });
  });
  dashboard.querySelectorAll("[data-new-record]").forEach((button) => {
    button.addEventListener("click", () => editRecord(button.dataset.newRecord));
  });

  document.getElementById("password-reset-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector("button");
    button.disabled = true;
    try {
      const currentEmail = auth.currentUser?.email;
      if (!currentEmail) throw new Error("This administrator account does not have an email address.");
      await sendPasswordResetEmail(auth, currentEmail);
      showMessage("Password reset email sent to the administrator account.");
    } catch (error) {
      showMessage(callableError(error, "Could not send the password reset email."), true);
    } finally {
      button.disabled = false;
    }
  });

  return Promise.all(Object.values(modulePromises)).then(([clientModule, functionsModule, storageModule, authModule]) => {
    functions = clientModule.functions;
    httpsCallable = functionsModule.httpsCallable;
    storage = clientModule.storage;
    uploadBytes = storageModule.uploadBytes;
    storageRef = storageModule.ref;
    getDownloadURL = storageModule.getDownloadURL;
    sendPasswordResetEmail = authModule.sendPasswordResetEmail;
    dashboardStats = httpsCallable(functions, "getAdminDashboardStats");
    listDocuments = httpsCallable(functions, "adminListDocuments");
    listBillingRecords = httpsCallable(functions, "adminListBillingRecords");
    getPaymentScreenshot = httpsCallable(functions, "adminGetPaymentScreenshot");
    upsertDocument = httpsCallable(functions, "adminUpsertDocument");
    deleteDocument = httpsCallable(functions, "adminDeleteDocument");
    reviewPayment = httpsCallable(functions, "adminReviewPayment");
    cancelBooking = httpsCallable(functions, "adminCancelBooking");
    deleteBooking = httpsCallable(functions, "adminDeleteBooking");
    saveInvoiceSettings = httpsCallable(functions, "adminSaveInvoiceSettings");
    return activatePanel("overview");
  }).catch((error) => {
    showMessage(callableError(error, "Could not initialize admin management."), true);
  });
}
