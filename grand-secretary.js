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
    closingBold: false,
    sealX: 30,
    sealY: 0,
    sealRound: false,
    // Double emblem: the bottom seal is shown twice, mirrored left and right.
    sealDouble: true,
    extraImages: [],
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
  let localSaveQueue = Promise.resolve();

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
  const tableMemberName = member => [member.firstName, member.lastName].map(SaintPatrickMembers.properName).filter(Boolean).join(" ");

  // Fonts for the member's name on the certificate. Font 6 is the default for
  // everyone. Fonts 13 and 14 are for every member. Font 7 is for Grand Masters only: the member must be
  // ticked as Grand Master, with the masonic body and the date filled in.
  const NAME_FONTS = [
    { id: "cinzel-decorative", label: "6 · Cinzel Decorative (default)", family: "'Cinzel Decorative'", stack: "'Cinzel Decorative', Cinzel, Georgia, serif", upper: true, gm: false },
    { id: "uncial", label: "7 · Uncial Antiqua · Grand Master", family: "'Uncial Antiqua'", stack: "'Uncial Antiqua', Georgia, serif", upper: true, gm: true },
    { id: "grenze", label: "13 · Grenze Gotisch", family: "'Grenze Gotisch'", stack: "'Grenze Gotisch', Georgia, serif", upper: false, gm: false },
    { id: "unifraktur", label: "14 · UnifrakturCook", family: "'UnifrakturCook'", stack: "'UnifrakturCook', Georgia, serif", upper: false, gm: false },
  ];
  const DEFAULT_NAME_FONT = NAME_FONTS[0];
  const isGrandMaster = (member) => Boolean(member && member.grandMaster === "yes" && member.grandMasterBody && member.grandMasterYear);
  function nameFontFor(member) {
    const font = NAME_FONTS.find((entry) => entry.id === member?.nameFont);
    if (!font || (font.gm && !isGrandMaster(member))) return DEFAULT_NAME_FONT;
    return font;
  }
  function nameFontOptions(select, member, allowAll = false) {
    const gm = allowAll || isGrandMaster(member);
    select.replaceChildren(...NAME_FONTS.map((font) => {
      const option = new Option(font.label, font.id === DEFAULT_NAME_FONT.id ? "" : font.id);
      if (font.gm && !gm) { option.disabled = true; option.textContent += " (tick Grand Master first)"; }
      return option;
    }));
    const current = nameFontFor(member);
    select.value = current.id === DEFAULT_NAME_FONT.id ? "" : current.id;
  }
  function nameStyle(font) {
    return `font-family:${font.stack};${font.upper ? "" : "text-transform:none;letter-spacing:.01em;"}`;
  }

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
    stampChanges();
    if (syncUrl()) {
      writeSync({ dirty: true });
      if (syncPushing) syncAgain = true;
    }
    const stateToSave = db;
    const save = localSaveQueue.catch(() => {}).then(() => sealState(stateToSave));
    localSaveQueue = save;
    await save;
    if (syncUrl()) {
      writeSync({ dirty: true });
      pushSync();
    }
  }

  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
  }

  // ---- Online sync through a Google Sheet (Apps Script web app) ----
  // The sheet only ever receives the encrypted register. Every save is sent with the
  // online version it was based on; if another computer saved first, the two registers
  // are merged member by member (deleted members are remembered) and sent again.
  const SYNC_KEY = `${VAULT_KEY}-sync`;
  const SYNC_LABELS = { off: "Online sync: off", ok: "Synced online", busy: "Syncing…", offline: "Not synced yet", error: "Sync problem" };
  let syncToken = null;
  let syncPushing = false;
  let syncAgain = false;
  let snapshot = null;
  let remoteAvailable = false;
  let sessionPassphrase = null;

  const readSync = () => { try { return JSON.parse(localStorage.getItem(SYNC_KEY)) || {}; } catch { return {}; } };
  const writeSync = (patch) => { const value = { ...readSync(), ...patch }; localStorage.setItem(SYNC_KEY, JSON.stringify(value)); return value; };
  const syncUrl = () => readSync().url || "";

  function setSyncStatus(kind, message = "") {
    const text = message || {
      off: "Online sync is off on this computer. The register is kept only in this browser.",
      ok: `The register is saved online${readSync().version ? ` (version ${readSync().version})` : ""}. Other computers see the same members.`,
      busy: "Sending and fetching the register…",
      offline: "The Google Sheet could not be reached. Changes stay on this computer and are sent at the next save or sync.",
      error: "The register could not be synced.",
    }[kind];
    const button = $("#sync-button");
    button.dataset.sync = kind;
    button.textContent = SYNC_LABELS[kind];
    button.title = text;
    const status = $("#sync-status");
    status.dataset.sync = kind;
    status.textContent = text;
    showFormsBanner();
  }

  async function syncFetch(query, body) {
    const url = syncUrl();
    if (!url) throw Object.assign(new Error("Online sync is off. Open Online sync and choose Use this address."), { sync: "off" });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      const response = body
        ? await fetch(url, { method: "POST", body: JSON.stringify(body), signal: controller.signal })
        : await fetch(url + (url.includes("?") ? "&" : "?") + query + "&t=" + Date.now(), { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw Object.assign(new Error("The Google Sheet answered HTTP " + response.status + ". Check the deployment access and try again."), { sync: "error" });
      let result;
      try { result = await response.json(); }
      catch { throw Object.assign(new Error("The sync address returned a page instead of register data. Use the /exec address and check that the deployment allows access for Anyone."), { sync: "error" }); }
      if (!result || typeof result.ok !== "boolean") throw Object.assign(new Error("The sync address did not return a valid register response."), { sync: "error" });
      return result;
    } catch (error) {
      if (error.sync) throw error;
      throw Object.assign(new Error(error.name === "AbortError"
        ? "The Google Sheet did not answer within 45 seconds. Changes remain on this device. Press Sync now to check again."
        : "This browser could not reach the Google Sheet. Changes remain on this device. Check your connection and the saved /exec address, then press Sync now."), { sync: "offline" });
    } finally { clearTimeout(timeout); }
  }

  async function deriveSyncToken(passphrase) {
    const material = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: enc.encode("saint-patrick-register-sync-v1"), iterations: 100000, hash: "SHA-256" }, material, 256);
    return b64(new Uint8Array(bits));
  }

  const memberText = (member) => { const { updatedAt, ...rest } = member; return JSON.stringify(rest); };
  function takeSnapshot() {
    snapshot = { members: new Map((db.members || []).map((member) => [member.id, memberText(member)])), settings: JSON.stringify(db.settings) };
  }
  // Marks what changed since the last save, so a merge keeps the newest version of each member.
  function stampChanges() {
    if (!snapshot) return takeSnapshot();
    const now = Date.now();
    const ids = new Set();
    for (const member of db.members) {
      ids.add(member.id);
      if (snapshot.members.get(member.id) !== memberText(member)) member.updatedAt = now;
    }
    const removed = [...snapshot.members.keys()].filter((id) => !ids.has(id));
    if (removed.length) db.deleted = [...new Set([...(db.deleted || []), ...removed])];
    if (JSON.stringify(db.settings) !== snapshot.settings) db.settingsUpdatedAt = now;
    takeSnapshot();
  }

  function mergeStates(remote, local) {
    const deleted = new Set([...(remote.deleted || []), ...(local.deleted || [])]);
    const merged = new Map();
    for (const member of remote.members || []) if (!deleted.has(member.id)) merged.set(member.id, { ...member });
    const added = new Set();
    const aliases = new Map();
    const normal = value => String(value || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
    for (const member of local.members || []) {
      if (deleted.has(member.id)) continue;
      const other = merged.get(member.id);
      if (other) {
        if ((member.updatedAt || 0) > (other.updatedAt || 0)) merged.set(member.id, { ...member });
        continue;
      }
      const name = normal(fullName(member));
      const matches = [...merged.values()].filter(entry => normal(fullName(entry)) === name
        && (!entry.email || !member.email || normal(entry.email) === normal(member.email)));
      if (matches.length === 1) {
        const canonical = matches[0];
        aliases.set(member.id, canonical.id);
        const newer = (member.updatedAt || 0) > (canonical.updatedAt || 0);
        merged.set(canonical.id, { ...(newer ? canonical : member), ...(newer ? member : canonical), id: canonical.id, registry: canonical.registry });
        continue;
      }
      merged.set(member.id, { ...member });
      added.add(member.id);
    }
    const members = [...merged.values()];
    const used = new Set(members.filter((member) => !added.has(member.id)).map((member) => member.registry));
    let max = members.reduce((value, member) => Math.max(value, Number.parseInt(member.registry, 10) || 12000), 12000);
    for (const member of members) {
      if (!added.has(member.id)) continue;
      if (!member.registry || used.has(member.registry)) member.registry = String(++max).padStart(5, "0");
      used.add(member.registry);
    }
    const localSettings = (local.settingsUpdatedAt || 0) > (remote.settingsUpdatedAt || 0);
    const formKeys = [...(remote.formKeys || [])];
    for (const key of local.formKeys || []) if (!formKeys.some((entry) => entry.kid === key.kid)) formKeys.push(key);
    return {
      ...remote,
      formKeys,
      lodgeOfficers: Object.fromEntries(Object.entries(SaintPatrickOfficers.merge(remote.lodgeOfficers, local.lodgeOfficers)).map(([key, appointment]) => [key, { ...appointment, memberId: aliases.get(appointment.memberId) || appointment.memberId }])),
      members,
      deleted: [...deleted],
      settings: localSettings ? local.settings : remote.settings,
      settingsUpdatedAt: Math.max(local.settingsUpdatedAt || 0, remote.settingsUpdatedAt || 0) || undefined,
    };
  }

  async function syncAfterUnlock(passphrase) {
    await syncAfterUnlockInner(passphrase);
    if (syncToken) await afterSyncReady();
  }

  async function syncAfterUnlockInner(passphrase) {
    sessionPassphrase = passphrase;
    if (!syncUrl()) return setSyncStatus("off");
    setSyncStatus("busy");
    try {
      syncToken = db?.syncToken || await deriveSyncToken(passphrase);
      const remote = await syncFetch("full=1");
      if (!remote.ok) throw Object.assign(new Error(remote.error || "The Google Sheet did not answer."), { sync: "error" });
      const local = readSync();
      if (!remote.version || !remote.record) {
        writeSync({ version: 0, dirty: true });
        if (db.syncToken !== syncToken) { db.syncToken = syncToken; await sealState(db); }
        return pushSync();
      }
      let opened;
      try {
        opened = await openState(remote.record, passphrase);
      } catch {
        syncToken = null;
        return setSyncStatus("error", "The online register was saved with a different passphrase. Lock the register and open it with the passphrase of the online register.");
      }
      await localSaveQueue;
      const next = mergeStates(opened.state, db);
      const keepLocal = JSON.stringify(next) !== JSON.stringify(opened.state);
      syncToken = opened.state.syncToken || syncToken;
      next.syncToken = syncToken;
      localStorage.setItem(VAULT_KEY, JSON.stringify(remote.record));
      writeSync({ version: remote.version, salt: remote.record.salt, dirty: false });
      enterApp(next, opened.key, remote.record);
      if (keepLocal) {
        writeSync({ dirty: true });
        await sealState(db);
        await pushSync();
        showToast("Members from this computer and the online register were combined.");
      } else {
        setSyncStatus("ok");
        showToast("Register loaded from the online copy.");
      }
    } catch (error) {
      setSyncStatus(error.sync || "offline", error.sync ? error.message : "");
    }
  }

  async function pullSync(mergeLocal) {
    const remote = await syncFetch("full=1");
    if (!remote.ok || !remote.record) throw new Error(remote.error || "The online register is empty.");
    if (remote.record.salt !== vaultRecord?.salt) throw Object.assign(new Error("The passphrase was changed on another computer. Lock the register and open it with the new passphrase."), { sync: "error" });
    const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(remote.record.iv) }, vaultKey, fromB64(remote.record.ciphertext));
    const state = JSON.parse(dec.decode(clear));
    await localSaveQueue;
    const next = mergeStates(state, db);
    const changed = JSON.stringify(next) !== JSON.stringify(state);
    writeSync({ version: remote.version, salt: remote.record.salt, dirty: changed });
    enterApp(next, vaultKey, remote.record);
    if (changed) await sealState(db);
    else localStorage.setItem(VAULT_KEY, JSON.stringify(remote.record));
  }

  async function pushSync() {
    if (!syncUrl() || !syncToken || !vaultRecord?.ciphertext || !db) return;
    if (syncPushing) { syncAgain = true; return; }
    syncPushing = true;
    setSyncStatus("busy");
    try {
      for (let round = 0; round < 6; round += 1) {
        await localSaveQueue;
        syncAgain = false;
        const sentRecord = vaultRecord;
        const result = await syncFetch(null, {
          action: "save", token: syncToken, baseVersion: readSync().version || 0, record: sentRecord,
          members: db.members.length, device: navigator.userAgent.slice(0, 120),
        });
        if (result.ok) {
          syncAgain = syncAgain || vaultRecord !== sentRecord;
          writeSync({ version: result.version, salt: sentRecord.salt, dirty: syncAgain });
          if (!syncAgain) return setSyncStatus("ok");
        } else if (result.conflict) {
          await pullSync(true);
        } else {
          return setSyncStatus("error", result.forbidden
            ? "The online register was saved with a different passphrase, so this register was not sent. Lock the register and open it with the passphrase of the online register."
            : result.error || "The Google Sheet refused the register.");
        }
      }
      setSyncStatus("offline", "The online register changed repeatedly while saving. Your changes remain on this device. Press Sync now to retry.");
    } catch (error) {
      setSyncStatus(error.sync || "offline", error.sync ? error.message : "");
    } finally {
      syncPushing = false;
    }
  }


  // ---- Member forms (QR code) arriving through the Google Sheet ----
  // The register keeps a key pair: the public half goes to the sheet so the member form
  // can encrypt, the private half stays inside the encrypted register.
  const FORM_FIELDS = ["firstName", "lastName", "grandLodge", "email", "phone", "city", "country", "lodge", "initiationDate", "lodgeOffice", "lodgeOfficeDate", "grandLodgeOffice", "grandLodgeOfficeDate"];
  const FORM_DATES = new Set(["initiationDate", "lodgeOfficeDate", "grandLodgeOfficeDate"]);
  let formScriptState = "unknown";
  let importingForms = false;

  function showFormStatus() {
    const box = $("#form-status");
    if (!box) return;
    box.textContent = !syncUrl() ? ""
      : formScriptState === "outdated" ? "Member forms: the Google Sheet script is an older version. Paste the new script and deploy a New version (see How to set up) so forms from the QR code arrive here by themselves."
      : formScriptState === "ready" ? "Member forms: forms sent from the QR code arrive here by themselves and the member gets a green star ★."
      : "";
  }

  async function ensureFormKey() {
    if (!db || !syncUrl() || !syncToken) return false;
    const server = await syncFetch("action=formkey");
    if (!server.scriptVersion) { formScriptState = "outdated"; showFormStatus(); return false; }
    formScriptState = "ready";
    showFormStatus();
    if (!db.formKeys?.length) {
      const pair = await crypto.subtle.generateKey({ name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["encrypt", "decrypt"]);
      db.formKeys = [{ kid: crypto.randomUUID(), publicJwk: await crypto.subtle.exportKey("jwk", pair.publicKey), privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey), createdAt: new Date().toISOString() }];
      await saveState();
      // Publish the new key only once the register holding its private half is safely online,
      // otherwise forms could be locked with a key that exists on no computer.
      if (!(await waitForPush())) return false;
    }
    if (!server.formKey || !db.formKeys.some((key) => key.kid === server.formKey.kid)) {
      const newest = db.formKeys[db.formKeys.length - 1];
      await syncFetch(null, { action: "setFormKey", token: syncToken, formKey: { kid: newest.kid, jwk: newest.publicJwk } });
    }
    return true;
  }

  async function waitForPush() {
    for (let i = 0; i < 100 && syncPushing; i += 1) await new Promise((resolve) => setTimeout(resolve, 200));
    if (readSync().dirty) await pushSync();
    return !readSync().dirty;
  }

  // What the last check of the Google Sheet found, shown on the Members list.
  var formReport = null; // var: setSyncStatus can run before this line on page load
  function showFormsBanner() {
    const box = $("#forms-banner");
    if (!box) return;
    const text = $("#forms-banner-text");
    box.hidden = !db;
    box.classList.remove("warn", "good");
    if (!db) return;
    $("#forms-check").hidden = !syncUrl();
    if (!syncUrl()) {
      box.classList.add("warn");
      text.textContent = "Member forms and email registrations reach this register through the Google Sheet. Online sync is off on this device: press Online sync above and set it up, then the forms arrive here by themselves.";
      return;
    }
    if (!formReport) { text.textContent = "Member forms: checking the Google Sheet…"; return; }
    const syncButton = $("#sync-button");
    if (syncButton?.dataset.sync === "ok" && (formReport.error || formReport.locked || formReport.conflicts)) {
      syncButton.textContent = "Register synced • forms need attention";
      syncButton.title = "The encrypted register is synced, but some registrations are still waiting. Read the member forms notice below.";
    }
    const time = new Date(formReport.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (formReport.error) {
      box.classList.add("warn");
      text.textContent = `Member forms: the Google Sheet could not be checked at ${time} (${formReport.error}). Press Check member forms to try again.`;
      return;
    }
    const parts = [];
    if (formReport.added) parts.push(`${formReport.added} new member${formReport.added === 1 ? "" : "s"} added`);
    if (formReport.updated) parts.push(`${formReport.updated} member${formReport.updated === 1 ? "" : "s"} updated`);
    if (formReport.names.length) parts[parts.length - 1] += ` (${formReport.names.join(", ")}) with a green star ★`;
    if (formReport.skipped) parts.push(`${formReport.skipped} email registration${formReport.skipped === 1 ? "" : "s"} already present (unchanged)`);
    if (formReport.conflicts) parts.push(`${formReport.conflicts} email registration${formReport.conflicts === 1 ? " needs" : "s need"} review: matching name or email has different details; kept in the queue`);
    if (formReport.damaged) parts.push(`${formReport.damaged} damaged form${formReport.damaged === 1 ? " was" : "s were"} removed`);
    let message = `Member forms checked at ${time}: ${parts.length ? parts.join(", ") + "." : formReport.locked ? "" : "no new forms are waiting."}`;
    if (formReport.locked) {
      box.classList.add("warn");
      message = `${message.trimEnd()} ${formReport.locked} form${formReport.locked === 1 ? " is" : "s are"} waiting that this device cannot open yet: ${formReport.locked === 1 ? "it was" : "they were"} locked with the form key of another computer or phone. Open the register on the device where you first set up the online sync, press Sync now there, then press Check member forms here.`;
    } else if (formReport.added || formReport.updated) {
      box.classList.add("good");
    }
    text.textContent = message;
  }

  async function openSubmission(payload) {
    let packet;
    try { packet = JSON.parse(payload); } catch { return { drop: true }; }
    const key = (db.formKeys || []).find((entry) => entry.kid === packet.kid);
    if (!key) return { keep: true };
    try {
      const privateKey = await crypto.subtle.importKey("jwk", key.privateJwk, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
      const raw = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, privateKey, fromB64(packet.key));
      const aesKey = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
      const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(packet.iv) }, aesKey, fromB64(packet.data));
      return { record: JSON.parse(dec.decode(clear)) };
    } catch {
      return { drop: true };
    }
  }

  function applyFormRecord(raw, receivedAt) {
    const values = {};
    for (const field of FORM_FIELDS) {
      let value = String(raw?.[field] ?? "").trim().slice(0, 160);
      if (FORM_DATES.has(field) && value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) value = "";
      if (value) values[field] = value;
    }
    if (!values.firstName || !values.lastName) return null;
    if (values.country) values.country = normaliseCountry(values.country);
    // Top rank: "yes" with the three details, or "no" clears them.
    if (raw?.grandMaster === "yes" || raw?.grandMaster === "no") {
      const yes = raw.grandMaster === "yes";
      const year = String(raw.grandMasterYear ?? "").trim();
      values.grandMaster = yes ? "yes" : "";
      values.grandMasterTitle = yes ? String(raw.grandMasterTitle ?? "").trim().slice(0, 100) : "";
      values.grandMasterBody = yes ? String(raw.grandMasterBody ?? "").trim().slice(0, 140) : "";
      values.grandMasterYear = yes && /^\d{4}$/.test(year) ? year : "";
    }
    // Email imports only add new members. Existing records keep their edits and number.
    // Do not match different people on a shared email or an identical name alone.
    if (raw?.source === "email") {
      const normal = (text) => String(text || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
      const name = normal(fullName(values));
      const email = normal(values.email);
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[a-f0-9]{64}$/.test(raw.emailSourceId || "")) return null;
      if (db.members.some((entry) => entry.emailSourceId === raw.emailSourceId)) return "skipped";
      const matches = db.members.filter((entry) => normal(fullName(entry)) === name || normal(entry.email) === email);
      if (matches.length) {
        return matches.length === 1 && normal(fullName(matches[0])) === name && normal(matches[0].email) === email ? "skipped" : "conflict";
      }
      values.emailSourceId = raw.emailSourceId;
      values.emailReceivedAt = String(raw.emailReceivedAt || "").slice(0, 40);
      values.registrationSource = "email";
    }
    const normalName = value => String(value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
    if (raw?.kind === "nameCorrection") {
      const previousName = normalName(raw.previousName);
      if (!previousName || previousName.length > 320) return null;
      const candidates = db.members.filter(entry => normalName(fullName(entry)) === previousName
        || normalName(fullName(entry)) === normalName(fullName(values))
        || (entry.previousNames || []).some(name => normalName(name) === previousName));
      if (candidates.length > 1) return "conflict";
      const names = [...new Set([...(candidates[0]?.previousNames || []), String(raw.previousName).trim()])];
      if (candidates.length === 1) {
        Object.assign(candidates[0], { firstName: values.firstName, lastName: values.lastName, previousNames: names, updatedAt: Date.now() });
        return "updated";
      }
      values.previousNames = names;
    }
    const name = fullName(values).toLocaleLowerCase();
    const member = db.members.find((entry) => fullName(entry).toLocaleLowerCase() === name || (entry.previousNames || []).some(previous => normalName(previous) === normalName(name)));
    if (member) {
      // An older queued form must not undo an approved spelling correction.
      if ((member.previousNames || []).some(previous => normalName(previous) === normalName(name))) {
        values.firstName = member.firstName;
        values.lastName = member.lastName;
      }
      Object.assign(member, values, { viaForm: true, formReceivedAt: receivedAt });
      return "updated";
    }
    db.members.push({ id: crypto.randomUUID(), registry: nextRegistryNumber(), ...values, viaForm: true, formReceivedAt: receivedAt });
    return "added";
  }

  async function importFormSubmissions() {
    if (!db || !syncUrl() || !syncToken || importingForms || formScriptState !== "ready") return;
    importingForms = true;
    try {
      const result = await syncFetch("action=submissions");
      if (!result.ok) throw new Error(result.error || "the Google Sheet did not answer");
      const done = [];
      const names = [];
      let added = 0;
      let updated = 0;
      let locked = 0;
      let damaged = 0;
      let skipped = 0;
      let conflicts = 0;
      for (const submission of result.submissions || []) {
        const opened = await openSubmission(submission.payload);
        if (opened.keep) { locked += 1; continue; }
        const outcome = opened.drop ? null : applyFormRecord(opened.record, submission.receivedAt);
        if (outcome === "conflict") { conflicts += 1; continue; }
        done.push(submission.id);
        if (outcome === "skipped") { skipped += 1; continue; }
        if (outcome === "added") added += 1;
        if (outcome === "updated") updated += 1;
        if (outcome) names.push(fullName(opened.record)); else damaged += 1;
      }
      if (added || updated) {
        await saveState();
        refreshMemberTable();
        refreshCertificatePreview();
        // Remove the forms from the Google Sheet only once the register holding them is online.
        if (!(await waitForPush())) throw new Error("the register with the new members could not be saved online yet");
      }
      if (done.length) {
        if (!(await waitForPush())) throw new Error("save the register online before acknowledging registrations");
        await syncFetch(null, { action: "ack", token: syncToken, ids: done });
      }
      formReport = { at: Date.now(), added, updated, locked, damaged, skipped, conflicts, names };
      if (added || updated) showToast(`Member form: ${[added && `${added} new member${added === 1 ? "" : "s"}`, updated && `${updated} updated`].filter(Boolean).join(", ")} (${names.join(", ")}).`);
    } catch (error) {
      formReport = { at: Date.now(), error: error.message && error.message !== "Failed to fetch" ? error.message : "no connection" };
    } finally {
      importingForms = false;
      showFormsBanner();
    }
  }

  async function afterSyncReady() {
    try {
      if (await ensureFormKey()) await importFormSubmissions();
      else if (formScriptState === "outdated") { formReport = { at: Date.now(), error: "the Google Sheet script is an older version" }; showFormsBanner(); }
    } catch (error) {
      formReport = { at: Date.now(), error: error.message && error.message !== "Failed to fetch" ? error.message : "no connection" };
      showFormsBanner();
    }
  }

  async function checkRemote(manual = false) {
    if (!db) return;
    if (!syncUrl()) { if (manual) setSyncStatus("off"); return; }
    if (!syncToken) {
      if (sessionPassphrase) await syncAfterUnlock(sessionPassphrase);
      else if (manual) setSyncStatus("error", "Lock and reopen the existing register to initialise its sync connection.");
      return;
    }
    if (syncPushing) {
      if (manual) setSyncStatus("busy", "A save is already in progress. Your changes remain on this device until it completes.");
      return;
    }
    if (readSync().dirty) {
      await pushSync();
      if (manual && !readSync().dirty) await afterSyncReady();
      return;
    }
    try {
      const meta = await syncFetch("meta=1");
      if (!meta.ok) throw Object.assign(new Error(meta.error || "The Google Sheet refused the sync check."), { sync: "error" });
      if (meta.version > (readSync().version || 0)) {
        await pullSync(false);
        showToast("Register updated with changes from another computer.");
        if (readSync().dirty) {
          await pushSync();
          if (readSync().dirty) return;
        }
      }
      setSyncStatus("ok");
      await afterSyncReady();
    } catch (error) {
      setSyncStatus(error.sync || "offline", error.sync ? error.message : "");
    }
  }
  window.addEventListener("focus", checkRemote);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkRemote(); });
  setInterval(checkRemote, 60000);

  // On the lock screen: is there an online register this computer can open?
  async function checkRemoteForLockScreen() {
    remoteAvailable = false;
    if (!syncUrl() || localStorage.getItem(VAULT_KEY)) return;
    try {
      const meta = await syncFetch("meta=1");
      if (meta.ok && meta.version > 0 && !localStorage.getItem(VAULT_KEY) && !db) {
        remoteAvailable = true;
        $("#vault-title").textContent = "Open the online register";
        $("#vault-copy").textContent = "Enter the passphrase of the online register to bring it to this computer.";
        $("#confirm-label").hidden = true;
        vaultConfirm.hidden = true;
        vaultConfirm.required = false;
        $("#vault-submit").textContent = "Open online register";
        $("#vault-state").textContent = "Online register found";
      }
    } catch { /* offline: a new register can still be created */ }
  }

  const syncDialog = $("#sync-dialog");
  function openSyncDialog() {
    $("#sync-url").value = syncUrl();
    $("#sync-error").hidden = true;
    if (!syncUrl()) setSyncStatus("off");
    else if (!db) setSyncStatus("busy", "Online sync is set up on this computer. Open the register to sync it.");
    $("#sync-now").hidden = !db || !syncUrl();
    $("#sync-off").hidden = !syncUrl();
    $("#sync-copy-setup").hidden = !syncUrl();
    showFormStatus();
    syncDialog.showModal();
  }
  $("#sync-button").addEventListener("click", openSyncDialog);
  $("#sync-setup-button").addEventListener("click", openSyncDialog);
  $$("[data-close-sync]").forEach((button) => button.addEventListener("click", () => syncDialog.close()));
  $("#sync-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const url = $("#sync-url").value.trim();
    const error = $("#sync-error");
    error.hidden = true;
    if (!/^https:\/\/script\.google(usercontent)?\.com\/.+/.test(url)) {
      error.textContent = "Paste the Web app URL from Apps Script. It starts with https://script.google.com/macros/s/ and ends in /exec.";
      error.hidden = false;
      return;
    }
    const changed = url !== syncUrl();
    writeSync(changed ? { url, version: undefined, salt: undefined, dirty: Boolean(db) } : { url });
    try {
      setSyncStatus("busy", "Checking the Google Sheet…");
      const meta = await syncFetch("meta=1");
      if (!meta.ok) throw new Error(meta.error || "no answer");
    } catch {
      setSyncStatus("error", "The address was saved, but the Google Sheet did not answer. Check that the deployment has access for Anyone, and that the address ends in /exec.");
      return;
    }
    if (db && sessionPassphrase) {
      await syncAfterUnlock(sessionPassphrase);
    } else {
      setSyncStatus("ok", "Online sync is set up on this computer.");
      refreshVaultScreen();
    }
    $("#sync-now").hidden = !db;
    $("#sync-off").hidden = false;
    $("#sync-copy-setup").hidden = false;
  });
  $("#sync-now").addEventListener("click", () => checkRemote(true));
  $("#forms-check").addEventListener("click", async () => {
    const button = $("#forms-check");
    button.disabled = true;
    formReport = null;
    showFormsBanner();
    try {
      if (!syncToken) await syncAfterUnlock(sessionPassphrase);
      else await checkRemote(true);
      if (!formReport) await afterSyncReady();
    } finally {
      button.disabled = false;
    }
  });
  $("#sync-off").addEventListener("click", () => {
    localStorage.removeItem(SYNC_KEY);
    syncToken = null;
    $("#sync-url").value = "";
    setSyncStatus("off");
    $("#sync-now").hidden = true;
    $("#sync-off").hidden = true;
    $("#sync-copy-setup").hidden = true;
    if (!db) refreshVaultScreen();
  });
  $("#sync-copy-known").addEventListener("click", () => {
    copyText($("#sync-known-url").textContent.trim(), $("#sync-status"), "Address copied. USE IT WITH MIND.");
  });
  $("#mind-copy").addEventListener("click", () => {
    copyText($("#mind-url").textContent.trim(), $("#mind-status"), "Address copied. USE IT WITH MIND.");
  });
  $("#sync-use-known").addEventListener("click", () => {
    $("#sync-url").value = $("#sync-known-url").textContent.trim();
    $("#sync-form").requestSubmit();
  });
  $("#sync-copy-setup").addEventListener("click", () => {
    const link = `${location.origin}${location.pathname}#sync=${encodeURIComponent(syncUrl())}`;
    copyText(link, $("#sync-status"), "Link copied. Open it on the other computer once; it remembers the online register.");
  });
  // A link made with "Copy link for another computer" sets up online sync here.
  const syncFromLink = new URLSearchParams(location.hash.slice(1)).get("sync");
  if (syncFromLink && /^https:\/\/script\.google(usercontent)?\.com\//.test(syncFromLink)) {
    if (syncFromLink !== syncUrl()) writeSync({ url: syncFromLink, version: undefined, salt: undefined });
    history.replaceState(null, "", location.pathname + location.search);
  }

  function refreshVaultScreen() {
    const existing = localStorage.getItem(VAULT_KEY);
    $("#vault-title").textContent = existing ? "Grand Secretary" : "Set up your register";
    $("#vault-copy").textContent = existing
      ? "Enter your passphrase to unlock the encrypted register."
      : "Create a passphrase to encrypt this register on this device.";
    $("#confirm-label").hidden = true;
    vaultConfirm.hidden = true;
    vaultConfirm.required = false;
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
    $("#sync-button").hidden = true;
    $("#passphrase-button").hidden = true;
    $("#lock-button").hidden = true;
    $("#vault-state").textContent = existing ? "Encrypted register locked" : "New local register";
    vaultPass.focus();
    checkRemoteForLockScreen();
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
    // Designs saved before the double emblem had one seal in the middle: spread the pair apart.
    if (state.settings && !("sealDouble" in state.settings) && !Number(db.settings.sealX)) db.settings.sealX = defaults.sealX;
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
    snapshot = null;
    // Members saved earlier with Ελλάδα or another spelling of Greece are corrected once.
    let corrected = false;
    for (const member of db.members || []) {
      const country = normaliseCountry(member.country);
      if (member.country && country !== member.country) { member.country = country; corrected = true; }
    }
    takeSnapshot();
    if (corrected) saveState();
    screen.hidden = true;
    appScreen.hidden = false;
    $("#backup-button").hidden = false;
    $("#sync-button").hidden = false;
    $("#passphrase-button").hidden = false;
    if (!syncUrl()) setSyncStatus("off");
    showFormsBanner();
    $("#lock-button").hidden = false;
    $("#vault-state").textContent = "Encrypted local register unlocked";
    hydrateBuilder();
    refreshMemberTable();
    refreshCertificatePreview();
    if (location.hash === "#officers") openView("officers");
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
        let opened;
        try {
          opened = await openState(record, passphrase);
        } catch (error) {
          // The passphrase may have been changed on another computer: try the online register.
          if (syncUrl() && await openOnlineRegister(passphrase).catch(() => false)) {
            vaultPass.value = "";
            return;
          }
          throw error;
        }
        enterApp(opened.state, opened.key, record);
        vaultPass.value = "";
        syncAfterUnlock(passphrase);
      } else if (syncUrl() && await openOnlineRegister(passphrase)) {
        vaultPass.value = "";
        vaultConfirm.value = "";
      } else {
        if (passphrase.length < 7) throw new Error("Choose a passphrase with at least 7 characters.");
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
        syncAfterUnlock(passphrase);
      }
    } catch (error) {
      vaultError.textContent = error.name === "OperationError" ? "That passphrase did not unlock this register." : error.message;
      vaultError.hidden = false;
      vaultPass.focus();
    }
  });

  // A computer without a register here opens the online one with its passphrase.
  async function openOnlineRegister(passphrase) {
    let remote;
    try {
      remote = await syncFetch("full=1");
    } catch {
      if (remoteAvailable) throw new Error("The online register could not be reached. Check the internet connection and try again.");
      return false;
    }
    if (!remote.ok || !remote.version || !remote.record) return false;
    let opened;
    try {
      opened = await openState(remote.record, passphrase);
    } catch {
      throw new Error("That passphrase did not open the online register.");
    }
    localStorage.setItem(VAULT_KEY, JSON.stringify(remote.record));
    writeSync({ version: remote.version, salt: remote.record.salt, dirty: false });
    syncToken = opened.state.syncToken || await deriveSyncToken(passphrase);
    opened.state.syncToken = syncToken;
    sessionPassphrase = passphrase;
    enterApp(opened.state, opened.key, remote.record);
    setSyncStatus("ok");
    showToast("Online register opened on this computer.");
    afterSyncReady();
    return true;
  }

  const passphraseDialog = $("#passphrase-dialog");
  $("#passphrase-button").addEventListener("click", () => {
    $("#passphrase-form").reset();
    $("#pass-error").hidden = true;
    passphraseDialog.showModal();
    $("#pass-current").focus();
  });
  $$("[data-close-passphrase]").forEach((button) => button.addEventListener("click", () => passphraseDialog.close()));
  $("#passphrase-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = $("#pass-error");
    error.hidden = true;
    const current = $("#pass-current").value;
    const next = $("#pass-new").value;
    try {
      if (next.length < 7) throw new Error("Choose a new passphrase with at least 7 characters.");
      if (next !== $("#pass-repeat").value) throw new Error("The two new passphrases are not the same.");
      try {
        await openState(vaultRecord, current);
      } catch {
        throw new Error("The current passphrase is not correct.");
      }
      // The online register keeps accepting this register under the new passphrase.
      if (!db.syncToken) db.syncToken = syncToken || await deriveSyncToken(current);
      syncToken = db.syncToken;
      const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
      const key = await deriveKey(next, fromB64(salt));
      stampChanges();
      await sealState(db, key, salt);
      vaultKey = key;
      sessionPassphrase = next;
      if (syncUrl()) {
        writeSync({ salt, dirty: true });
        pushSync();
      }
      passphraseDialog.close();
      showToast("Passphrase changed. Use the new passphrase from now on.");
    } catch (problem) {
      error.textContent = problem.message;
      error.hidden = false;
    }
  });

  $("#lock-button").addEventListener("click", () => {
    syncToken = null;
    sessionPassphrase = null;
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
    if (syncUrl()) writeSync({ version: undefined, salt: undefined, dirty: false });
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
      if (syncUrl()) writeSync({ dirty: true });
      enterApp(opened.state, opened.key, record);
      showToast("Encrypted backup restored on this device.");
      syncAfterUnlock(passphrase);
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
    // A hidden field keeps its value after reset(): clear it, so a new member
    // never replaces the member that was edited before.
    memberForm.elements.id.value = member?.id || "";
    $("#gm-error").hidden = true;
    if (member) {
      for (const [key, value] of Object.entries(member)) {
        const input = memberForm.elements.namedItem(key);
        if (input && input.type !== "checkbox" && key !== "nameFont") input.value = value || "";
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
    $("#member-grand-master").checked = member?.grandMaster === "yes";
    nameFontOptions($("#member-name-font"), member, true);
    showGrandMasterFields();
  }

  function showGrandMasterFields() {
    const on = $("#member-grand-master").checked;
    $("#gm-details").hidden = !on;
    const sample = $("#member-font-sample");
    const font = NAME_FONTS.find((entry) => entry.id === $("#member-name-font").value) || DEFAULT_NAME_FONT;
    const name = [memberForm.elements.firstName.value, memberForm.elements.lastName.value].filter(Boolean).join(" ") || "Member Name";
    sample.textContent = font.upper ? name.toUpperCase() : name;
    sample.style.fontFamily = font.stack;
  }
  $("#member-grand-master").addEventListener("change", () => { $("#gm-error").hidden = true; showGrandMasterFields(); });
  $("#member-name-font").addEventListener("change", () => {
    const font = NAME_FONTS.find((entry) => entry.id === $("#member-name-font").value);
    if (font?.gm && !$("#member-grand-master").checked) {
      $("#member-grand-master").checked = true;
      $("#gm-error").textContent = "This font is for Grand Masters. Fill in the masonic body and the first year of the term.";
      $("#gm-error").hidden = false;
    }
    showGrandMasterFields();
  });
  ["grandMasterTitle", "grandMasterBody", "grandMasterYear"].forEach((name) => memberForm.elements[name].addEventListener("input", () => { $("#gm-error").hidden = true; }));
  memberForm.elements.grandMasterYear.addEventListener("input", (event) => { event.target.value = event.target.value.replace(/\D/g, "").slice(0, 4); });
  memberForm.elements.firstName.addEventListener("input", showGrandMasterFields);
  memberForm.elements.lastName.addEventListener("input", showGrandMasterFields);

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
  function refreshLodgeOfficers() {
    if (!db) return;
    const model = SaintPatrickOfficers;
    const chooser = $("#officer-lodge");
    const current = chooser.value || "ATHENIAN SHAMROCK LODGE";
    const lodges = new Map();
    for (const name of [...SAINT_PATRICK_LODGES.map(([name]) => name), ...distinctValues("lodge"), ...Object.values(db.lodgeOfficers || {}).map(value => value.lodge)]) {
      if (model.normalize(name) && !lodges.has(model.normalize(name))) lodges.set(model.normalize(name), name);
    }
    chooser.replaceChildren(...[...lodges.values()].map(name => new Option(name, name)));
    chooser.value = lodges.get(model.normalize(current)) || "ATHENIAN SHAMROCK LODGE";
    const lodge = chooser.value;
    $("#officer-lodge-title").textContent = lodge;
    const members = [...db.members].sort((a, b) => {
      const aLocal = model.normalize(a.lodge) === model.normalize(lodge);
      const bLocal = model.normalize(b.lodge) === model.normalize(lodge);
      return Number(bLocal) - Number(aLocal) || fullName(a).localeCompare(fullName(b));
    });
    const rows = model.roles.map((role, index) => {
      const assigned = model.resolve(db.lodgeOfficers, members, lodge, role);
      const row = document.createElement("tr");
      const number = document.createElement("td"); number.textContent = String(index + 1);
      const office = document.createElement("th"); office.scope = "row"; office.textContent = role;
      const cell = document.createElement("td");
      const select = document.createElement("select");
      select.dataset.officerRole = role;
      select.setAttribute("aria-label", `${role} — ${lodge}`);
      select.append(new Option("— Vacant / choose a member —", ""));
      if (assigned.status === "pending" || assigned.status === "missing") {
        const pending = new Option(`${assigned.name} — ${assigned.status === "missing" ? "no longer registered" : "not yet linked to a registered member"}`, "__pending__");
        pending.disabled = true; select.append(pending);
      }
      for (const member of members) select.append(new Option(`${fullName(member)} · ${member.registry || ""}${member.lodge ? ` · ${member.lodge}` : ""}`, member.id));
      select.value = assigned.memberId || (assigned.name ? "__pending__" : "");
      cell.append(select); row.append(number, office, cell);
      return row;
    });
    $("#officers-body").replaceChildren(...rows);
    const cards = $("#lodge-action-cards");
    cards.replaceChildren(...[...lodges.values()].map(name => {
      const card = document.createElement("article");
      card.className = "lodge-action-card";
      const title = document.createElement("h3"); title.textContent = name;
      const actions = document.createElement("div"); actions.className = "heading-actions";
      for (const [action, label] of [["officers", "Officers / Αξιωματικοί"], ["pdf", "Generate PDF"], ["whatsapp", "WhatsApp officers"]]) {
        const button = document.createElement("button"); button.type = "button";
        button.className = action === "officers" ? "button primary" : "button";
        button.textContent = label; button.dataset.lodgeAction = action; button.dataset.lodge = name;
        actions.append(button);
      }
      card.append(title, actions); return card;
    }));
  }
  SaintPatrickOfficersDocument.mount({
    button: $("#officers-document-button"),
    getModel: async () => {
      await localSaveQueue;
      if (!db) throw new Error("Ανοίξτε πρώτα το μητρώο.");
      return SaintPatrickOfficersDocument.createModel(db, $("#officer-lodge").value, SaintPatrickOfficers,
        value => window.SaintPatrickMembers.properName(value));
    },
    getImages: () => Object.fromEntries(["leftEmblem", "rightEmblem", "watermark", "seal"].map(key => [key, imageFor(key, db.settings)])),
    loadPdfLibs,
  });

  SaintPatrickOfficerMessages.mount({
    button: $("#officers-whatsapp-button"),
    getCouncil: async () => {
      await localSaveQueue;
      if (!db) throw new Error("Open the register first.");
      return SaintPatrickOfficerMessages.council(db, $("#officer-lodge").value, SaintPatrickOfficers,
        value => window.SaintPatrickMembers.properName(value), whatsappNumber);
    },
    openWhatsapp: openBusinessWhatsapp,
  });
  $("#lodge-action-cards").addEventListener("click", event => {
    const button = event.target.closest("[data-lodge-action]");
    if (!button || !db) return;
    $("#officer-lodge").value = button.dataset.lodge;
    refreshLodgeOfficers();
    if (button.dataset.lodgeAction === "pdf") $("#officers-document-button").click();
    else if (button.dataset.lodgeAction === "whatsapp") $("#officers-whatsapp-button").click();
    else $("#officer-lodge-title").scrollIntoView({ block: "start", behavior: "smooth" });
  });

  $("#officer-lodge").addEventListener("change", () => {
    $("#officers-status").textContent = "";
    refreshLodgeOfficers();
  });
  let savingOfficer = false;
  $("#officers-body").addEventListener("change", async (event) => {
    const select = event.target.closest("[data-officer-role]");
    if (!select || !db || savingOfficer) return;
    const status = $("#officers-status");
    const previous = db.lodgeOfficers;
    try {
      db.lodgeOfficers = SaintPatrickOfficers.assign(db.lodgeOfficers || {}, db.members, $("#officer-lodge").value, select.dataset.officerRole, select.value, Date.now());
      savingOfficer = true;
      $$("#officers-body select").forEach(input => { input.disabled = true; });
      status.textContent = "Saving officers…";
      await saveState();
      status.textContent = syncUrl() ? "Officer saved in the encrypted register. Online sync will send the change." : "Officer saved in the encrypted register on this device. Enable Online sync to use it on other computers.";
    } catch (error) {
      db.lodgeOfficers = previous;
      status.textContent = error.message || "The officer could not be saved. Please try again.";
    } finally {
      savingOfficer = false;
      refreshLodgeOfficers();
    }
  });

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
    formData.grandMaster = $("#member-grand-master").checked ? "yes" : "";
    formData.grandMasterBody = formData.grandMaster ? (formData.grandMasterBody || "").trim() : "";
    formData.grandMasterTitle = formData.grandMaster ? (formData.grandMasterTitle || "").trim() : "";
    formData.grandMasterYear = formData.grandMaster ? (formData.grandMasterYear || "").trim() : "";
    delete formData.grandMasterDate;
    const chosenFont = NAME_FONTS.find((entry) => entry.id === formData.nameFont);
    const gmError = $("#gm-error");
    if (formData.grandMaster && (!formData.grandMasterBody || !/^\d{4}$/.test(formData.grandMasterYear))) {
      gmError.textContent = "Fill in the exact name of the masonic body and the first year of the term (four digits).";
      gmError.hidden = false;
      (formData.grandMasterBody ? memberForm.elements.grandMasterYear : memberForm.elements.grandMasterBody).focus();
      return;
    }
    if (chosenFont?.gm && !formData.grandMaster) {
      gmError.textContent = `Font ${chosenFont.label.split(" ")[0]} is for Grand Masters only. Tick Grand Master and fill in the masonic body and the first year of the term.`;
      gmError.hidden = false;
      return;
    }
    gmError.hidden = true;
    const existingIndex = db.members.findIndex((member) => member.id === formData.id);
    // Fields that are not in this form (QR form star, dates of change) are kept.
    formData.registry = String(formData.registry || "").trim();
    const record = { ...(existingIndex >= 0 ? db.members[existingIndex] : {}), ...formData, id: formData.id || crypto.randomUUID(), registry: formData.registry || nextRegistryNumber() };
    const duplicate = db.members.find((member) => member.registry === record.registry && member.id !== record.id);
    if (duplicate) {
      alert(`Register number ${record.registry} is already used by ${fullName(duplicate)}. Choose another number.`);
      memberForm.elements.registry.focus();
      memberForm.elements.registry.select();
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
    dateappointedtograndlodgeoffice: "grandLodgeOfficeDate", dateappointedtograndlodgeofficeofsaintpatrick: "grandLodgeOfficeDate",
    grandmaster: "grandMaster", toprankgrandmasterinamasonicbody: "grandMaster", toprank: "grandMaster",
    titleofthetoprank: "grandMasterTitle", topranktitle: "grandMasterTitle",
    masonicbodyofthetoprank: "grandMasterBody", masonicbody: "grandMasterBody",
    firstyearoftheterm: "grandMasterYear", firstyearofterm: "grandMasterYear"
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
  // Current Athenian Shamrock Lodge officers supplied by the Grand Secretary.
  const LODGE_OFFICERS = [
    ["First name", "Last name", "Lodge office", "Saint Patrick Lodge", "Grand Lodge", "Country of residence"],
    ["Dimitrios", "Skiadopoulos", "Knight Commander", "ATHENIAN SHAMROCK LODGE", "National Grand Lodge of Greece", "GREECE"],
    ["Anastasios", "Albanis", "Priest", "ATHENIAN SHAMROCK LODGE", "National Grand Lodge of Greece", "GREECE"],
    ["Spyridon", "Doukas", "Senior Warden", "ATHENIAN SHAMROCK LODGE", "National Grand Lodge of Greece", "GREECE"]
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
      if (record.grandMaster) record.grandMaster = /^(yes|y|ναι|true|1)$/i.test(record.grandMaster.trim()) ? "yes" : "";
      if (!record.grandMaster) ["grandMaster", "grandMasterTitle", "grandMasterBody", "grandMasterYear"].forEach((key) => delete record[key]);
      if (record.grandMasterYear) record.grandMasterYear = (record.grandMasterYear.match(/\d{4}/) || [""])[0];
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
  const LINK_FIELDS = ["firstName", "lastName", "grandLodge", "email", "phone", "city", "country", "lodge", "initiationDate", "lodgeOffice", "lodgeOfficeDate", "grandLodgeOffice", "grandLodgeOfficeDate", "grandMaster", "grandMasterTitle", "grandMasterBody", "grandMasterYear"];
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
  const SAINT_PATRICK_LIVE_URL = "https://webappngdsib.github.io/St-Patrick/";
  function membershipMessage(first, link, language, existing = false) {
    if (language === "el") {
      return `Πρόσκληση\n\nΑυστηρά προσωπική πρόσκληση από τον Μέγα Διοικητή, Ιππότη Paul Weldon Johnston, KGC.\n\nΘα γίνει απόδοση του βαθμού για τη δημιουργία της Στοάς Athenian Shamrock Lodge στην Ελλάδα.\n\n${first ? `Αγαπητέ Αδελφέ ${first},` : "Αγαπητέ Αδελφέ,"}\n\n${existing ? "Παρακαλούμε ελέγξτε και συμπληρώστε τα στοιχεία σας στο μητρώο μελών της Μεγάλης Στοάς του Τεκτονικού Τάγματος του Αγίου Πατρικίου." : "Σας προσκαλούμε να εγγραφείτε στο μητρώο μελών της Μεγάλης Στοάς του Τεκτονικού Τάγματος του Αγίου Πατρικίου."}\n\nΑνοίξτε τον παρακάτω σύνδεσμο, συμπληρώστε τα στοιχεία σας και πατήστε «Send to the Grand Secretary» στο τέλος της φόρμας. Τα στοιχεία σας αποστέλλονται κρυπτογραφημένα:\n\n${link}\n\nΕιδική ζωντανή σελίδα του Τάγματος:\n${SAINT_PATRICK_LIVE_URL}\n\nΜε αδελφικούς χαιρετισμούς,\nΟ Μέγας Γραμματεύς`;
    }
    return `Invitation\n\nStrictly personal invitation from the Grand Commander, Sir Knight Paul Weldon Johnston, KGC.\n\nThe degree will be conferred for the establishment of Athenian Shamrock Lodge in Greece.\n\n${first ? `Dear Brother ${first},` : "Dear Brother,"}\n\n${existing ? "Please check and complete your membership details for the Grand Lodge of the Masonic Order of Saint Patrick." : "You are invited to register in the membership register of the Grand Lodge of the Masonic Order of Saint Patrick."}\n\nPlease open this link, fill in your details and press "Send to the Grand Secretary" at the end. Your details are sent encrypted:\n\n${link}\n\nSpecial live page of the Order:\n${SAINT_PATRICK_LIVE_URL}\n\nWith fraternal greetings,\nThe Grand Secretary`;
  }
  function admissionNotice(language) {
    return language === "el" ? "Ανακοίνωση Εργασιών για την Εισδοχή σας στο Τάγμα του Αγίου Πατρικίου\n\nΑγαπητέ Αδελφέ,\n\nΚατ' εντολή του Μεγάλου Διοικητή, Ιππότη Paul Weldon Johnston, KGC, σας απευθύνω την ειδική αυτή πρόσκληση και ενημέρωση.\n\nΚαλείστε, με τεκτονική ένδυση (μαύρο κοστούμι, γραβάτα και λευκό πουκάμισο), να προσέλθετε αύριο, Σάββατο 19 Δεκεμβρίου, στις 12:00, στο Τεκτονικό Μέγαρο Ιονίων Νήσων, στην Πόλη της Κέρκυρας (τοποθεσία: https://maps.app.goo.gl/fgtmt5k9JdnefNMR7?g_st=ac), προκειμένου να λάβετε τη μύηση του βαθμού.\n\nΜε αδελφικούς χαιρετισμούς,\nΔημήτριος Σκιαδόπουλος" : "Notice of Proceedings for Your Admission to the Masonic Order of Saint Patrick\n\nDear Brother,\n\nBy command of the Grand Commander, Sir Knight Paul Weldon Johnston, KGC, I extend this special invitation and notice to you.\n\nYou are requested to attend in Masonic dress (black suit, tie and white shirt) tomorrow, Saturday 19 December, at 12:00, at the Masonic Hall of the Ionian Islands in Corfu Town (location: https://maps.app.goo.gl/fgtmt5k9JdnefNMR7?g_st=ac), to receive the degree.\n\nWith fraternal greetings,\nDimitrios Skiadopoulos";
  }
  const WA_BANNER_URL = "./assets/athenian-shamrock-banner.jpg";
  let waBannerFile = null;
  let waBannerLoading = null;
  function prepareWaBanner() {
    if (waBannerLoading) return waBannerLoading;
    waBannerLoading = fetch(WA_BANNER_URL).then(response => {
      if (!response.ok) throw new Error("Banner could not be loaded.");
      return response.blob();
    }).then(blob => {
      waBannerFile = new File([blob], "Athenian-Shamrock-Lodge.jpg", { type: "image/jpeg" });
      let supported = false;
      try { supported = Boolean(navigator.share && navigator.canShare?.({ files: [waBannerFile] })); } catch {}
      ["wa", "send"].forEach(prefix => {
        $("#" + prefix + "-share-banner").disabled = !supported;
        $("#" + prefix + "-banner-status").textContent = supported
          ? "Ready. Choose WhatsApp Business in the share menu. Check that the message is included before sending."
          : "File sharing is not available here. Download the banner, copy the message and attach the image in WhatsApp Business.";
      });
    }).catch(() => {
      ["wa", "send"].forEach(prefix => {
        $("#" + prefix + "-banner-status").textContent = "The banner could not be loaded. Try again after refreshing the page.";
      });
      waBannerLoading = null;
    });
    return waBannerLoading;
  }
  async function shareWaBanner(prefix) {
    const status = $("#" + prefix + "-banner-status");
    if (!waBannerFile) return;
    const message = prefix === "wa" ? ($("#wa-message").value.trim() || waDefaultMessage()) : sendMessage;
    try {
      // The file is already loaded: invoke sharing during this user's click.
      await navigator.share({ files: [waBannerFile], text: message, title: "Athenian Shamrock Lodge" });
      status.textContent = "Share request completed. Check the recipient, image and message in WhatsApp Business.";
    } catch (error) {
      if (error?.name !== "AbortError") status.textContent = "Sharing failed. Download the banner, copy the message and attach the image in WhatsApp Business.";
    }
  }
  $("#wa-share-banner").addEventListener("click", () => shareWaBanner("wa"));
  $("#send-share-banner").addEventListener("click", () => shareWaBanner("send"));
  function businessWhatsappUrl(phone, message) {
    const params = new URLSearchParams();
    if (phone) params.set("phone", phone);
    params.set("text", message);
    if (/Android/i.test(navigator.userAgent)) {
      const fallback = new URL(location.href);
      fallback.hash = "whatsapp-business-help";
      return "intent://send?" + params.toString() + "#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=" + encodeURIComponent(fallback.href) + ";end";
    }
    return "https://web.whatsapp.com/send?" + params.toString();
  }
  function openBusinessWhatsapp(phone, message) {
    const url = businessWhatsappUrl(phone, message);
    if (/Android/i.test(navigator.userAgent)) location.href = url;
    else window.open(url, "_blank", "noopener");
  }
  let sendMessage = "";
  let sendMember = null;
  function refreshSendMessage() {
    if (!sendMember) return;
    const member = sendMember;
    const language = $("#send-language").value;
    const admission = $("#send-message-type").value === "admission";
    sendMessage = admission ? admissionNotice(language) : membershipMessage(member.firstName, memberFormLink(member), language, true);
    $("#send-link").hidden = admission;
    $("#send-link-label").hidden = admission;
    const subject = admission ? (language === "el" ? "Ανακοίνωση Εργασιών για την Εισδοχή σας στο Τάγμα του Αγίου Πατρικίου" : "Notice of Proceedings for Your Admission to the Masonic Order of Saint Patrick") : (language === "el" ? "Τα στοιχεία μέλους σας - Τάγμα Αγίου Πατρικίου" : "Your membership details - Order of Saint Patrick");
    $("#send-link-email").href = `mailto:${encodeURIComponent(member.email || "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(sendMessage)}`;
    $("#send-link-whatsapp").href = businessWhatsappUrl(whatsappNumber(member.phone), sendMessage);
    $("#send-message-preview").textContent = sendMessage;
    $("#send-message-preview").lang = language;
  }
  function openSendDialog(member) {
    if (!member) return;
    sendMember = member;
    $("#send-title").textContent = `Send the member form to ${fullName(member)}`;
    $("#send-link").value = memberFormLink(member);
    refreshSendMessage();
    $("#send-link-status").textContent = member.email || member.phone ? "" : "No email or mobile is saved for this member, so choose the recipient when the email or WhatsApp opens.";
    prepareWaBanner();
    $("#send-dialog").showModal();
  }
  $("#send-language").addEventListener("change", refreshSendMessage);
  $("#send-message-type").addEventListener("change", refreshSendMessage);
  $("#send-link-copy").addEventListener("click", () => copyText(sendMessage, $("#send-link-status"), "Message with the link copied."));

  // GS-15: invite a new member by WhatsApp with the registration link.
  const waDialog = $("#wa-dialog");
  let waMessageEdited = false;
  function waLink() {
    const params = new URLSearchParams();
    const first = $("#wa-first").value.trim();
    const last = $("#wa-last").value.trim();
    if (first) params.set("firstName", first);
    if (last) params.set("lastName", last);
    const query = params.toString();
    return query ? `${FORM_URL}?${query}` : FORM_URL;
  }
  function waDefaultMessage() {
    return $("#wa-message-type").value === "admission" ? admissionNotice($("#wa-language").value) : membershipMessage($("#wa-first").value.trim(), waLink(), $("#wa-language").value);
  }
  function refreshWaMessage() {
    if (!waMessageEdited) $("#wa-message").value = waDefaultMessage();
  }
  function refreshContactPicker() {
    const supported = window.isSecureContext && typeof navigator.contacts?.select === "function";
    $("#wa-contact-picker").disabled = !supported;
    $("#wa-contacts-help").textContent = supported
      ? "Choose one contact to fill in their name and number. Only the contact you select is shared with this page."
      : "This browser cannot open your phone contacts. Try Chrome on Android, type a number, or use Choose contact in WhatsApp.";
    $("#wa-contact-numbers-label").hidden = true;
    $("#wa-contact-numbers").replaceChildren();
  }
  $("#wa-contact-picker").addEventListener("click", async () => {
    const button = $("#wa-contact-picker");
    const help = $("#wa-contacts-help");
    if (!window.isSecureContext || typeof navigator.contacts?.select !== "function") return;
    button.disabled = true;
    try {
      // Call directly from the click: the system picker requires user activation.
      const [contact] = await navigator.contacts.select(["name", "tel"], { multiple: false });
      if (!contact) return;
      const names = (contact.name || []).filter(value => typeof value === "string" && value.trim());
      const name = (names[0] || "").trim().split(/\s+/);
      if (names.length) {
        $("#wa-first").value = name.shift().slice(0, 80);
        $("#wa-last").value = name.join(" ").slice(0, 80);
      }
      const numbers = [...new Set((contact.tel || []).filter(value => typeof value === "string").map(value => value.trim()).filter(value => /[0-9]/.test(value)))];
      const chooser = $("#wa-contact-numbers");
      chooser.replaceChildren();
      $("#wa-phone").value = "";
      $("#wa-contact-numbers-label").hidden = numbers.length < 2;
      if (numbers.length === 1) $("#wa-phone").value = numbers[0].slice(0, 30);
      if (numbers.length > 1) chooser.replaceChildren(new Option("Choose a number…", ""), ...numbers.map(number => new Option(number, number)));
      help.textContent = numbers.length > 1 ? "This contact has several numbers. Choose the number they use for WhatsApp."
        : numbers.length ? "Contact selected. Check the name and number, then open WhatsApp to send the invitation."
        : "No number was shared for this contact. Type a mobile number or choose the recipient in WhatsApp.";
      $("#wa-error").hidden = true;
      refreshWaMessage();
    } catch (error) {
      if (error?.name !== "AbortError") help.textContent = "Contacts could not be opened. You can type the number or choose the contact in WhatsApp.";
    } finally { button.disabled = false; }
  });
  $("#wa-contact-numbers").addEventListener("change", () => {
    $("#wa-phone").value = $("#wa-contact-numbers").value.slice(0, 30);
    $("#wa-error").hidden = true;
  });
  $("#wa-choose-recipient").addEventListener("click", () => {
    const message = $("#wa-message").value.trim() || waDefaultMessage();
    openBusinessWhatsapp("", message);
    $("#wa-status").textContent = "Choose the brother in WhatsApp, review the invitation and press Send there.";
  });
  $("#wa-invite-button").addEventListener("click", () => {
    const language = $("#wa-language").value;
    const messageType = $("#wa-message-type").value;
    $("#wa-form").reset();
    $("#wa-message-type").value = messageType;
    $("#wa-language").value = language;
    waMessageEdited = false;
    $("#wa-error").hidden = true;
    $("#wa-status").textContent = "";
    refreshWaMessage();
    refreshContactPicker();
    prepareWaBanner();
    waDialog.showModal();
    $("#wa-first").focus();
  });
  ["#wa-first", "#wa-last"].forEach((selector) => $(selector).addEventListener("input", refreshWaMessage));
  $("#wa-language").addEventListener("change", () => {
    waMessageEdited = false;
    $("#wa-message").lang = $("#wa-language").value;
    $("#wa-status").textContent = "";
    refreshWaMessage();
  });
  $("#wa-message-type").addEventListener("change", () => {
    waMessageEdited = false;
    $("#wa-status").textContent = "";
    refreshWaMessage();
  });
  $("#wa-message").addEventListener("input", () => { waMessageEdited = true; });
  $("#wa-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const raw = $("#wa-phone").value.trim();
    const number = whatsappNumber(raw);
    const error = $("#wa-error");
    if (raw && (number.length < 8 || number.length > 15)) {
      error.textContent = "Please check the mobile number. Write it with the country code, e.g. +44 7700 900123.";
      error.hidden = false;
      $("#wa-phone").focus();
      return;
    }
    error.hidden = true;
    const message = $("#wa-message").value.trim() || waDefaultMessage();
    openBusinessWhatsapp(number, message);
    $("#wa-status").textContent = number ? `WhatsApp opened for +${number}. Press Send there.` : "WhatsApp opened. Choose the contact and press Send there.";
  });
  $("#wa-copy").addEventListener("click", () => copyText($("#wa-message").value.trim() || waDefaultMessage(), $("#wa-status"), "Message with the link copied."));
  $$("[data-close-wa]").forEach((button) => button.addEventListener("click", () => waDialog.close()));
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

  $("#export-excel-button").addEventListener("click", () => {
    if (!db?.members.length) return;
    try {
      const members = [...db.members].sort((a, b) => (Number(a.registry) || 0) - (Number(b.registry) || 0));
      const data = SaintPatrickMembers.workbook(members);
      const blob = new Blob([data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const today = new Date();
      const date = [today.getFullYear(), String(today.getMonth()+1).padStart(2,"0"), String(today.getDate()).padStart(2,"0")].join("-");
      link.href = url;
      link.download = "Saint-Patrick-Members-" + date + ".xlsx";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      showToast("All " + members.length + " members exported to Excel.");
    } catch (error) {
      showToast("Excel export failed: " + (error.message || "please try again"));
    }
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
      row.innerHTML = `<td><input type="checkbox" aria-label="Select ${escapeHtml(tableMemberName(member))}" data-select-member="${escapeHtml(member.id)}" ${selected.has(member.id) ? "checked" : ""}></td>
        <td><span class="registry-chip">${escapeHtml(member.registry)}</span></td>
        <td class="member-cell"><strong>${escapeHtml(tableMemberName(member))}${member.viaForm ? `<span class="form-star" title="Registered by the member with the QR code form${member.formReceivedAt ? ` on ${escapeHtml(formatDate(member.formReceivedAt.slice(0, 10)))}` : ""}" aria-label="Registered with the QR code form">★</span>` : ""}</strong><small>${escapeHtml(member.email || "")}</small></td>
        <td>${escapeHtml(member.lodge)}</td><td>${escapeHtml(member.grandLodge)}</td><td>${escapeHtml([member.city, member.country].filter(Boolean).join(", "))}</td>
        <td>${escapeHtml(formatDate(member.initiationDate))}</td><td class="office-lines">${member.lodgeOffice ? `${escapeHtml(member.lodgeOffice)}${member.lodgeOfficeDate ? ` · ${escapeHtml(member.lodgeOfficeDate.slice(0, 4))}` : ""}` : "—"}<br>${member.grandLodgeOffice ? `${escapeHtml(member.grandLodgeOffice)}${member.grandLodgeOfficeDate ? ` · ${escapeHtml(member.grandLodgeOfficeDate.slice(0, 4))}` : ""}` : ""}${isGrandMaster(member) ? `<br><span class="gm-badge">${escapeHtml((member.grandMasterTitle || "Grand Master").toUpperCase())}</span> ${escapeHtml(member.grandMasterBody)} · from ${escapeHtml(member.grandMasterYear)}` : ""}</td>
        <td><div class="row-actions"><button class="icon-button" type="button" title="Edit member" aria-label="Edit ${escapeHtml(tableMemberName(member))}" data-edit="${escapeHtml(member.id)}">✎</button><button class="icon-button" type="button" title="Send the member form" aria-label="Send the member form to ${escapeHtml(tableMemberName(member))}" data-send="${escapeHtml(member.id)}">✉</button><button class="icon-button danger" type="button" title="Delete member" aria-label="Delete ${escapeHtml(tableMemberName(member))}" data-delete="${escapeHtml(member.id)}">×</button></div></td>`;
      body.append(row);
    }
    $("#empty-state").hidden = list.length > 0;
    $("#table-summary").textContent = `Showing ${list.length} of ${db.members.length} members`;
    $("#member-count").textContent = String(db.members.length);
    $("#export-excel-button").disabled = db.members.length === 0;
    const allVisibleSelected = list.length > 0 && list.every((member) => selected.has(member.id));
    $("#select-visible").checked = allVisibleSelected;
    updateSelectionControls();
    refreshDatalists();
    refreshLodgeOfficers();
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
    $("#pdf-certificates").disabled = selected.size === 0;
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
    if (name === "officers") refreshLodgeOfficers();
    if (name === "certificates") refreshCertificatePreview();
    if (name === "builder") renderBuilderPreview();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  $$(".tab").forEach((tab) => tab.addEventListener("click", () => openView(tab.dataset.view)));
  $$("[data-open-lodge-officers]").forEach(link => link.addEventListener("click", event => {
    event.preventDefault();
    location.hash = "officers";
    if (db) openView("officers");
    else {
      $("#officers-unlock-note").textContent = "Enter your existing register passphrase above. The Lodge officers page will open after unlocking. / Πληκτρολογήστε τον κωδικό του μητρώου. Μετά το άνοιγμα θα εμφανιστούν οι Αξιωματικοί Στοών.";
      vaultPass.focus();
    }
  }));
  window.addEventListener("hashchange", () => {
    if (db && location.hash === "#officers") openView("officers");
  });


  const SCALE_KEYS = ["textScale", "leftEmblemScale", "rightEmblemScale", "watermarkScale", "sealScale", "leftSignatureScale", "rightSignatureScale"];
  const scaleOf = (settings, key) => (Number(settings[key]) || 100) / 100;

  function showScaleOutputs(settings) {
    for (const key of SCALE_KEYS) {
      const output = $(`[data-scale-output="${key}"]`);
      if (output) output.value = `${Number(settings[key]) || 100}%`;
    }
    for (const key of ["sealX", "sealY"]) {
      const output = $(`[data-mm-output="${key}"]`);
      if (output) output.value = `${Number(settings[key]) || 0} mm`;
    }
  }

  function currentSettingsFromForm() {
    const values = Object.fromEntries(new FormData(builderForm).entries());
    return {
      ...db.settings, ...values,
      nameSize: Number(values.nameSize || defaults.nameSize),
      ...Object.fromEntries(SCALE_KEYS.map((key) => [key, Number(values[key] || defaults[key])])),
      closingBold: builderForm.elements.closingBold.checked,
      sealRound: builderForm.elements.sealRound.checked,
      sealDouble: builderForm.elements.sealDouble.checked,
      sealX: Number(values.sealX) || 0,
      sealY: Number(values.sealY) || 0,
      images: { ...db.settings.images },
      extraImages: db.settings.extraImages || [],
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
    return `<article class="certificate-sheet" style="--cert-accent:${escapeHtml(settings.accent)};--member-name-size:${Number(settings.nameSize) || 34}pt;--text-scale:${scaleOf(settings, "textScale")};--head-scale:${Math.max(scaleOf(settings, "leftEmblemScale"), scaleOf(settings, "rightEmblemScale"))};--seal-scale:${scaleOf(settings, "sealScale")};--wm-scale:${scaleOf(settings, "watermarkScale")};--seal-x:${Number(settings.sealX) || 0}mm;--seal-y:${Number(settings.sealY) || 0}mm">
      <img class="cert-watermark" src="${escapeHtml(imageFor("watermark", settings))}" alt="">
      <header class="cert-head"><img src="${escapeHtml(imageFor("leftEmblem", settings))}" style="--img-scale:${scaleOf(settings, "leftEmblemScale")}" alt=""><h2>${escapeHtml(settings.heading)}</h2><img src="${escapeHtml(imageFor("rightEmblem", settings))}" style="--img-scale:${scaleOf(settings, "rightEmblemScale")}" alt=""></header>
      <div><p class="cert-address">${escapeHtml(settings.salutation)}</p><p class="cert-opening">${opening}</p></div>
      <div class="cert-body"><p>${admission}</p><p class="cert-member-name" style="${nameStyle(nameFontFor(member))}">${escapeHtml(memberName)}</p><p>of <strong class="cert-lodge">${escapeHtml(lodge)}</strong></p><p>Given on ${escapeHtml(date)}, Anno Domini.</p><p class="cert-closing${settings.closingBold ? " bold" : ""}">${closing.replace(/\{registry\}/g, escapeHtml(registry))}</p></div>
      <footer class="cert-footer"><div class="cert-signatory"><img src="${escapeHtml(imageFor("leftSignature", settings))}" style="--img-scale:${scaleOf(settings, "leftSignatureScale")}" alt=""><strong>${escapeHtml(settings.leftName)}</strong><span>${escapeHtml(settings.leftOffice)}</span></div><img class="cert-seal${settings.sealRound ? " round" : ""}" src="${escapeHtml(imageFor("seal", settings))}" alt="Order seal" draggable="false">${settings.sealDouble ? `<img class="cert-seal cert-seal-mirror${settings.sealRound ? " round" : ""}" src="${escapeHtml(imageFor("seal", settings))}" alt="" draggable="false">` : ""}<div class="cert-signatory"><img src="${escapeHtml(imageFor("rightSignature", settings))}" style="--img-scale:${scaleOf(settings, "rightSignatureScale")}" alt=""><strong>${escapeHtml(settings.rightName)}</strong><span>${escapeHtml(settings.rightOffice)}</span></div></footer>
      ${(settings.extraImages || []).map((item) => `<img class="cert-extra${item.round ? " round" : ""}" data-extra="${escapeHtml(item.id)}" src="${escapeHtml(item.src)}" alt="" draggable="false" style="left:${Number(item.x)}%;top:${Number(item.y)}%;width:${Number(item.size)}mm;${item.round ? `height:${Number(item.size)}mm;` : ""}">`).join("")}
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

  // Emblems keep their true shape in every view, print and PDF: the box takes the image's own
  // proportions, and "Cut as a circle" is used only for (almost) square images, so a design
  // that is not round, such as two circles side by side, is never cropped.
  function lockEmblem(img) {
    const apply = () => {
      if (!img.naturalWidth || !img.naturalHeight) return;
      const ratio = aspectOf(img);
      img.style.aspectRatio = String(ratio);
      if (img.classList.contains("round") && Math.abs(ratio - 1) > 0.08) {
        img.classList.remove("round");
        img.classList.add("round-skipped");
        if (img.classList.contains("cert-extra")) img.style.height = "auto";
        const note = img.closest("#builder-preview") && $("#round-note");
        if (note) note.hidden = false;
      }
    };
    if (img.complete) apply(); else img.addEventListener("load", apply, { once: true });
  }
  function lockEmblems(root) {
    root.querySelectorAll(".cert-head img, .cert-seal, .cert-extra").forEach(lockEmblem);
  }

  function fitPaperPreviews() {
    $$(".paper-preview").forEach((box) => {
      lockEmblems(box);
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

  let previewMemberId = null;
  function renderNameFontRows(members) {
    $("#name-font-panel").hidden = members.length === 0;
    const rows = $("#name-font-rows");
    rows.replaceChildren(...members.map((member) => {
      const row = document.createElement("div");
      row.className = `name-font-row${member.id === previewMemberId ? " previewing" : ""}`;
      row.innerHTML = `<button class="link" type="button" data-preview-member="${escapeHtml(member.id)}">${escapeHtml(fullName(member))}<small>${escapeHtml(member.registry)}${isGrandMaster(member) ? ` · ${escapeHtml(member.grandMasterTitle || "Grand Master")}, ${escapeHtml(member.grandMasterBody)}, from ${escapeHtml(member.grandMasterYear)}` : ""} · click to preview</small></button><select aria-label="Name font for ${escapeHtml(fullName(member))}" data-font-member="${escapeHtml(member.id)}"></select><button class="icon-button" type="button" title="Edit member" aria-label="Edit ${escapeHtml(fullName(member))}" data-font-edit="${escapeHtml(member.id)}">✎</button>`;
      nameFontOptions($("select", row), member);
      return row;
    }));
  }
  $("#name-font-rows").addEventListener("click", (event) => {
    const previewButton = event.target.closest("[data-preview-member]");
    const editButton = event.target.closest("[data-font-edit]");
    if (previewButton) { previewMemberId = previewButton.dataset.previewMember; refreshCertificatePreview(); }
    if (editButton) {
      clearMemberForm(db.members.find((entry) => entry.id === editButton.dataset.fontEdit));
      memberDialog.showModal();
    }
  });
  $("#name-font-rows").addEventListener("change", async (event) => {
    const select = event.target.closest("[data-font-member]");
    if (!select) return;
    const member = db.members.find((entry) => entry.id === select.dataset.fontMember);
    if (!member) return;
    member.nameFont = select.value;
    previewMemberId = member.id;
    await saveState();
    refreshCertificatePreview();
    showToast(`Name font for ${fullName(member)}: ${nameFontFor(member).label.replace(" (default)", "")}.`);
  });

  function refreshCertificatePreview() {
    if (!db) return;
    clearPdf();
    const members = db.members.filter((member) => selected.has(member.id));
    $("#certificate-selection-label").textContent = members.length ? members.map((member) => `${fullName(member)} · ${member.registry}`).join("; ") : "No members selected";
    if (!members.some((member) => member.id === previewMemberId)) previewMemberId = members[0]?.id || null;
    renderNameFontRows(members);
    const preview = $("#certificate-preview");
    preview.innerHTML = members.length
      ? paperPreview(certificateMarkup(members.find((member) => member.id === previewMemberId)))
      : '<div class="panel empty-state"><span class="empty-icon">☘</span><h3>Select members from the members list</h3><p class="muted">The selected certificate will be previewed here.</p><button id="back-to-members" class="button secondary" type="button">Choose members</button></div>';
    $("#back-to-members")?.addEventListener("click", () => openView("members"));
    fitPaperPreviews();
  }

  $("#print-certificates").addEventListener("click", async () => {
    const members = db.members.filter((member) => selected.has(member.id));
    if (!members.length) return;
    // The name fonts are fetched before printing, so every page shows the chosen font.
    try {
      await Promise.all([...new Set(members.map((member) => nameFontFor(member)))].map((font) => document.fonts.load(`700 40px ${font.family}`, fullName(members[0]))));
    } catch { /* print with what is loaded */ }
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
      lockEmblems(page);
      $(".certificate-sheet", page).style.setProperty("--text-scale", String(textScale));
      return page;
    }));
    measure.remove();
    await waitForImages(root);
    lockEmblems(root);
    window.print();
  });

  // ---- PDF Certificate: one PDF, one certificate per page, made in this browser ----
  const PDF_LIBS = ["./assets/vendor/html2canvas-1.4.1.min.js", "./assets/vendor/jspdf-2.5.1.umd.min.js"];
  // var, not let: clearPdf() may run before this line is reached.
  var pdfFile = null;
  var pdfUrl = "";
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error("The PDF tools could not be loaded. Check the internet connection and try again."));
      document.head.append(script);
    });
  }
  async function loadPdfLibs() {
    if (!window.html2canvas) await loadScript(PDF_LIBS[0]);
    if (!window.jspdf) await loadScript(PDF_LIBS[1]);
  }
  function clearPdf() {
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = "";
    pdfFile = null;
    const panel = $("#pdf-panel");
    if (panel) panel.hidden = true;
  }
  // 12001 and 12002 -> "12001till12002.pdf"; one member -> "12001.pdf".
  function pdfFileName() {
    return "Patrick Certificate.pdf";
  }
  // html2canvas does not draw object-fit, and it sizes SVG images without a set size
  // wrongly. So each image is first drawn here at its exact size and shape, and that
  // picture replaces it in the same place. The outer gold frame line is added too.
  function aspectOf(img) {
    if (img.naturalWidth && img.naturalHeight && !/\.svg(\?|$)|^data:image\/svg/i.test(img.currentSrc || img.src)) return img.naturalWidth / img.naturalHeight;
    const probe = new Image();
    probe.src = img.currentSrc || img.src;
    probe.style.cssText = "position:absolute;left:-9999px;top:0;width:1000px;height:auto";
    document.body.append(probe);
    const ratio = probe.offsetHeight ? 1000 / probe.offsetHeight : (img.naturalWidth / img.naturalHeight || 1);
    probe.remove();
    return ratio;
  }
  async function prepareSheetForCanvas(sheet, scale) {
    const base = sheet.getBoundingClientRect();
    for (const img of [...sheet.querySelectorAll("img")]) {
      const box = img.getBoundingClientRect();
      if (!box.width || !box.height || !img.complete) continue;
      const style = getComputedStyle(img);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(box.width * scale));
      canvas.height = Math.max(1, Math.round(box.height * scale));
      const context = canvas.getContext("2d");
      const ratio = aspectOf(img);
      const boxRatio = canvas.width / canvas.height;
      let width = canvas.width, height = canvas.height;
      if (style.objectFit !== "fill") {
        const cover = style.objectFit === "cover";
        if ((ratio > boxRatio) !== cover) height = width / ratio; else width = height * ratio;
      }
      if (parseFloat(style.borderRadius) > 0) {
        context.beginPath();
        context.ellipse(canvas.width / 2, canvas.height / 2, canvas.width / 2, canvas.height / 2, 0, 0, Math.PI * 2);
        context.clip();
      }
      try {
        await img.decode?.().catch(() => {});
        context.drawImage(img, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
      } catch { continue; }
      const copy = new Image();
      copy.src = canvas.toDataURL("image/png");
      await copy.decode?.().catch(() => {});
      copy.style.cssText = `position:absolute;left:${box.left - base.left}px;top:${box.top - base.top}px;width:${box.width}px;height:${box.height}px;max-width:none;max-height:none;margin:0;transform:none;object-fit:fill;border-radius:0;opacity:${style.opacity};z-index:${style.zIndex === "auto" ? 0 : style.zIndex}`;
      img.style.visibility = "hidden";
      sheet.append(copy);
    }
    const frame = document.createElement("div");
    frame.style.cssText = "position:absolute;inset:5.6mm;border:.2mm solid #c9ab5d;pointer-events:none;z-index:0";
    sheet.append(frame);
  }
  const waitForImages = (root) => Promise.all([...root.querySelectorAll("img")].map((img) => (img.complete ? Promise.resolve() : new Promise((resolve) => { img.onload = img.onerror = resolve; }))));

  $("#pdf-certificates").addEventListener("click", async () => {
    const members = db.members.filter((member) => selected.has(member.id))
      .sort((a, b) => (Number(a.registry) - Number(b.registry)) || String(a.registry).localeCompare(String(b.registry)));
    if (!members.length) return;
    clearPdf();
    const progress = $("#pdf-progress");
    const progressText = $("#pdf-progress-text");
    progress.hidden = false;
    progressText.textContent = "Preparing…";
    const stage = document.createElement("div");
    stage.className = "pdf-stage";
    document.body.append(stage);
    try {
      await loadPdfLibs();
      try {
        await Promise.all([...new Set(members.map((member) => nameFontFor(member)))].map((font) => document.fonts.load(`700 40px ${font.family}`, fullName(members[0]))));
        await document.fonts.ready;
      } catch { /* use the fonts that are loaded */ }
      const pdf = new window.jspdf.jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
      for (const [index, member] of members.entries()) {
        progressText.textContent = `Certificate ${index + 1} of ${members.length}: ${fullName(member)}`;
        stage.innerHTML = paperPreview(certificateMarkup(member));
        const sheet = $(".certificate-sheet", stage);
        await waitForImages(stage);
        lockEmblems(stage);
        autoFitSheet(sheet);
        await prepareSheetForCanvas(sheet, 2.5);
        const canvas = await window.html2canvas(sheet, { scale: 2.5, backgroundColor: "#fffdf7", useCORS: true, logging: false, windowWidth: 1400, windowHeight: 1000, scrollX: 0, scrollY: 0 });
        if (index > 0) pdf.addPage("a4", "landscape");
        pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, 297, 210, undefined, "FAST");
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      const name = pdfFileName(members);
      pdf.setProperties({ title: `Certificates ${name.replace(/\.pdf$/, "")}`, subject: "Masonic Order of Saint Patrick", creator: "Grand Secretary" });
      const blob = pdf.output("blob");
      pdfFile = new File([blob], name, { type: "application/pdf" });
      pdfUrl = URL.createObjectURL(blob);
      $("#pdf-name").textContent = name;
      $("#pdf-info").textContent = `${members.length} ${members.length === 1 ? "page" : "pages"} · ${(blob.size / 1048576).toFixed(1)} MB · ${members.map((member) => member.registry).join(", ")}`;
      $("#pdf-download").href = pdfUrl;
      $("#pdf-download").download = name;
      $("#pdf-share").hidden = !canSharePdf();
      $("#pdf-status").textContent = canSharePdf()
        ? "Ready. Download it, or press Share to send it with WhatsApp, Gmail or Google Drive."
        : "Ready. Download it to this device. WhatsApp, Gmail and Email open with a message; attach the downloaded PDF there.";
      $("#pdf-panel").hidden = false;
      $("#pdf-panel").scrollIntoView({ block: "nearest", behavior: "smooth" });
      showToast(`${name} is ready.`);
    } catch (error) {
      alert(error.message || "The PDF could not be made.");
    } finally {
      stage.remove();
      progress.hidden = true;
    }
  });
  function canSharePdf() {
    try { return Boolean(pdfFile && navigator.canShare && navigator.canShare({ files: [pdfFile] })); } catch { return false; }
  }
  async function sharePdf() {
    try {
      await navigator.share({ files: [pdfFile], title: pdfFile.name, text: `Certificates ${pdfFile.name}` });
      $("#pdf-status").textContent = "Shared.";
      return true;
    } catch (error) {
      if (error?.name === "AbortError") return true;
      return false;
    }
  }
  function downloadPdf() {
    const link = document.createElement("a");
    link.href = pdfUrl;
    link.download = pdfFile.name;
    document.body.append(link);
    link.click();
    link.remove();
  }
  const pdfText = () => `Please find attached the certificates ${pdfFile.name.replace(/\.pdf$/, "")} of the Grand Lodge of the Masonic Order of Saint Patrick.`;
  $("#pdf-share").addEventListener("click", () => { if (pdfFile) sharePdf(); });
  // On phones the system share sheet attaches the file itself; elsewhere the PDF is
  // downloaded and the app opens with a message, so it can be attached there.
  async function sendPdfWith(app) {
    if (!pdfFile) return;
    if (app !== "whatsapp" && canSharePdf() && await sharePdf()) return;
    downloadPdf();
    const subject = encodeURIComponent(`Certificates ${pdfFile.name.replace(/\.pdf$/, "")}`);
    const body = encodeURIComponent(pdfText());
    const urls = {
      whatsapp: businessWhatsappUrl("", pdfText()),
      gmail: `https://mail.google.com/mail/?view=cm&fs=1&su=${subject}&body=${body}`,
      email: `mailto:?subject=${subject}&body=${body}`,
    };
    if (app === "whatsapp") openBusinessWhatsapp("", pdfText());
    else if (app === "email") location.href = urls.email;
    else window.open(urls[app], "_blank", "noopener");
    $("#pdf-status").textContent = `${pdfFile.name} was saved in Downloads. Attach it in ${app === "whatsapp" ? "WhatsApp with 📎" : app === "gmail" ? "Gmail with the paper clip" : "the email"} and send.`;
  }
  $("#pdf-whatsapp").addEventListener("click", () => sendPdfWith("whatsapp"));
  $("#pdf-gmail").addEventListener("click", () => sendPdfWith("gmail"));
  $("#pdf-email").addEventListener("click", () => sendPdfWith("email"));

  function hydrateBuilder() {
    for (const [key, value] of Object.entries(db.settings)) {
      const input = builderForm.elements.namedItem(key);
      if (input?.type === "checkbox") input.checked = Boolean(value);
      else if (input && typeof value !== "object") input.value = value;
    }
    renderExtraList();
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
    const roundNote = $("#round-note");
    if (roundNote) roundNote.hidden = true;
    $("#builder-preview").innerHTML = paperPreview(certificateMarkup({ firstName: "Sample", lastName: "Sir Knight", registry: "12001", lodge: "Athenian Shamrock Lodge", initiationDate: "2026-12-19" }, settings, true));
    fitPaperPreviews();
    $("#name-size-output").value = `${settings.nameSize} pt`;
    showScaleOutputs(settings);
  }


  // ---- Added images (for example a wax seal), moved and sized on the certificate ----
  const WAX_SEAL = "./assets/green-wax-seal.webp";
  const extraList = $("#extra-images");
  const extraFields = {
    size: { label: "Size of the circle", min: 10, max: 150, step: 1, unit: " mm" },
    x: { label: "Left / right", min: 0, max: 100, step: 0.5, unit: "%" },
    y: { label: "Up / down", min: 0, max: 100, step: 0.5, unit: "%" },
  };

  function renderExtraList() {
    const items = db?.settings.extraImages || [];
    extraList.innerHTML = items.map((item, index) => `
      <div class="extra-image" data-extra-id="${escapeHtml(item.id)}">
        <img src="${escapeHtml(item.src)}" alt="">
        <div class="extra-controls">
          <div class="extra-head"><span>Image ${index + 1}</span><button class="button ghost" type="button" data-extra-remove>Remove</button></div>
          ${Object.entries(extraFields).map(([field, spec]) => `<label class="image-size">${spec.label}<input type="range" data-extra-field="${field}" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${Number(item[field])}"><output>${Number(item[field])}${spec.unit}</output></label>`).join("")}
          <label class="check-option"><input type="checkbox" data-extra-field="round"${item.round ? " checked" : ""}> Cut as a circle</label>
        </div>
      </div>`).join("");
  }

  function extraById(id) {
    return (db.settings.extraImages || []).find((item) => item.id === id);
  }

  extraList.addEventListener("input", (event) => {
    const input = event.target.closest("[data-extra-field]");
    if (!input) return;
    const item = extraById(input.closest("[data-extra-id]").dataset.extraId);
    if (!item) return;
    const field = input.dataset.extraField;
    if (field === "round") item.round = input.checked;
    else {
      item[field] = Number(input.value);
      input.nextElementSibling.value = `${item[field]}${extraFields[field].unit}`;
    }
  });
  extraList.addEventListener("change", () => saveState());
  extraList.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-extra-remove]");
    if (!button) return;
    const id = button.closest("[data-extra-id]").dataset.extraId;
    db.settings.extraImages = (db.settings.extraImages || []).filter((item) => item.id !== id);
    await saveState();
    renderExtraList();
    renderBuilderPreview();
    refreshCertificatePreview();
    showToast("Image removed from the certificate.");
  });

  async function addExtraImage(src) {
    db.settings.extraImages = [...(db.settings.extraImages || []), { id: crypto.randomUUID(), src, size: 40, x: 50, y: 50, round: true }];
    try {
      await saveState();
    } catch {
      db.settings.extraImages.pop();
      return showToast("The image is too large for this browser's local storage.");
    }
    renderExtraList();
    renderBuilderPreview();
    refreshCertificatePreview();
    showToast("Image added. Drag it on the preview or use the sliders to place it.");
  }

  $("#add-wax-seal").addEventListener("click", () => addExtraImage(WAX_SEAL));
  $("[data-add-image]").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      await addExtraImage(await imageFileToDataUrl(file));
    } catch (error) {
      showToast(error.message || "Image could not be loaded.");
    }
  });

  async function imageFileToDataUrl(file) {
    if (!file.type.startsWith("image/")) throw new Error("Choose an image file.");
    if (file.size > 8 * 1024 * 1024) throw new Error("Choose an image smaller than 8 MB.");
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", .88));
    if (!blob) throw new Error("The image could not be processed.");
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("The image could not be read."));
      reader.readAsDataURL(blob);
    });
  }

  // Drag an added image or the double emblem on the builder preview. The two
  // emblems move together, mirrored: left/right is reversed for the mirror one.
  const builderPreview = $("#builder-preview");
  builderPreview.addEventListener("dragstart", (event) => event.preventDefault());
  builderPreview.addEventListener("pointerdown", (event) => {
    const target = event.target.closest(".cert-extra, .cert-seal");
    const sheet = target?.closest(".certificate-sheet");
    if (!target || !sheet) return;
    event.preventDefault();
    const rect = sheet.getBoundingClientRect();
    const isSeal = target.classList.contains("cert-seal");
    const mirror = target.classList.contains("cert-seal-mirror") ? -1 : 1;
    const item = isSeal ? null : extraById(target.dataset.extra);
    const startX = event.clientX;
    const startY = event.clientY;
    const sealStart = { x: Number(builderForm.elements.sealX.value) || 0, y: Number(builderForm.elements.sealY.value) || 0 };
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    target.setPointerCapture(event.pointerId);
    const move = (moveEvent) => {
      if (isSeal) {
        const x = clamp(Math.round(sealStart.x + mirror * (moveEvent.clientX - startX) / rect.width * 297), -130, 130);
        const y = clamp(Math.round(sealStart.y + (moveEvent.clientY - startY) / rect.height * 210), -170, 10);
        builderForm.elements.sealX.value = x;
        builderForm.elements.sealY.value = y;
        sheet.style.setProperty("--seal-x", `${x}mm`);
        sheet.style.setProperty("--seal-y", `${y}mm`);
        showScaleOutputs(currentSettingsFromForm());
      } else if (item) {
        item.x = clamp(Math.round((moveEvent.clientX - rect.left) / rect.width * 200) / 2, 0, 100);
        item.y = clamp(Math.round((moveEvent.clientY - rect.top) / rect.height * 200) / 2, 0, 100);
        target.style.left = `${item.x}%`;
        target.style.top = `${item.y}%`;
      }
    };
    const stop = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", stop);
      target.removeEventListener("pointercancel", stop);
      if (isSeal) {
        renderBuilderPreview();
        showToast("Double emblem moved. Press Save certificate design to keep it.");
      } else {
        renderExtraList();
        renderBuilderPreview();
        saveState();
      }
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", stop);
    target.addEventListener("pointercancel", stop);
  });

  builderForm.addEventListener("input", renderBuilderPreview);
  // Turning the double emblem on with both emblems in the middle spreads them apart.
  builderForm.elements.sealDouble.addEventListener("change", () => {
    if (builderForm.elements.sealDouble.checked && !Number(builderForm.elements.sealX.value)) builderForm.elements.sealX.value = defaults.sealX;
    renderBuilderPreview();
    showScaleOutputs(currentSettingsFromForm());
  });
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

document.querySelectorAll(".page-back").forEach((btn) => btn.addEventListener("click", () => {
  const ref = document.referrer;
  if (history.length > 1 && ref && new URL(ref).origin === location.origin) history.back();
  else location.href = "./index.html";
}));




