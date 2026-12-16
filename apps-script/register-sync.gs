/**
 * Online register for the Grand Secretary page of the Order of Saint Patrick.
 *
 * Paste this whole file into the Google Sheet: Extensions > Apps Script,
 * replace everything in Code.gs, save, then Deploy > New deployment >
 * Web app, Execute as: Me, Who has access: Anyone. Copy the Web app URL
 * into "Online sync" on the Grand Secretary page.
 *
 * The register arrives already encrypted with the Grand Secretary's
 * passphrase. This script only stores it; it cannot read the members.
 *
 * Members who fill in the member form (QR code) send their details here,
 * encrypted with the register's form key, so only the Grand Secretary's
 * register can read them. They wait in "Form submissions" until the
 * register takes them in.
 *
 * After pasting a newer version of this file: Deploy > Manage deployments >
 * edit (pencil) > Version: New version > Deploy. The address stays the same.
 */

var DATA_SHEET = "Encrypted register";
var LOG_SHEET = "Sync log";
var CHUNK = 40000; // a Google Sheets cell holds at most 50,000 characters
var FORM_SHEET = "Form submissions";
var MAX_PENDING = 500;
var SCRIPT_VERSION = 2;

function doGet(e) {
  var action = e && e.parameter && e.parameter.action;
  if (action === "formkey") {
    var key = PropertiesService.getScriptProperties().getProperty("formKey");
    return json_({ ok: true, scriptVersion: SCRIPT_VERSION, formKey: key ? JSON.parse(key) : null });
  }
  if (action === "submissions") {
    return json_({ ok: true, scriptVersion: SCRIPT_VERSION, submissions: readSubmissions_() });
  }
  var state = readState_();
  if (e && e.parameter && e.parameter.meta) {
    return json_({ ok: true, version: state.version, updatedAt: state.updatedAt });
  }
  return json_({ ok: true, version: state.version, updatedAt: state.updatedAt, record: state.record });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var body = JSON.parse(e.postData.contents);
    var props = PropertiesService.getScriptProperties();
    var version = Number(props.getProperty("version") || 0);
    var tokenHash = props.getProperty("tokenHash");
    var hash = hash_(String(body.token || ""));
    if (body.action === "submit") return submit_(body);
    if (body.action === "setFormKey" || body.action === "ack") {
      if (!tokenHash || tokenHash !== hash) return json_({ ok: false, forbidden: true, error: "Only the Grand Secretary register can do this." });
      if (body.action === "setFormKey") {
        if (!body.formKey || !body.formKey.kid || !body.formKey.jwk) return json_({ ok: false, error: "Missing form key." });
        props.setProperty("formKey", JSON.stringify({ kid: String(body.formKey.kid), jwk: body.formKey.jwk }));
        return json_({ ok: true });
      }
      return json_({ ok: true, removed: removeSubmissions_(body.ids || []) });
    }
    if (body.action !== "save") return json_({ ok: false, error: "Unknown action." });
    // Only a register opened with the same passphrase may replace the online one.
    if (tokenHash && tokenHash !== hash) return json_({ ok: false, forbidden: true, error: "The online register was saved with a different passphrase." });
    // The page must have the newest online version before it saves over it.
    if (Number(body.baseVersion || 0) !== version) return json_({ ok: false, conflict: true, version: version });
    var record = body.record;
    if (!record || record.format !== "sp-grand-secretary-vault" || !record.ciphertext) return json_({ ok: false, error: "This is not an encrypted register." });
    var text = JSON.stringify(record);
    writeRecord_(text);
    version += 1;
    var updatedAt = new Date().toISOString();
    props.setProperties({ version: String(version), updatedAt: updatedAt, tokenHash: tokenHash || hash });
    logSheet_().appendRow([new Date(), version, Number(body.members) || 0, text.length, String(body.device || "").slice(0, 120)]);
    return json_({ ok: true, version: version, updatedAt: updatedAt });
  } catch (error) {
    return json_({ ok: false, error: String(error && error.message || error) });
  } finally {
    lock.releaseLock();
  }
}

// A member form arrives encrypted; it is kept until the register takes it in.
function submit_(body) {
  var payload = String(body.payload || "");
  if (!payload || payload.length > 20000) return json_({ ok: false, error: "The form could not be read." });
  var sheet = formSheet_();
  if (sheet.getLastRow() - 1 >= MAX_PENDING) return json_({ ok: false, error: "Too many forms are waiting. Please send your details to the Grand Secretary by email." });
  var id = Utilities.getUuid();
  sheet.appendRow([id, new Date().toISOString(), "#" + payload]);
  return json_({ ok: true, id: id });
}

function readSubmissions_() {
  var sheet = formSheet_();
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, 3).getValues()
    .filter(function (row) { return row[0]; })
    .map(function (row) { return { id: String(row[0]), receivedAt: String(row[1]), payload: String(row[2]).slice(1) }; });
}

function removeSubmissions_(ids) {
  var wanted = {};
  ids.forEach(function (id) { wanted[String(id)] = true; });
  var sheet = formSheet_();
  var removed = 0;
  for (var row = sheet.getLastRow(); row >= 2; row--) {
    if (wanted[String(sheet.getRange(row, 1).getValue())]) { sheet.deleteRow(row); removed++; }
  }
  return removed;
}

function formSheet_() {
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = book.getSheetByName(FORM_SHEET);
  if (!sheet) {
    sheet = book.insertSheet(FORM_SHEET);
    sheet.appendRow(["Form", "Received at", "Encrypted member details (read by the Grand Secretary page)"]);
    sheet.setFrozenRows(1);
    sheet.getRange("C:C").setNumberFormat("@");
  }
  return sheet;
}

/** Run this from the Apps Script editor only to empty the online register. */
function resetOnlineRegister() {
  PropertiesService.getScriptProperties().deleteAllProperties();
  dataSheet_().getRange("A2:A").clearContent();
}

function readState_() {
  var props = PropertiesService.getScriptProperties();
  var version = Number(props.getProperty("version") || 0);
  var record = null;
  if (version) {
    var sheet = dataSheet_();
    var last = sheet.getLastRow();
    if (last >= 2) {
      var text = sheet.getRange(2, 1, last - 1, 1).getValues().map(function (row) { return String(row[0]).slice(1); }).join("");
      record = text ? JSON.parse(text) : null;
    }
  }
  return { version: version, updatedAt: props.getProperty("updatedAt") || "", record: record };
}

function writeRecord_(text) {
  var sheet = dataSheet_();
  var rows = [];
  // Each piece starts with "#" so Google Sheets never reads it as a formula or number.
  for (var i = 0; i < text.length; i += CHUNK) rows.push(["#" + text.slice(i, i + CHUNK)]);
  var last = sheet.getLastRow();
  if (last >= 2) sheet.getRange(2, 1, last - 1, 1).clearContent();
  sheet.getRange(2, 1, rows.length, 1).setNumberFormat("@").setValues(rows);
}

function dataSheet_() {
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = book.getSheetByName(DATA_SHEET);
  if (!sheet) {
    sheet = book.insertSheet(DATA_SHEET);
    sheet.getRange("A1").setValue("Encrypted register of the Grand Secretary. Do not edit: it can only be read with the passphrase on the Grand Secretary page.");
    sheet.setColumnWidth(1, 900);
  }
  return sheet;
}

function logSheet_() {
  var book = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = book.getSheetByName(LOG_SHEET);
  if (!sheet) {
    sheet = book.insertSheet(LOG_SHEET);
    sheet.appendRow(["Saved at", "Version", "Members", "Size (characters)", "Computer"]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function hash_(value) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8));
}

function json_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
