(() => {
  "use strict";

  const API_BASE = (window.SP_MEMBER_API_URL || "https://saint-patrick-grand-secretary-api.onrender.com").replace(/\/$/, "");
  const TOKEN_KEY = "sp-grand-secretary-session";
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
    leftName: "Sir Knight Paul Weldon Johnston, KGC",
    leftOffice: "GRAND COMMANDER",
    rightName: "Sir Knight Christian Amine, KGC",
    rightOffice: "GRAND RECORDER",
    images: {},
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  let token = sessionStorage.getItem(TOKEN_KEY) || "";
  let db = null;
  let selected = new Set();
  let toastTimer;

  const screen = $("#vault-screen");
  const appScreen = $("#app-screen");
  const vaultForm = $("#vault-form");
  const accessCode = $("#access-code");
  const vaultError = $("#vault-error");
  const memberDialog = $("#member-dialog");
  const memberForm = $("#member-form");
  const builderForm = $("#builder-form");

  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const formatDate = (value) => {
    if (!value) return "—";
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" }).format(date);
  };
  const fullName = (member) => [member.firstName, member.lastName].filter(Boolean).join(" ");

  async function api(path, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    let response;
    try {
      response = await fetch(`${API_BASE}${path}`, { ...options, headers, cache: "no-store" });
    } catch {
      throw new Error("The shared database cannot be reached. It may still be starting; wait a moment and try again.");
    }
    const payload = response.status === 204 ? null : await response.json().catch(() => ({}));
    if (response.status === 401 && token) {
      logOut(false);
      throw new Error("Your sign-in expired. Enter the shared access code again.");
    }
    if (!response.ok) throw new Error(payload?.error || `Request failed (${response.status}).`);
    return payload;
  }

  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
  }

  function showLogin(message = "") {
    screen.hidden = false;
    appScreen.hidden = true;
    $("#backup-button").hidden = true;
    $("#lock-button").hidden = true;
    $("#vault-state").textContent = "Shared member database";
    accessCode.value = "";
    vaultError.textContent = message;
    vaultError.hidden = !message;
    accessCode.focus();
  }

  function cleanSettings(settings) {
    return { ...structuredClone(defaults), ...(settings || {}), images: { ...((settings || {}).images || {}) } };
  }

  async function loadRegister() {
    const [membersResult, settingsResult] = await Promise.all([api("/api/members"), api("/api/settings")]);
    db = { members: membersResult.members || [], settings: cleanSettings(settingsResult.settings) };
    screen.hidden = true;
    appScreen.hidden = false;
    $("#backup-button").hidden = false;
    $("#lock-button").hidden = false;
    $("#vault-state").textContent = "Connected to shared database";
    hydrateBuilder();
    refreshMemberTable();
    refreshCertificatePreview();
  }

  vaultForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    vaultError.hidden = true;
    const button = $("#vault-submit");
    button.disabled = true;
    button.textContent = "Connecting…";
    try {
      const result = await api("/api/login", { method: "POST", body: JSON.stringify({ accessCode: accessCode.value }) });
      token = result.token;
      sessionStorage.setItem(TOKEN_KEY, token);
      accessCode.value = "";
      await loadRegister();
    } catch (error) {
      showLogin(error.message);
    } finally {
      button.disabled = false;
      button.textContent = "Open shared register";
    }
  });

  function logOut(show = true) {
    token = "";
    db = null;
    selected.clear();
    sessionStorage.removeItem(TOKEN_KEY);
    if (show) showLogin();
  }
  $("#lock-button").addEventListener("click", () => logOut());

  $("#backup-button").addEventListener("click", async () => {
    if (!confirm("This export contains members’ personal information. Save it only to a secure location. Continue?")) return;
    try {
      const backup = await api("/api/backup");
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = Object.assign(document.createElement("a"), { href: url, download: `saint-patrick-member-register-${new Date().toISOString().slice(0, 10)}.json` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("Register export downloaded. Keep it secure.");
    } catch (error) { showToast(error.message); }
  });

  async function refreshFromServer() {
    const result = await api("/api/members");
    db.members = result.members || [];
    refreshMemberTable();
    refreshCertificatePreview();
  }

  async function nextRegistryNumber() {
    try { return (await api("/api/next-registry")).registry; }
    catch { return "Assigned on save"; }
  }

  function clearMemberForm(member = null) {
    memberForm.reset();
    if (member) {
      for (const [key, value] of Object.entries(member)) {
        const input = memberForm.elements.namedItem(key);
        if (input) input.value = value || "";
      }
      $("#member-dialog-title").textContent = "Edit member";
    } else {
      memberForm.elements.id.value = "";
      memberForm.elements.registry.value = "Assigned on save";
      memberForm.elements.initiationDate.value = new Date().toLocaleDateString("en-CA");
      $("#member-dialog-title").textContent = "New member";
    }
  }

  $("#new-member-button").addEventListener("click", async () => {
    clearMemberForm();
    memberDialog.showModal();
    memberForm.elements.firstName.focus();
    memberForm.elements.registry.value = await nextRegistryNumber();
  });
  $$('[data-close-dialog]').forEach((button) => button.addEventListener("click", () => memberDialog.close()));

  memberForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(memberForm).entries());
    const existingId = values.id;
    delete values.id;
    delete values.registry;
    const saveButton = $("button[type=submit]", memberForm);
    saveButton.disabled = true;
    try {
      const result = await api(existingId ? `/api/members/${encodeURIComponent(existingId)}` : "/api/members", {
        method: existingId ? "PUT" : "POST", body: JSON.stringify(values),
      });
      memberDialog.close();
      await refreshFromServer();
      showToast(existingId ? "Member record updated." : `Member ${result.member.registry} added to the shared register.`);
    } catch (error) { alert(error.message); }
    finally { saveButton.disabled = false; }
  });

  function distinctValues(key) {
    return [...new Set(db.members.map((member) => member[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  }
  function setFilterOptions(id, values, label) {
    const select = $(id), current = select.value;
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
  function refreshDatalists() {
    for (const [selector, key] of [["#grand-lodge-options", "grandLodge"], ["#country-options", "country"], ["#lodge-options", "lodge"]]) {
      $(selector).replaceChildren(...distinctValues(key).map((value) => new Option(value, value)));
    }
  }
  function updateSelectionControls() {
    selected = new Set([...selected].filter((id) => db.members.some((member) => member.id === id)));
    $("#selected-count").textContent = String(selected.size);
    $("#open-selected-certificates").disabled = selected.size === 0;
    $("#print-certificates").disabled = selected.size === 0;
  }
  function refreshMemberTable() {
    if (!db) return;
    setFilterOptions("#filter-lodge", distinctValues("lodge"), "All Lodges");
    setFilterOptions("#filter-grand-lodge", distinctValues("grandLodge"), "All Grand Lodges");
    setFilterOptions("#filter-country", distinctValues("country"), "All Countries");
    setFilterOptions("#filter-year", [...new Set(db.members.map((member) => member.initiationDate?.slice(0, 4)).filter(Boolean))].sort().reverse(), "All years");
    const list = visibleMembers(), body = $("#members-body");
    body.replaceChildren();
    for (const member of list) {
      const row = document.createElement("tr");
      row.innerHTML = `<td><input type="checkbox" aria-label="Select ${escapeHtml(fullName(member))}" data-select-member="${escapeHtml(member.id)}" ${selected.has(member.id) ? "checked" : ""}></td>
        <td><span class="registry-chip">${escapeHtml(member.registry)}</span></td>
        <td class="member-cell"><strong>${escapeHtml(fullName(member))}</strong><small>${escapeHtml(member.email || "")}</small></td>
        <td>${escapeHtml(member.lodge)}</td><td>${escapeHtml(member.grandLodge)}</td><td>${escapeHtml([member.city, member.country].filter(Boolean).join(", "))}</td>
        <td>${escapeHtml(formatDate(member.initiationDate))}</td><td class="office-lines">${member.lodgeOffice ? `${escapeHtml(member.lodgeOffice)}${member.lodgeOfficeDate ? ` · ${escapeHtml(member.lodgeOfficeDate.slice(0, 4))}` : ""}` : "—"}<br>${member.grandLodgeOffice ? `${escapeHtml(member.grandLodgeOffice)}${member.grandLodgeOfficeDate ? ` · ${escapeHtml(member.grandLodgeOfficeDate.slice(0, 4))}` : ""}` : ""}</td>
        <td><div class="row-actions"><button class="icon-button" type="button" title="Edit member" aria-label="Edit ${escapeHtml(fullName(member))}" data-edit="${escapeHtml(member.id)}">✎</button><button class="icon-button danger" type="button" title="Delete member" aria-label="Delete ${escapeHtml(fullName(member))}" data-delete="${escapeHtml(member.id)}">×</button></div></td>`;
      body.append(row);
    }
    $("#empty-state").hidden = list.length > 0;
    $("#table-summary").textContent = `Showing ${list.length} of ${db.members.length} members`;
    $("#member-count").textContent = String(db.members.length);
    $("#select-visible").checked = list.length > 0 && list.every((member) => selected.has(member.id));
    updateSelectionControls();
    refreshDatalists();
  }
  $("#members-body").addEventListener("change", (event) => {
    const box = event.target.closest("[data-select-member]");
    if (!box) return;
    box.checked ? selected.add(box.dataset.selectMember) : selected.delete(box.dataset.selectMember);
    updateSelectionControls();
    refreshCertificatePreview();
  });
  $("#members-body").addEventListener("click", async (event) => {
    const edit = event.target.closest("[data-edit]"), remove = event.target.closest("[data-delete]");
    if (edit) {
      const member = db.members.find((entry) => entry.id === edit.dataset.edit);
      clearMemberForm(member);
      memberDialog.showModal();
    }
    if (remove) {
      const member = db.members.find((entry) => entry.id === remove.dataset.delete);
      if (!member || !confirm(`Delete ${fullName(member)} (${member.registry}) from the shared register?`)) return;
      try {
        await api(`/api/members/${encodeURIComponent(member.id)}`, { method: "DELETE" });
        selected.delete(member.id);
        await refreshFromServer();
        showToast("Member record deleted from the shared register.");
      } catch (error) { showToast(error.message); }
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
    if (name === "certificates") refreshCertificatePreview();
    if (name === "builder") renderBuilderPreview();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  $$(".tab").forEach((tab) => tab.addEventListener("click", () => openView(tab.dataset.view)));

  function imageFor(key, settings = db.settings) { return settings.images?.[key] || ASSETS[key]; }
  function certificateMarkup(member, settings = db.settings, sample = false) {
    const registry = member?.registry || "12001";
    const opening = escapeHtml(settings.opening).replace(/\n/g, "<br>");
    const closing = escapeHtml(settings.closing).replace(/\{registry\}/g, escapeHtml(registry));
    return `<article class="certificate-sheet" style="--cert-accent:${escapeHtml(settings.accent)};--member-name-size:${Number(settings.nameSize) || 34}pt">
      <img class="cert-watermark" src="${escapeHtml(imageFor("watermark", settings))}" alt="">
      <header class="cert-head"><img src="${escapeHtml(imageFor("leftEmblem", settings))}" alt=""><h2>${escapeHtml(settings.heading)}</h2><img src="${escapeHtml(imageFor("rightEmblem", settings))}" alt=""></header>
      <div><p class="cert-address">${escapeHtml(settings.salutation)}</p><p class="cert-opening">${opening}</p></div>
      <div class="cert-body"><p>${escapeHtml(settings.admission)}</p><p class="cert-member-name">${escapeHtml(member ? fullName(member) : "Member Name")}</p><p>of <strong class="cert-lodge">${escapeHtml(member?.lodge || "LODGE NAME")}</strong></p><p>Given on ${escapeHtml(member?.initiationDate ? formatDate(member.initiationDate) : "Date of initiation")}, Anno Domini.</p><p>${closing}</p></div>
      <footer class="cert-footer"><div class="cert-signatory"><img src="${escapeHtml(imageFor("leftSignature", settings))}" alt=""><strong>${escapeHtml(settings.leftName)}</strong><span>${escapeHtml(settings.leftOffice)}</span></div><img class="cert-seal" src="${escapeHtml(imageFor("seal", settings))}" alt="Order seal"><div class="cert-signatory"><img src="${escapeHtml(imageFor("rightSignature", settings))}" alt=""><strong>${escapeHtml(settings.rightName)}</strong><span>${escapeHtml(settings.rightOffice)}</span></div></footer>
      ${sample ? '<span class="sample-tag">PREVIEW</span>' : ""}
    </article>`;
  }
  function refreshCertificatePreview() {
    if (!db) return;
    const members = db.members.filter((member) => selected.has(member.id));
    $("#certificate-selection-label").textContent = members.length ? members.map((member) => `${fullName(member)} · ${member.registry}`).join("; ") : "No members selected";
    const preview = $("#certificate-preview");
    preview.innerHTML = members.length
      ? certificateMarkup(members[0])
      : '<div class="panel empty-state"><span class="empty-icon">☘</span><h3>Select members from the members list</h3><p class="muted">The selected certificate will be previewed here.</p><button id="back-to-members" class="button secondary" type="button">Choose members</button></div>';
    $("#back-to-members")?.addEventListener("click", () => openView("members"));
  }
  $("#print-certificates").addEventListener("click", () => {
    const members = db.members.filter((member) => selected.has(member.id));
    if (!members.length) return;
    $("#print-root").replaceChildren(...members.map((member) => {
      const page = document.createElement("section");
      page.className = "print-page";
      page.innerHTML = certificateMarkup(member);
      return page;
    }));
    window.print();
  });

  function currentSettingsFromForm() {
    const values = Object.fromEntries(new FormData(builderForm).entries());
    return { ...db.settings, ...values, nameSize: Number(values.nameSize || defaults.nameSize), images: { ...db.settings.images } };
  }
  function hydrateBuilder() {
    for (const [key, value] of Object.entries(db.settings)) {
      const input = builderForm.elements.namedItem(key);
      if (input && typeof value !== "object") input.value = value;
    }
    $("#name-size-output").value = `${db.settings.nameSize} pt`;
    $(".clear-image", builderForm)?.remove();
    $$("[data-image]", builderForm).forEach((input) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button ghost clear-image";
      button.textContent = "Use original image";
      button.addEventListener("click", async () => {
        delete db.settings.images[input.dataset.image];
        try {
          const result = await api("/api/settings", { method: "PUT", body: JSON.stringify({ settings: db.settings }) });
          db.settings = cleanSettings(result.settings);
          renderBuilderPreview();
          refreshCertificatePreview();
          showToast("Original certificate image restored.");
        } catch (error) { showToast(error.message); }
      });
      input.insertAdjacentElement("afterend", button);
    });
    renderBuilderPreview();
  }
  function renderBuilderPreview() {
    if (!db) return;
    const settings = currentSettingsFromForm();
    $("#builder-preview").innerHTML = certificateMarkup({ firstName: "Sample", lastName: "Sir Knight", registry: "12001", lodge: "Athenian Shamrock Lodge", initiationDate: "2026-12-19" }, settings, true);
    $("#name-size-output").value = `${settings.nameSize} pt`;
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
      bitmap.close();
      if (!blob) throw new Error("The image could not be processed.");
      const reader = new FileReader();
      reader.onload = () => {
        db.settings.images[input.dataset.image] = reader.result;
        renderBuilderPreview();
        showToast("Image ready. Save the certificate design to share it with everyone.");
      };
      reader.readAsDataURL(blob);
    } catch (error) { showToast(error.message || "Image could not be loaded."); }
  });
  builderForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    db.settings = currentSettingsFromForm();
    const button = $("button[type=submit]", builderForm);
    button.disabled = true;
    try {
      const result = await api("/api/settings", { method: "PUT", body: JSON.stringify({ settings: db.settings }) });
      db.settings = cleanSettings(result.settings);
      renderBuilderPreview();
      $("#builder-status").hidden = false;
      setTimeout(() => { $("#builder-status").hidden = true; }, 2500);
      refreshCertificatePreview();
    } catch (error) { showToast(error.message); }
    finally { button.disabled = false; }
  });
  $("#reset-template").addEventListener("click", async () => {
    if (!confirm("Restore the original certificate wording, images and signatories for everyone?")) return;
    try {
      const result = await api("/api/settings", { method: "PUT", body: JSON.stringify({ settings: structuredClone(defaults) }) });
      db.settings = cleanSettings(result.settings);
      hydrateBuilder();
      refreshCertificatePreview();
      showToast("Original certificate template restored for all users.");
    } catch (error) { showToast(error.message); }
  });

  async function start() {
    if (!token) return showLogin();
    try { await loadRegister(); }
    catch (error) { logOut(false); showLogin(error.message); }
  }
  start();
})();
