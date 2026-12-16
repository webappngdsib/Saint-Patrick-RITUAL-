(() => {
  "use strict";

  // Address the "Send by email" button writes to. Leave empty to let the member choose.
  const GRAND_SECRETARY_EMAIL = "";
  // The Grand Secretary Google Sheet. Details are encrypted in this browser with the
  // register's form key before they are sent, so only the Grand Secretary can read them.
  const SHEET_URL = "https://script.google.com/macros/s/AKfycbw1an7u2EJZgloCydz27-MBJqdmsr1b_CUa_5mVWp76dGXDurkMQUjI6hDY6xSWf7UR/exec";

  // Same Lodges as the Grand Secretary register: name, year, jurisdiction.
  const SAINT_PATRICK_LODGES = [
    ["ATHENIAN SHAMROCK LODGE", "2027", "Greece"],
    ["Limerick Lodge", "2026", "Kentucky"],
    ["Downpatrick Lodge", "2025", "Kansas"],
    ["Buru Lodge", "2024", "Pacific North-West"],
    ["Florida Lodge T.I.", "2024", "Florida"],
    ["Lorica Lodge T.I.", "2024", "Indiana"],
    ["Eri Lodge T.I.", "2024", "England"],
    ["Eolas Lodge T.I.", "2024", "Scotland"]
  ];
  const OTHER_LODGE = "__other__";

  // Column names match the Grand Secretary's "Import members" box.
  const COLUMNS = [
    ["firstName", "First name"],
    ["lastName", "Last name"],
    ["grandLodge", "Grand Lodge"],
    ["email", "Email"],
    ["phone", "Mobile"],
    ["city", "City"],
    ["country", "Country of residence"],
    ["lodge", "Saint Patrick Lodge"],
    ["initiationDate", "Date of initiation"],
    ["lodgeOffice", "Lodge office"],
    ["lodgeOfficeDate", "Date appointed to Lodge office"],
    ["grandLodgeOffice", "Grand Lodge office of Saint Patrick"],
    ["grandLodgeOfficeDate", "Date appointed to Grand Lodge office of Saint Patrick"]
  ];
  const DATE_FIELDS = new Set(["initiationDate", "lodgeOfficeDate", "grandLodgeOfficeDate"]);

  // Greece in any spelling (Ελλάδα, Ελλάς, Hellas, greece...) is saved as GREECE.
  const GREECE_NAMES = new Set(["greece", "ελλαδα", "ελλας", "hellas", "hellenic republic", "ελληνικη δημοκρατια"]);
  const normaliseCountry = (value) => {
    const text = String(value || "").trim();
    const key = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ");
    return GREECE_NAMES.has(key) ? "GREECE" : text;
  };

  const $ = (selector) => document.querySelector(selector);
  const form = $("#self-form");
  const lodgeSelect = form.elements.lodge;
  const lodgeOther = form.elements.lodgeOther;
  let message = "";
  let formKey = null;
  let onlineValues = null;
  let sent = false;

  fetch(`${SHEET_URL}?action=formkey&t=${Date.now()}`)
    .then((response) => response.json())
    .then((data) => { if (data && data.formKey && data.formKey.jwk) formKey = data.formKey; })
    .catch(() => {});

  const b64 = (bytes) => {
    let binary = "";
    for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
    return btoa(binary);
  };
  async function encryptForGrandSecretary(values) {
    const publicKey = await crypto.subtle.importKey("jwk", formKey.jwk, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
    const aesKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, new TextEncoder().encode(JSON.stringify(values)));
    const wrapped = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, publicKey, await crypto.subtle.exportKey("raw", aesKey));
    return JSON.stringify({ v: 1, kid: formKey.kid, key: b64(wrapped), iv: b64(iv), data: b64(data) });
  }

  lodgeSelect.replaceChildren(
    new Option("Choose a Lodge", ""),
    ...SAINT_PATRICK_LODGES.map(([name, year, place]) => new Option(`${year} · ${name} · ${place}`, name)),
    new Option("Other Lodge (type the name)", OTHER_LODGE)
  );
  lodgeSelect.value = "ATHENIAN SHAMROCK LODGE";
  lodgeSelect.addEventListener("change", () => {
    const other = lodgeSelect.value === OTHER_LODGE;
    $("#lodge-other-label").hidden = !other;
    lodgeOther.required = other;
    if (other) lodgeOther.focus();
  });

  // A personal link from the Grand Secretary carries the member's saved details, so he
  // only checks and completes them (e.g. member-form.html?firstName=Ioannis&lastName=...).
  const params = new URLSearchParams(location.search);
  for (const [key] of COLUMNS) {
    const value = (params.get(key) || "").trim().slice(0, 160);
    if (!value) continue;
    if (key === "lodge") {
      if (SAINT_PATRICK_LODGES.some(([name]) => name === value)) lodgeSelect.value = value;
      else {
        lodgeSelect.value = OTHER_LODGE;
        lodgeSelect.dispatchEvent(new Event("change"));
        lodgeOther.value = value;
      }
    } else if (!DATE_FIELDS.has(key) || /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      form.elements[key].value = value;
    }
  }
  if (params.get("firstName")) $("#form-title").textContent = `Your details, ${params.get("firstName").trim().slice(0, 80)}`;

  // 2026-12-19 -> 19/12/2026, the form the import box also reads.
  const showDate = (value) => (value ? value.split("-").reverse().join("/") : "");
  const csvCell = (value) => `"${String(value).replace(/"/g, '""')}"`;

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const error = $("#form-error");
    const missing = [...form.querySelectorAll("[required]")].filter((input) => !input.closest("[hidden]") && !input.value.trim());
    const badEmail = form.elements.email.value && !form.elements.email.checkValidity();
    if (missing.length || badEmail) {
      error.textContent = missing.length ? "Please fill in all the fields marked *." : "Please check your email address.";
      error.hidden = false;
      (missing[0] || form.elements.email).focus();
      return;
    }
    error.hidden = true;

    const values = Object.fromEntries(COLUMNS.map(([key]) => [key, (form.elements[key].value || "").trim()]));
    if (values.lodge === OTHER_LODGE) values.lodge = lodgeOther.value.trim();
    values.country = normaliseCountry(values.country);
    onlineValues = { ...values };
    for (const key of DATE_FIELDS) values[key] = showDate(values[key]);

    const filled = COLUMNS.filter(([key]) => values[key]);
    $("#review").replaceChildren(...filled.flatMap(([key, label]) => {
      const term = document.createElement("dt");
      term.textContent = label;
      const detail = document.createElement("dd");
      detail.textContent = values[key];
      return [term, detail];
    }));

    const name = `${values.firstName} ${values.lastName}`;
    message = [
      `Member details for the Grand Secretary register: ${name}`,
      "",
      ...filled.map(([key, label]) => `${label}: ${values[key]}`),
      "",
      "For Import members (copy the two lines below):",
      COLUMNS.map(([, label]) => csvCell(label)).join(","),
      COLUMNS.map(([key]) => csvCell(values[key])).join(",")
    ].join("\n");

    const subject = `Member details: ${name}`;
    $("#send-email").href = `mailto:${GRAND_SECRETARY_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
    $("#send-whatsapp").href = `https://wa.me/?text=${encodeURIComponent(message)}`;
    $("#copy-status").textContent = "";
    const online = Boolean(formKey) && !sent;
    $("#send-online-box").hidden = !online;
    $("#send-other").hidden = !online;
    $("#send-online").disabled = false;
    $("#send-online-status").textContent = "";
    $("#send-intro").textContent = online
      ? "Check your details, then press Send to the Grand Secretary. They go straight into the membership register."
      : "Check your details, then send them to the Grand Secretary by email or WhatsApp.";
    $("#details-step").hidden = true;
    $("#send-step").hidden = false;
    window.scrollTo(0, 0);
  });

  $("#send-online").addEventListener("click", async () => {
    const button = $("#send-online");
    const status = $("#send-online-status");
    button.disabled = true;
    status.className = "muted small";
    status.textContent = "Sending…";
    try {
      const payload = await encryptForGrandSecretary({ ...onlineValues, sentAt: new Date().toISOString() });
      const response = await fetch(SHEET_URL, { method: "POST", body: JSON.stringify({ action: "submit", payload }) });
      const result = await response.json();
      if (!result.ok) throw new Error(result.error || "The details could not be sent.");
      sent = true;
      status.className = "success";
      status.textContent = "Thank you. Your details were sent to the Grand Secretary and will be added to the membership register.";
      $("#send-other").hidden = true;
      $("#send-manual").hidden = true;
      $("#edit-details").hidden = true;
    } catch (error) {
      button.disabled = false;
      status.className = "error";
      status.textContent = `${error.message && error.message !== "Failed to fetch" ? error.message : "The details could not be sent."} Please send them by email or WhatsApp below.`;
    }
  });

  $("#copy-details").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(message);
      $("#copy-status").textContent = "Copied. Paste it into a message to the Grand Secretary.";
    } catch {
      $("#copy-status").textContent = "Copying is not available here. Please use email or WhatsApp.";
    }
  });

  $("#edit-details").addEventListener("click", () => {
    $("#send-step").hidden = true;
    $("#details-step").hidden = false;
  });
})();
