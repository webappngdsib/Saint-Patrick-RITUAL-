(() => {
  "use strict";

  const VAULT_KEY = "saint-patrick-grand-secretary-v1";
  const KDF_ITERATIONS = 240000;
  const ASSETS = {
    leftEmblem: "./assets/certificate-cross.svg",
    rightEmblem: "./assets/certificate-emblem.svg",
    watermark: "./assets/certificate-watermark.svg",
    seal: "./assets/order-crest.svg",
    leftSignature: "./assets/grand-commander-signature.svg",
    rightSignature: "./assets/grand-recorder-signature.svg",
  };
  const defaults = {
    heading: "The Grand Lodge of the Masonic Order of Saint Patrick",
    salutation: "TO WHOM THESE PRESENTS SHALL COME",
    opening: "In the Name of the Great Apostle of Ireland and to the Memory of our Beloved Founders who laid the Foundations of this Commemorate Order.",
    admission: "Know ye, that our well beloved and duly qualified Companion has been received as a ‘Sir Knight’ in",
    closing: "He is recorded as No. {registry} in the Annal of the Order, and let all Sir Knights ever receive him as such.",
    accent: "#00823f",
    nameSize: 34,
    textScale: 100,
    leftEmblemScale: 100,
    rightEmblemScale: 100,
    watermarkScale: 100,
    sealScale: 100,
    leftSignatureScale: 100,
    rightSignatureScale: 100,
    leftName: "Sir Knight Paul Weldon Johnston, KGC",
    leftOffice: "GRAND COMMANDER",
    rightName: "Sir Knight Christian Amine, KGC",
    rightOffice: "GRAND RECORDER",
    images: {},
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  let vaultKey = null;
  let vaultRecord = null;
  let db = null;
  let selected = new Set();
  let toastTimer;

  const screen = $("#vault-screen");
  const appScreen = $("#app-screen");
  const vaultForm = $("#vault-form");
  const vaultPass = $("#vault-passphrase");
  const vaultConfirm = $("#vault-confirm");
  const vaultError = $("#vault-error");
  const memberDialog = $("#member-dialog");
  const memberForm = $("#member-form");
  const builderForm = $("#builder-form");

  const b64 = (bytes) => {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  };
  const fromB64 = (value) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const formatDate = (value) => {
    if (!value) return "—";
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(date);
  };
  const fullName = (member) => [member.firstName, member.lastName].filter(Boolean).join(" ");

  async function deriveKey(passphrase, salt) {
    const material = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: KDF_ITERATIONS, hash: "SHA-256" },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  }

  async function sealState(value, key = vaultKey, salt = vaultRecord?.salt) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(value)));
    const record = { format: "sp-grand-secretary-vault", version: 1, kdf: "PBKDF2-SHA-256", iterations: KDF_ITERATIONS, salt, iv: b64(iv), ciphertext: b64(new Uint8Array(cipher)) };
    localStorage.setItem(VAULT_KEY, JSON.stringify(record));
    vaultRecord = record;
  }

  async function openState(record, passphrase) {
    const key = await deriveKey(passphrase, fromB64(record.salt));
    const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(record.iv) }, key, fromB64(record.ciphertext));
    return { key, state: JSON.parse(dec.decode(clear)) };
  }

  const emptyState = () => ({ version: 1, members: [], settings: structuredClone(defaults) });

  async function saveState() {
    if (!db || !vaultKey) return;
    await sealState(db);
  }

  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
  }

  function refreshVaultScreen() {
    const existing = localStorage.getItem(VAULT_KEY);
    $("#vault-title").textContent = existing ? "Grand Secretary" : "Set up your register";
    $("#vault-copy").textContent = existing
      ? "Enter your passphrase to unlock the encrypted register."
      : "Create a passphrase to encrypt this register on this device.";
    $("#confirm-label").hidden = Boolean(existing);
    vaultConfirm.hidden = Boolean(existing);
    vaultConfirm.required = !existing;
    $("#vault-submit").textContent = existing ? "Open encrypted register" : "Create encrypted register";
    $("#restore-backup-button").hidden = false;
    $("#reset-register-button").hidden = !existing;
    $("#reset-panel").hidden = true;
    vaultForm.hidden = false;
    vaultPass.value = "";
    vaultConfirm.value = "";
    vaultError.hidden = true;
    screen.hidden = false;
    appScreen.hidden = true;
    $("#backup-button").hidden = true;
    $("#lock-button").hidden = true;
    $("#vault-state").textContent = existing ? "Encrypted register locked" : "New local register";
    vaultPass.focus();
  }

  // Greece in any spelling (Ελλάδα, Ελλάς, Hellas, greece...) is saved as GREECE.
  const GREECE_NAMES = new Set(["greece", "ελλαδα", "ελλας", "hellas", "hellenic republic", "ελληνικη δημοκρατια"]);
  const normaliseCountry = (value) => {
    const text = String(value || "").trim();
    const key = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ");
    return GREECE_NAMES.has(key) ? "GREECE" : text;
  };

  function enterApp(state, key, record) {
    db = { ...emptyState(), ...state, settings: { ...structuredClone(defaults), ...(state.settings || {}), images: { ...((state.settings || {}).images || {}) } } };
    // Designs saved with the earlier shared "emblems" and "signatures" sizes keep them.
    const savedSettings = state.settings || {};
    if (savedSettings.leftEmblemScale === undefined) {
      const emblems = Number(savedSettings.emblemScale) || 100;
      const signatures = Number(savedSettings.signatureScale) || 100;
      Object.assign(db.settings, { leftEmblemScale: emblems, rightEmblemScale: emblems, sealScale: emblems, leftSignatureScale: signatures, rightSignatureScale: signatures });
    }
    delete db.settings.emblemScale;
    delete db.settings.signatureScale;
    vaultKey = key;
    vaultRecord = record;
    // Members saved earlier with Ελλάδα or another spelling of Greece are corrected once.
    let corrected = false;
    for (const member of db.members || []) {
      const country = normaliseCountry(member.country);
      if (member.country && country !== member.country) { member.country = country; corrected = true; }
    }
    if (corrected) saveState();
    screen.hidden = true;
    appScreen.hidden = false;
    $("#backup-button").hidden = false;
    $("#lock-button").hidden = false;
    $("#vault-state").textContent = "Encrypted local register unlocked";
    hydrateBuilder();
    refreshMemberTable();
    refreshCertificatePreview();
  }

  vaultForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    vaultError.hidden = true;
    const passphrase = vaultPass.value;
    const saved = localStorage.getItem(VAULT_KEY);
    // DELETE typed in the passphrase box opens the red "start a new register" box.
    if (saved && passphrase.trim().toUpperCase() === "DELETE") {
      vaultPass.value = "";
      openResetPanel("DELETE");
      return;
    }
    try {
      if (saved) {
        const record = JSON.parse(saved);
        const opened = await openState(record, passphrase);
        enterApp(opened.state, opened.key, record);
        vaultPass.value = "";
      } else {
        if (passphrase.length < 7) throw new Error("Choose a passphrase with at least 7 characters.");
        if (passphrase !== vaultConfirm.value) throw new Error("The passphrases do not match.");
        const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
        const key = await deriveKey(passphrase, fromB64(salt));
        const state = emptyState();
        vaultKey = key;
        vaultRecord = { salt };
        await sealState(state, key, salt);
        enterApp(state, key, vaultRecord);
        vaultPass.value = "";
        vaultConfirm.value = "";
        showToast("Encrypted register created on this device.");
      }
    } catch (error) {
      vaultError.textContent = error.name === "OperationError" ? "That passphrase did not unlock this register." : error.message;
      vaultError.hidden = false;
      vaultPass.focus();
    }
  });

  $("#lock-button").addEventListener("click", () => {
    vaultKey = null;
    db = null;
    selected.clear();
    refreshVaultScreen();
  });

  $("#backup-button").addEventListener("click", () => {
    if (!vaultRecord) return;
    const blob = new Blob([JSON.stringify({ ...vaultRecord, exportedAt: new Date().toISOString() }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement("a"), { href: url, download: `saint-patrick-encrypted-register-${new Date().toISOString().slice(0, 10)}.json` });
    link.click();
    URL.revokeObjectURL(url);
    showToast("Encrypted backup downloaded.");
  });

  // A register locked with an unknown passphrase cannot be opened. This removes it from
  // this browser, after the Grand Secretary types DELETE, so a new register can be set up.
  // An on-page panel is used instead of browser pop-ups, which some browsers block.
  const resetPanel = $("#reset-panel");
  const resetInput = $("#reset-confirm-input");
  const resetError = $("#reset-error");
  const closeResetPanel = () => {
    resetPanel.hidden = true;
    vaultForm.hidden = false;
    resetInput.value = "";
    resetError.hidden = true;
    $("#reset-register-button").hidden = !localStorage.getItem(VAULT_KEY);
  };
  // While the red box is open, the passphrase box is hidden, so DELETE can only go in one place.
  function openResetPanel(prefill = "") {
    resetPanel.hidden = false;
    vaultForm.hidden = true;
    vaultError.hidden = true;
    $("#reset-register-button").hidden = true;
    resetError.hidden = true;
    resetInput.value = prefill;
    resetInput.focus();
  }
  $("#reset-register-button").addEventListener("click", () => openResetPanel());
  $("#reset-cancel").addEventListener("click", closeResetPanel);
  resetPanel.addEventListener("submit", (event) => {
    event.preventDefault();
    if (resetInput.value.trim().toUpperCase() !== "DELETE") {
      resetError.textContent = "Type DELETE in this box to confirm. Nothing was deleted.";
      resetError.hidden = false;
      resetInput.focus();
      return;
    }
    localStorage.removeItem(VAULT_KEY);
    vaultKey = null;
    vaultRecord = null;
    db = null;
    selected.clear();
    closeResetPanel();
    refreshVaultScreen();
    showToast("Register removed from this browser. Create a new passphrase.");
  });

  $("#restore-backup-button").addEventListener("click", () => $("#restore-file").click());
  $("#restore-file").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const record = JSON.parse(await file.text());
      if (record.format !== "sp-grand-secretary-vault" || !record.salt || !record.iv || !record.ciphertext) throw new Error("This is not a recognised encrypted register backup.");
      const passphrase = prompt("Enter the passphrase for this encrypted backup:");
      if (passphrase === null) return;
      const opened = await openState(record, passphrase);
      localStorage.setItem(VAULT_KEY, JSON.stringify(record));
      enterApp(opened.state, opened.key, record);
      showToast("Encrypted backup restored on this device.");
    } catch (error) {
      alert(error.name === "OperationError" ? "The passphrase is incorrect or the backup is damaged." : error.message);
    } finally {
      event.target.value = "";
    }
  });

  function nextRegistryNumber() {
    const max = db.members.reduce((value, member) => Math.max(value, Number.parseInt(member.registry, 10) || 12000), 12000);
    return String(max + 1).padStart(5, "0");
  }

  function clearMemberForm(member = null) {
    memberForm.reset();
    if (member) {
      for (const [key, value] of Object.entries(member)) {
        const input = memberForm.elements.namedItem(key);
        if (input) input.value = value || "";
      }
      fillLodgeSelect(member.lodge || "");
      $("#member-dialog-title").textContent = "Edit member";
    } else {
      memberForm.elements.registry.value = nextRegistryNumber();
      // Prefilled for new members; each value can still be changed before saving.
      memberForm.elements.grandLodge.value = "National Grand Lodge of Greece";
      memberForm.elements.country.value = "GREECE";
      fillLodgeSelect("ATHENIAN SHAMROCK LODGE");
      memberForm.elements.initiationDate.value = "2026-12-19";
      $("#member-dialog-title").textContent = "New member";
    }
  }

  // Saint Patrick Lodges offered in the member form: name, year, jurisdiction.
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
  const lodgeSelect = memberForm.elements.lodge;
  const lodgeOther = memberForm.elements.lodgeOther;

  function showOtherLodge() {
    const other = lodgeSelect.value === OTHER_LODGE;
    $("#lodge-other-label").hidden = !other;
    lodgeOther.required = other;
    if (!other) lodgeOther.value = "";
  }

  // Fills the list with the Lodges above, plus any other Lodge already used in the
  // register, and selects the given Lodge.
  function fillLodgeSelect(current) {
    const listed = new Set(SAINT_PATRICK_LODGES.map(([name]) => name));
    const extra = distinctValues("lodge").filter((name) => !listed.has(name));
    if (current && !listed.has(current) && !extra.includes(current)) extra.push(current);
    lodgeSelect.replaceChildren(
      new Option("Choose a Lodge", ""),
      ...SAINT_PATRICK_LODGES.map(([name, year, place]) => new Option(`${year} · ${name} · ${place}`, name)),
      ...extra.map((name) => new Option(name, name)),
      new Option("Other Lodge (type the name)", OTHER_LODGE)
    );
    lodgeSelect.value = current || "";
    showOtherLodge();
  }
  lodgeSelect.addEventListener("change", () => {
    showOtherLodge();
    if (lodgeSelect.value === OTHER_LODGE) lodgeOther.focus();
  });

  $("#new-member-button").addEventListener("click", () => {
    clearMemberForm();
    memberDialog.showModal();
    memberForm.elements.firstName.focus();
  });
  $$('[data-close-dialog]').forEach((button) => button.addEventListener("click", () => memberDialog.close()));

  memberForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = Object.fromEntries(new FormData(memberForm).entries());
    if (formData.lodge === OTHER_LODGE) formData.lodge = (formData.lodgeOther || "").trim();
    formData.country = normaliseCountry(formData.country);
    delete formData.lodgeOther;
    if (!formData.lodge) return;
    const existingIndex = db.members.findIndex((member) => member.id === formData.id);
    const record = { ...formData, id: formData.id || crypto.randomUUID(), registry: formData.registry || nextRegistryNumber() };
    const duplicate = db.members.find((member) => member.registry === record.registry && member.id !== record.id);
    if (duplicate) {
      alert(`Register number ${record.registry} is already in use.`);
      return;
    }
    if (existingIndex >= 0) db.members[existingIndex] = record;
    else db.members.push(record);
    await saveState();
    memberDialog.close();
    refreshMemberTable();
    refreshCertificatePreview();
    showToast(existingIndex >= 0 ? "Member record updated." : `Member ${record.registry} added.`);
  });

  // Import members from rows pasted from a spreadsheet or from a CSV/TXT file.
  // Columns are matched by their names; unknown columns are ignored. Members whose
  // first and last name are already in the register are skipped. Each new member
  // gets the next free register number.
  const importDialog = $("#import-dialog");
  const importText = $("#import-text");
  const importSummary = $("#import-summary");
  const importError = $("#import-error");
  const IMPORT_COLUMNS = {
    firstname: "firstName", lastname: "lastName", surname: "lastName",
    grandlodge: "grandLodge", email: "email", mobile: "phone", phone: "phone", city: "city",
    country: "country", countryofresidence: "country",
    saintpatricklodge: "lodge", lodge: "lodge",
    registernumber: "registry", registry: "registry",
    dateofinitiation: "initiationDate", initiationdate: "initiationDate",
    lodgeoffice: "lodgeOffice", dateappointedtolodgeoffice: "lodgeOfficeDate",
    grandlodgeoffice: "grandLodgeOffice", grandlodgeofficeofsaintpatrick: "grandLodgeOffice",
    dateappointedtograndlodgeoffice: "grandLodgeOfficeDate", dateappointedtograndlodgeofficeofsaintpatrick: "grandLodgeOfficeDate"
  };
  const GRAND_OFFICERS = [
    ["First name", "Last name", "Grand Lodge office of Saint Patrick"],
    ["Paul Weldon", "Johnston (KGC)", "Grand Commander"],
    ["Simon Edwin", "Polkinghorne (KGC)", "Grand Chancellor"],
    ["Russell Eugene", "Bridges", "Grand Prelate"],
    ["Christian", "Amine (KGC)", "Grand Registrar"],
    ["Christopher Francis", "Hatton", "Grand Senior Warden"],
    ["John David", "Cashion", "Grand Junior Warden"],
    ["Michael Scott", "Doxsee (KGC)", "Grand Master of Ceremonies"],
    ["Robert", "Dupel (KGC)", "Grand Senior Deacon"],
    ["Jean-Philippe", "Dakhil", "Grand Junior Deacon"],
    ["Joseph Walter", "McIntyre", "Grand Herald"],
    ["Jason Critchlow", "Varner (KGC)", "Grand Herald"],
    ["Graham John", "Hancock", "Grand Pursuivant"],
    ["Simon David", "Robinson", "Grand Pursuivant"]
  ].map((row) => row.join("\t")).join("\n");
  // Officers of Athenian Shamrock Lodge. Names already in the register are spelled the
  // same as in the Grand Officers list, so those members are updated, not added twice.
  const LODGE_OFFICERS = [
    ["First name", "Last name", "Lodge office", "Saint Patrick Lodge", "Grand Lodge", "Country of residence"],
    ["Paul Weldon", "Johnston (KGC)", "Knight Commander", "ATHENIAN SHAMROCK LODGE"],
    ["Paul Stephen", "Hollebone", "Priest", "ATHENIAN SHAMROCK LODGE"],
    ["Ioannis", "Benetatos", "Senior Warden", "ATHENIAN SHAMROCK LODGE", "National Grand Lodge of Greece", "GREECE"],
    ["Tony", "Lewis", "Junior Warden", "ATHENIAN SHAMROCK LODGE", "National Grand Lodge of Greece", "GREECE"],
    ["Simon Edwin", "Polkinghorne (KGC)", "Master of Ceremonies", "ATHENIAN SHAMROCK LODGE"],
    ["Dimitrios", "Skiadopoulos", "Deacon and Sentinel", "ATHENIAN SHAMROCK LODGE", "National Grand Lodge of Greece", "GREECE"]
  ].map((row) => row.join("\t")).join("\n");

  function parseRows(text) {
    const firstLine = text.split(/\r?\n/, 1)[0] || "";
    const delimiter = firstLine.includes("\t") ? "\t" : (firstLine.split(";").length > firstLine.split(",").length ? ";" : ",");
    const rows = [];
    let row = [], cell = "", quoted = false;
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      if (quoted) {
        if (char === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
        else if (char === '"') quoted = false;
        else cell += char;
      } else if (char === '"' && cell === "") quoted = true;
      else if (char === delimiter) { row.push(cell); cell = ""; }
      else if (char === "\n" || char === "\r") {
        if (char === "\r" && text[i + 1] === "\n") i += 1;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += char;
    }
    row.push(cell); rows.push(row);
    return rows.map((cells) => cells.map((value) => value.trim())).filter((cells) => cells.some(Boolean));
  }

  function importDate(value) {
    if (!value) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const match = value.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
    return match ? `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}` : "";
  }

  function readImport() {
    // A message from the member form has some lines of text before the column names.
    let text = importText.value.replace(/^\uFEFF/, "");
    const header = text.search(/^"?first\s*name"?[\t,;]/im);
    if (header > 0) text = text.slice(header);
    const rows = parseRows(text);
    if (rows.length < 2) return { error: "Add a row of column names and at least one member." };
    const fields = rows[0].map((name) => IMPORT_COLUMNS[name.toLowerCase().replace(/[^a-z]/g, "")] || null);
    if (!fields.includes("firstName") || !fields.includes("lastName")) return { error: "The first row must include the columns First name and Last name." };
    const existing = new Map(db.members.map((member) => [fullName(member).toLocaleLowerCase(), member]));
    const known = new Set();
    const members = [], updates = [], skipped = [];
    for (const cells of rows.slice(1)) {
      const record = {};
      fields.forEach((field, index) => { if (field && cells[index]) record[field] = cells[index]; });
      if (record.country) record.country = normaliseCountry(record.country);
      if (!record.firstName || !record.lastName) { skipped.push(cells.join(" ")); continue; }
      ["initiationDate", "lodgeOfficeDate", "grandLodgeOfficeDate"].forEach((key) => { if (record[key]) record[key] = importDate(record[key]); });
      const name = fullName(record).toLocaleLowerCase();
      if (known.has(name)) { skipped.push(fullName(record)); continue; }
      known.add(name);
      const member = existing.get(name);
      if (member) {
        // Already in the register: only fill in details that are still empty.
        const changes = Object.fromEntries(Object.entries(record).filter(([key, value]) => key !== "registry" && value && !member[key]));
        if (Object.keys(changes).length) updates.push({ member, changes });
        else skipped.push(fullName(record));
        continue;
      }
      members.push(record);
    }
    return { members, updates, skipped };
  }

  function updateImportSummary() {
    importError.hidden = true;
    if (!importText.value.trim()) { importSummary.textContent = ""; return; }
    const result = readImport();
    importSummary.textContent = result.error
      ? result.error
      : [
        `${result.members.length} new member${result.members.length === 1 ? "" : "s"} ready to import`,
        result.updates.length ? `${result.updates.length} already in the register will get the new details (${result.updates.map(({ member }) => fullName(member)).join(", ")})` : "",
        result.skipped.length ? `${result.skipped.length} skipped (nothing new or without a name)` : ""
      ].filter(Boolean).join("; ") + ".";
  }

  $("#qr-button").addEventListener("click", () => $("#qr-dialog").showModal());
  const FORM_URL = "https://webappngdsib.github.io/Saint-Patrick-RITUAL-/member-form.html";
  async function copyText(text, statusElement, done) {
    try {
      await navigator.clipboard.writeText(text);
      statusElement.textContent = done;
    } catch {
      statusElement.textContent = "Copying is not available here. Select the text and copy it.";
    }
  }
  $("#copy-form-link").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(FORM_URL);
      showToast("Link copied. Paste it into an email or message.");
    } catch {
      showToast(FORM_URL);
    }
  });

  // A personal link to the member form, carrying the details already in the register.
  const LINK_FIELDS = ["firstName", "lastName", "grandLodge", "email", "phone", "city", "country", "lodge", "initiationDate", "lodgeOffice", "lodgeOfficeDate", "grandLodgeOffice", "grandLodgeOfficeDate"];
  function memberFormLink(member) {
    const params = new URLSearchParams();
    for (const key of LINK_FIELDS) if (member[key]) params.set(key, member[key]);
    return `${FORM_URL}?${params}`;
  }
  // WhatsApp needs the number with country code and digits only; Greek mobiles get 30.
  function whatsappNumber(phone) {
    let digits = String(phone || "").replace(/\D/g, "").replace(/^00/, "");
    if (/^69\d{8}$/.test(digits)) digits = `30${digits}`;
    return digits;
  }
  let sendMessage = "";
  function openSendDialog(member) {
    if (!member) return;
    const link = memberFormLink(member);
    sendMessage = `Dear ${member.firstName},\n\nPlease check and complete your membership details for the Grand Secretary of the Order of Saint Patrick, then press Send at the end of the form:\n\n${link}`;
    $("#send-title").textContent = `Send the member form to ${fullName(member)}`;
    $("#send-link").value = link;
    $("#send-link-email").href = `mailto:${encodeURIComponent(member.email || "")}?subject=${encodeURIComponent("Your membership details - Order of Saint Patrick")}&body=${encodeURIComponent(sendMessage)}`;
    $("#send-link-whatsapp").href = `https://wa.me/${whatsappNumber(member.phone)}?text=${encodeURIComponent(sendMessage)}`;
    $("#send-link-status").textContent = member.email || member.phone ? "" : "No email or mobile is saved for this member, so choose the recipient when the email or WhatsApp opens.";
    $("#send-dialog").showModal();
  }
  $("#send-link-copy").addEventListener("click", () => copyText(sendMessage, $("#send-link-status"), "Message with the link copied."));
  $("#send-link").addEventListener("focus", (event) => event.target.select());
  $$("[data-close-send]").forEach((button) => button.addEventListener("click", () => $("#send-dialog").close()));
  $$("[data-close-qr]").forEach((button) => button.addEventListener("click", () => $("#qr-dialog").close()));

  $("#import-members-button").addEventListener("click", () => {
    $("#import-form").reset();
    importSummary.textContent = "";
    importError.hidden = true;
    importDialog.showModal();
    importText.focus();
  });
  $$("[data-close-import]").forEach((button) => button.addEventListener("click", () => importDialog.close()));
  $("#import-officers").addEventListener("click", () => { importText.value = GRAND_OFFICERS; updateImportSummary(); });
  $("#import-lodge-officers").addEventListener("click", () => { importText.value = LODGE_OFFICERS; updateImportSummary(); });
  importText.addEventListener("input", updateImportSummary);
  $("#import-file").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    importText.value = await file.text();
    updateImportSummary();
  });
  $("#import-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const result = readImport();
    if (result.error || (!result.members.length && !result.updates.length)) {
      importError.textContent = result.error || "There are no new members or new details to import.";
      importError.hidden = false;
      return;
    }
    const used = new Set(db.members.map((member) => member.registry));
    for (const record of result.members) {
      if (!record.registry || used.has(record.registry)) record.registry = nextRegistryNumber();
      used.add(record.registry);
      db.members.push({ id: crypto.randomUUID(), ...record });
    }
    for (const { member, changes } of result.updates) Object.assign(member, changes);
    await saveState();
    importDialog.close();
    refreshMemberTable();
    refreshCertificatePreview();
    showToast(`${result.members.length} member${result.members.length === 1 ? "" : "s"} imported${result.updates.length ? `, ${result.updates.length} updated` : ""}.`);
  });

  function distinctValues(key) {
    return [...new Set(db.members.map((member) => member[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  }

  function setFilterOptions(id, values, label) {
    const select = $(id);
    const current = select.value;
    select.replaceChildren(new Option(label, ""), ...values.map((value) => new Option(value, value)));
    if (values.includes(current)) select.value = current;
  }

  function passesFilters(member) {
    const query = $("#member-search").value.trim().toLocaleLowerCase();
    const haystack = [fullName(member), member.registry, member.email, member.phone, member.lodge, member.grandLodge, member.city, member.country].join(" ").toLocaleLowerCase();
    const year = member.initiationDate?.slice(0, 4) || "";
    return (!query || haystack.includes(query))
      && (!$("#filter-lodge").value || member.lodge === $("#filter-lodge").value)
      && (!$("#filter-grand-lodge").value || member.grandLodge === $("#filter-grand-lodge").value)
      && (!$("#filter-country").value || member.country === $("#filter-country").value)
      && (!$("#filter-year").value || year === $("#filter-year").value);
  }

  function visibleMembers() {
    return [...db.members].sort((a, b) => (Number(a.registry) || 0) - (Number(b.registry) || 0)).filter(passesFilters);
  }

  function refreshMemberTable() {
    if (!db) return;
    setFilterOptions("#filter-lodge", distinctValues("lodge"), "All Lodges");
    setFilterOptions("#filter-grand-lodge", distinctValues("grandLodge"), "All Grand Lodges");
    setFilterOptions("#filter-country", distinctValues("country"), "All Countries");
    setFilterOptions("#filter-year", [...new Set(db.members.map((member) => member.initiationDate?.slice(0, 4)).filter(Boolean))].sort().reverse(), "All years");
    const list = visibleMembers();
    const body = $("#members-body");
    body.replaceChildren();
    for (const member of list) {
      const row = document.createElement("tr");
      row.innerHTML = `<td><input type="checkbox" aria-label="Select ${escapeHtml(fullName(member))}" data-select-member="${escapeHtml(member.id)}" ${selected.has(member.id) ? "checked" : ""}></td>
        <td><span class="registry-chip">${escapeHtml(member.registry)}</span></td>
        <td class="member-cell"><strong>${escapeHtml(fullName(member))}</strong><small>${escapeHtml(member.email || "")}</small></td>
        <td>${escapeHtml(member.lodge)}</td><td>${escapeHtml(member.grandLodge)}</td><td>${escapeHtml([member.city, member.country].filter(Boolean).join(", "))}</td>
        <td>${escapeHtml(formatDate(member.initiationDate))}</td><td class="office-lines">${member.lodgeOffice ? `${escapeHtml(member.lodgeOffice)}${member.lodgeOfficeDate ? ` · ${escapeHtml(member.lodgeOfficeDate.slice(0, 4))}` : ""}` : "—"}<br>${member.grandLodgeOffice ? `${escapeHtml(member.grandLodgeOffice)}${member.grandLodgeOfficeDate ? ` · ${escapeHtml(member.grandLodgeOfficeDate.slice(0, 4))}` : ""}` : ""}</td>
        <td><div class="row-actions"><button class="icon-button" type="button" title="Edit member" aria-label="Edit ${escapeHtml(fullName(member))}" data-edit="${escapeHtml(member.id)}">✎</button><button class="icon-button" type="button" title="Send the member form" aria-label="Send the member form to ${escapeHtml(fullName(member))}" data-send="${escapeHtml(member.id)}">✉</button><button class="icon-button danger" type="button" title="Delete member" aria-label="Delete ${escapeHtml(fullName(member))}" data-delete="${escapeHtml(member.id)}">×</button></div></td>`;
      body.append(row);
    }
    $("#empty-state").hidden = list.length > 0;
    $("#table-summary").textContent = `Showing ${list.length} of ${db.members.length} members`;
    $("#member-count").textContent = String(db.members.length);
    const allVisibleSelected = list.length > 0 && list.every((member) => selected.has(member.id));
    $("#select-visible").checked = allVisibleSelected;
    updateSelectionControls();
    refreshDatalists();
  }

  function refreshDatalists() {
    const mapping = [["#grand-lodge-options", "grandLodge"], ["#country-options", "country"]];
    for (const [selector, key] of mapping) {
      const list = $(selector);
      // Albania is no longer offered as a suggestion.
      list.replaceChildren(...distinctValues(key).filter((value) => !/albania/i.test(value)).map((value) => new Option(value, value)));
    }
  }

  function updateSelectionControls() {
    selected = new Set([...selected].filter((id) => db.members.some((member) => member.id === id)));
    $("#selected-count").textContent = String(selected.size);
    $("#open-selected-certificates").disabled = selected.size === 0;
    $("#print-certificates").disabled = selected.size === 0;
  }

  $("#members-body").addEventListener("change", (event) => {
    const checkbox = event.target.closest("[data-select-member]");
    if (!checkbox) return;
    checkbox.checked ? selected.add(checkbox.dataset.selectMember) : selected.delete(checkbox.dataset.selectMember);
    updateSelectionControls();
    refreshCertificatePreview();
  });

  $("#members-body").addEventListener("click", async (event) => {
    const edit = event.target.closest("[data-edit]");
    const remove = event.target.closest("[data-delete]");
    const send = event.target.closest("[data-send]");
    if (send) openSendDialog(db.members.find((entry) => entry.id === send.dataset.send));
    if (edit) {
      const member = db.members.find((entry) => entry.id === edit.dataset.edit);
      clearMemberForm(member);
      memberDialog.showModal();
    }
    if (remove) {
      const member = db.members.find((entry) => entry.id === remove.dataset.delete);
      if (!member || !confirm(`Delete member ${fullName(member)} (${member.registry}) from this local register?`)) return;
      db.members = db.members.filter((entry) => entry.id !== member.id);
      selected.delete(member.id);
      await saveState();
      refreshMemberTable();
      refreshCertificatePreview();
      showToast("Member record deleted.");
    }
  });

  ["#member-search", "#filter-lodge", "#filter-grand-lodge", "#filter-country", "#filter-year"].forEach((selector) => {
    $(selector).addEventListener("input", refreshMemberTable);
    $(selector).addEventListener("change", refreshMemberTable);
  });
  $("#clear-filters").addEventListener("click", () => {
    $("#member-search").value = "";
    ["#filter-lodge", "#filter-grand-lodge", "#filter-country", "#filter-year"].forEach((selector) => { $(selector).value = ""; });
    refreshMemberTable();
  });
  $("#select-visible").addEventListener("change", (event) => {
    for (const member of visibleMembers()) event.target.checked ? selected.add(member.id) : selected.delete(member.id);
    refreshMemberTable();
    refreshCertificatePreview();
  });
  $("#open-selected-certificates").addEventListener("click", () => openView("certificates"));

  function openView(name) {
    $$(".tab").forEach((tab) => {
      const active = tab.dataset.view === name;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    $$(".view").forEach((view) => {
      const active = view.id === `view-${name}`;
      view.hidden = !active;
      view.classList.toggle("active", active);
    });
    fitPaperPreviews();
    if (name === "certificates") refreshCertificatePreview();
    if (name === "builder") renderBuilderPreview();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  $$(".tab").forEach((tab) => tab.addEventListener("click", () => openView(tab.dataset.view)));

  const SCALE_KEYS = ["textScale", "leftEmblemScale", "rightEmblemScale", "watermarkScale", "sealScale", "leftSignatureScale", "rightSignatureScale"];
  const scaleOf = (settings, key) => (Number(settings[key]) || 100) / 100;

  function showScaleOutputs(settings) {
    for (const key of SCALE_KEYS) {
      const output = $(`[data-scale-output="${key}"]`);
      if (output) output.value = `${Number(settings[key]) || 100}%`;
    }
  }

  function currentSettingsFromForm() {
    const values = Object.fromEntries(new FormData(builderForm).entries());
    return {
      ...db.settings, ...values,
      nameSize: Number(values.nameSize || defaults.nameSize),
      ...Object.fromEntries(SCALE_KEYS.map((key) => [key, Number(values[key] || defaults[key])])),
      images: { ...db.settings.images }
    };
  }

  function imageFor(key, settings = db.settings) {
    return settings.images?.[key] || ASSETS[key];
  }

  function certificateMarkup(member, settings = db.settings, sample = false) {
    const memberName = member ? fullName(member) : "Member Name";
    const registry = member?.registry || "12001";
    const lodge = member?.lodge || "LODGE NAME";
    const date = member?.initiationDate ? formatDate(member.initiationDate) : "Date of initiation";
    const opening = escapeHtml(settings.opening).replace(/\n/g, "<br>");
    const admission = escapeHtml(settings.admission);
    const closing = escapeHtml(settings.closing).replace(/\{registry\}/g, escapeHtml(registry));
    return `<article class="certificate-sheet" style="--cert-accent:${escapeHtml(settings.accent)};--member-name-size:${Number(settings.nameSize) || 34}pt;--text-scale:${scaleOf(settings, "textScale")};--head-scale:${Math.max(scaleOf(settings, "leftEmblemScale"), scaleOf(settings, "rightEmblemScale"))};--seal-scale:${scaleOf(settings, "sealScale")};--wm-scale:${scaleOf(settings, "watermarkScale")}">
      <img class="cert-watermark" src="${escapeHtml(imageFor("watermark", settings))}" alt="">
      <header class="cert-head"><img src="${escapeHtml(imageFor("leftEmblem", settings))}" style="--img-scale:${scaleOf(settings, "leftEmblemScale")}" alt=""><h2>${escapeHtml(settings.heading)}</h2><img src="${escapeHtml(imageFor("rightEmblem", settings))}" style="--img-scale:${scaleOf(settings, "rightEmblemScale")}" alt=""></header>
      <div><p class="cert-address">${escapeHtml(settings.salutation)}</p><p class="cert-opening">${opening}</p></div>
      <div class="cert-body"><p>${admission}</p><p class="cert-member-name">${escapeHtml(memberName)}</p><p>of <strong class="cert-lodge">${escapeHtml(lodge)}</strong></p><p>Given on ${escapeHtml(date)}, Anno Domini.</p><p>${closing.replace(/\{registry\}/g, escapeHtml(registry))}</p></div>
      <footer class="cert-footer"><div class="cert-signatory"><img src="${escapeHtml(imageFor("leftSignature", settings))}" style="--img-scale:${scaleOf(settings, "leftSignatureScale")}" alt=""><strong>${escapeHtml(settings.leftName)}</strong><span>${escapeHtml(settings.leftOffice)}</span></div><img class="cert-seal" src="${escapeHtml(imageFor("seal", settings))}" alt="Order seal"><div class="cert-signatory"><img src="${escapeHtml(imageFor("rightSignature", settings))}" style="--img-scale:${scaleOf(settings, "rightSignatureScale")}" alt=""><strong>${escapeHtml(settings.rightName)}</strong><span>${escapeHtml(settings.rightOffice)}</span></div></footer>
      ${sample ? '<span class="sample-tag">PREVIEW</span>' : ""}
    </article>`;
  }

  // Previews use the printed A4 layout, scaled down to the width available.
  const paperPreview = (markup) => `<div class="paper-preview"><div class="paper-scale">${markup}</div></div>`;
  // If a diploma is too tall for one A4 page (long name, large images), its letters are
  // made smaller, 5% at a time, until it fits. Returns the letter scale that was used.
  function sheetOverflows(sheet) {
    const footer = $(".cert-footer", sheet);
    const bottomPadding = parseFloat(getComputedStyle(sheet).paddingBottom) || 0;
    return footer.offsetTop + footer.offsetHeight > sheet.clientHeight - bottomPadding + 1;
  }
  function autoFitSheet(sheet) {
    let scale = parseFloat(sheet.style.getPropertyValue("--text-scale")) || 1;
    for (let step = 0; step < 20 && scale > 0.5 && sheetOverflows(sheet); step += 1) {
      scale = Math.round((scale - 0.05) * 100) / 100;
      sheet.style.setProperty("--text-scale", String(scale));
    }
    return scale;
  }

  function fitPaperPreviews() {
    $$(".paper-preview").forEach((box) => {
      const page = box.firstElementChild;
      if (!page || !box.clientWidth) return;
      const sheet = $(".certificate-sheet", page);
      if (sheet) {
        const wanted = parseFloat(sheet.style.getPropertyValue("--text-scale")) || 1;
        const used = autoFitSheet(sheet);
        const note = box.closest(".preview-panel")?.querySelector(".fit-note");
        if (note) {
          note.hidden = used >= wanted;
          note.textContent = `Too big for one A4 page, so the letters are shown at ${Math.round(used * 100)}% instead of ${Math.round(wanted * 100)}%. Make an image or the letters smaller to avoid this.`;
        }
      }
      const scale = box.clientWidth / page.offsetWidth;
      page.style.transform = `scale(${scale})`;
      box.style.height = `${page.offsetHeight * scale}px`;
    });
  }
  window.addEventListener("resize", fitPaperPreviews);

  function refreshCertificatePreview() {
    if (!db) return;
    const members = db.members.filter((member) => selected.has(member.id));
    $("#certificate-selection-label").textContent = members.length ? members.map((member) => `${fullName(member)} · ${member.registry}`).join("; ") : "No members selected";
    const preview = $("#certificate-preview");
    preview.innerHTML = members.length
      ? paperPreview(certificateMarkup(members[0]))
      : '<div class="panel empty-state"><span class="empty-icon">☘</span><h3>Select members from the members list</h3><p class="muted">The selected certificate will be previewed here.</p><button id="back-to-members" class="button secondary" type="button">Choose members</button></div>';
    $("#back-to-members")?.addEventListener("click", () => openView("members"));
    fitPaperPreviews();
  }

  $("#print-certificates").addEventListener("click", () => {
    const members = db.members.filter((member) => selected.has(member.id));
    if (!members.length) return;
    const root = $("#print-root");
    // Each diploma is measured in a hidden A4 preview first, so it can be fitted to the page.
    const measure = document.createElement("div");
    measure.style.cssText = "position:absolute;left:-10000px;top:0;width:1200px;visibility:hidden";
    document.body.append(measure);
    root.replaceChildren(...members.map((member) => {
      const markup = certificateMarkup(member);
      measure.innerHTML = paperPreview(markup);
      const textScale = autoFitSheet($(".certificate-sheet", measure));
      const page = document.createElement("section");
      page.className = "print-page";
      page.innerHTML = markup;
      $(".certificate-sheet", page).style.setProperty("--text-scale", String(textScale));
      return page;
    }));
    measure.remove();
    window.print();
  });

  function hydrateBuilder() {
    for (const [key, value] of Object.entries(db.settings)) {
      const input = builderForm.elements.namedItem(key);
      if (input && typeof value !== "object") input.value = value;
    }
    $("#name-size-output").value = `${db.settings.nameSize} pt`;
    showScaleOutputs(db.settings);
    $$(".clear-image", builderForm).forEach((button) => button.remove());
    $$("[data-image]", builderForm).forEach((input) => {
      const key = input.dataset.image;
      const clearButton = document.createElement("button");
      clearButton.type = "button";
      clearButton.className = "button ghost clear-image";
      clearButton.textContent = "Use original image";
      clearButton.addEventListener("click", async () => {
        delete db.settings.images[key];
        await saveState();
        renderBuilderPreview();
        showToast("Original certificate image restored.");
      });
      input.insertAdjacentElement("afterend", clearButton);
    });
    renderBuilderPreview();
  }

  function renderBuilderPreview() {
    if (!db || !builderForm) return;
    const settings = currentSettingsFromForm();
    $("#builder-preview").innerHTML = paperPreview(certificateMarkup({ firstName: "Sample", lastName: "Sir Knight", registry: "12001", lodge: "Athenian Shamrock Lodge", initiationDate: "2026-12-19" }, settings, true));
    fitPaperPreviews();
    $("#name-size-output").value = `${settings.nameSize} pt`;
    showScaleOutputs(settings);
  }

  builderForm.addEventListener("input", renderBuilderPreview);
  builderForm.addEventListener("change", async (event) => {
    const input = event.target.closest("[data-image]");
    if (!input || !input.files?.[0]) return;
    const file = input.files[0];
    if (!file.type.startsWith("image/")) return showToast("Choose an image file.");
    if (file.size > 8 * 1024 * 1024) return showToast("Choose an image smaller than 8 MB.");
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1500 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", .88));
      if (!blob) throw new Error("The image could not be processed.");
      const reader = new FileReader();
      reader.onload = async () => {
        db.settings.images[input.dataset.image] = reader.result;
        try {
          await saveState();
          renderBuilderPreview();
          showToast("Image added to the encrypted certificate design.");
        } catch {
          delete db.settings.images[input.dataset.image];
          showToast("The image is too large for this browser's local storage.");
        }
      };
      reader.readAsDataURL(blob);
      bitmap.close();
    } catch (error) {
      showToast(error.message || "Image could not be loaded.");
    }
  });

  builderForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    db.settings = currentSettingsFromForm();
    try {
      await saveState();
      renderBuilderPreview();
      $("#builder-status").hidden = false;
      setTimeout(() => { $("#builder-status").hidden = true; }, 2500);
      refreshCertificatePreview();
    } catch {
      showToast("The design could not be saved. Remove a large custom image and try again.");
    }
  });

  $("#reset-template").addEventListener("click", async () => {
    if (!confirm("Restore the original certificate wording, images and signatories? Member records will not be changed.")) return;
    db.settings = structuredClone(defaults);
    await saveState();
    hydrateBuilder();
    refreshCertificatePreview();
    showToast("Original certificate template restored.");
  });

  refreshVaultScreen();
})();
