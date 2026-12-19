(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SaintPatrickMembers = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  function properName(value) {
    return String(value || "").trim().replace(/\s+/gu, " ").replace(/\p{L}[\p{L}\p{M}]*/gu, word => {
      if (["KGC"].includes(word.toUpperCase())) return word.toUpperCase();
      // Preserve already mixed-case spellings such as McIntyre and MacDonald.
      if (word !== word.toUpperCase() && word !== word.toLowerCase() && word[0] === word[0].toUpperCase()) return word;
      const lower = word.toLocaleLowerCase();
      return lower[0].toLocaleUpperCase() + lower.slice(1);
    });
  }
  const columns = [
    ["registry", "Register number"], ["firstName", "First name"], ["lastName", "Last name"],
    ["grandLodge", "Grand Lodge"], ["email", "Email"], ["phone", "Mobile"],
    ["city", "City"], ["country", "Country of residence"], ["lodge", "Saint Patrick Lodge"],
    ["initiationDate", "Date of initiation"], ["lodgeOffice", "Lodge office"],
    ["lodgeOfficeDate", "Date appointed to Lodge office"],
    ["grandLodgeOffice", "Grand Lodge office of Saint Patrick"],
    ["grandLodgeOfficeDate", "Date appointed to Grand Lodge office of Saint Patrick"],
    ["grandMaster", "Top rank (Grand Master) in a masonic body"],
    ["grandMasterTitle", "Title of the top rank"], ["grandMasterBody", "Masonic body of the top rank"],
    ["grandMasterYear", "First year of the term"]
  ];
  const xml = value => String(value ?? "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "").slice(0, 32767)
    .replace(/[&<>"']/g, char => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&apos;"})[char]);
  const columnName = index => { let name = ""; for (index++; index; index = Math.floor((index - 1) / 26)) name = String.fromCharCode(65 + (index - 1) % 26) + name; return name; };
  function zip(files) {
    const encoder = new TextEncoder();
    const parts = [], directory = [];
    let offset = 0, centralSize = 0;
    const crc = bytes => { let sum = 0xFFFFFFFF; for (const byte of bytes) { sum ^= byte; for (let bit = 0; bit < 8; bit++) sum = (sum >>> 1) ^ ((sum & 1) ? 0xEDB88320 : 0); } return (sum ^ 0xFFFFFFFF) >>> 0; };
    const header = size => { const bytes = new Uint8Array(size); return {bytes, view:new DataView(bytes.buffer)}; };
    for (const [path, content] of Object.entries(files)) {
      const name = encoder.encode(path), data = encoder.encode(content), checksum = crc(data);
      const local = header(30), l = local.view;
      l.setUint32(0,0x04034b50,true); l.setUint16(4,20,true); l.setUint16(6,0x800,true); l.setUint16(12,33,true);
      l.setUint32(14,checksum,true); l.setUint32(18,data.length,true); l.setUint32(22,data.length,true); l.setUint16(26,name.length,true);
      const central = header(46), c = central.view;
      c.setUint32(0,0x02014b50,true); c.setUint16(4,20,true); c.setUint16(6,20,true); c.setUint16(8,0x800,true); c.setUint16(14,33,true);
      c.setUint32(16,checksum,true); c.setUint32(20,data.length,true); c.setUint32(24,data.length,true); c.setUint16(28,name.length,true); c.setUint32(42,offset,true);
      parts.push(local.bytes,name,data); directory.push(central.bytes,name);
      offset += 30 + name.length + data.length; centralSize += 46 + name.length;
    }
    const end = header(22), e = end.view, count = Object.keys(files).length;
    e.setUint32(0,0x06054b50,true); e.setUint16(8,count,true); e.setUint16(10,count,true); e.setUint32(12,centralSize,true); e.setUint32(16,offset,true);
    const output = new Uint8Array(offset + centralSize + 22); let position = 0;
    for (const part of [...parts,...directory,end.bytes]) { output.set(part,position); position += part.length; }
    return output;
  }
  function workbook(members) {
    const rows = [columns.map(([,label]) => label), ...members.map(member => columns.map(([key]) => {
      if (key === "firstName" || key === "lastName") return properName(member[key]);
      if (key === "grandMaster") return member[key] === "yes" ? "Yes" : "No";
      return member[key] || "";
    }))];
    const range = `A1:${columnName(columns.length - 1)}${rows.length}`;
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="${range}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="18" width="26" customWidth="1"/></cols><sheetData>${rows.map((row,index) => `<row r="${index+1}">${row.map((value,col) => `<c r="${columnName(col)}${index+1}" t="inlineStr" s="${index ? 0 : 1}"><is><t xml:space="preserve">${xml(value)}</t></is></c>`).join("")}</row>`).join("")}</sheetData><autoFilter ref="${range}"/></worksheet>`;
    return zip({
      "[Content_Types].xml": '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
      "_rels/.rels": '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      "xl/workbook.xml": '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Members" sheetId="1" r:id="rId1"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels": '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
      "xl/styles.xml": '<?xml version="1.0" encoding="UTF-8"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
      "xl/worksheets/sheet1.xml": sheet
    });
  }
  return {properName, workbook, columns};
});
