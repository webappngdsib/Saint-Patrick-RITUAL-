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
 */

var DATA_SHEET = "Encrypted register";
var LOG_SHEET = "Sync log";
var CHUNK = 40000; // a Google Sheets cell holds at most 50,000 characters

function doGet(e) {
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
    if (body.action !== "save") return json_({ ok: false, error: "Unknown action." });
    var props = PropertiesService.getScriptProperties();
    var version = Number(props.getProperty("version") || 0);
    var tokenHash = props.getProperty("tokenHash");
    var hash = hash_(String(body.token || ""));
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
