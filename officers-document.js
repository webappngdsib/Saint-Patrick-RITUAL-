(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.SaintPatrickOfficersDocument = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  // Only embedded images and images on this app's origin may enter the document.
  function imageUrl(value, base) {
    if (/^data:image\/(png|jpeg|webp|svg\+xml);/i.test(value || "")) return value;
    try { const url = new URL(value, base); return url.origin === new URL(base).origin && /^https?:$/.test(url.protocol) ? url.href : ""; } catch { return ""; }
  }
  function createModel(db, lodge, officers, properName, now = new Date()) {
    if (!lodge) throw new Error("Επιλέξτε πρώτα Στοά.");
    return {
      lodge,
      date: new Intl.DateTimeFormat("el-GR", {timeZone:"Europe/Athens",day:"numeric",month:"long",year:"numeric"}).format(now),
      heading: db.settings?.heading || "The Grand Lodge of the Masonic Order of Saint Patrick",
      recorderName: db.settings?.rightName || "Sir Knight Christian Amine, KGC",
      recorderOffice: db.settings?.rightOffice || "GRAND RECORDER",
      rows: officers.roles.map((role, index) => {
        const assigned = officers.resolve(db.lodgeOfficers, db.members, lodge, role);
        const member = db.members.find(entry => entry.id === assigned.memberId);
        return { number:index+1, role, name:properName(assigned.name || ""), registry:member?.registry || "", status:assigned.status };
      }),
    };
  }
  function markup(model, images, base) {
    const img = (key, cls, alt) => { const url = imageUrl(images[key], base); return url ? `<img class="${cls}" src="${escape(url)}" alt="${escape(alt)}">` : ""; };
    const rows = model.rows.map(row => `<tr${row.role === "Knight Commander" ? ' class="commander"' : ""}><td class="number">${row.number}</td><th scope="row">${escape(row.role)}</th><td><strong>${escape(row.name || "Δεν έχει οριστεί")}</strong>${row.status === "pending" || row.status === "missing" ? '<small class="pending">Εκκρεμεί αντιστοίχιση με το μητρώο</small>' : ""}</td><td class="number">${escape(row.registry || "—")}</td></tr>`).join("");
    return `<!doctype html><html lang="el"><head><meta charset="utf-8"><title>${escape(model.lodge)} — Συμβούλιο Αξιωματικών</title><style>
      *{box-sizing:border-box}html,body{margin:0;padding:0;background:#e8ede8;color:#18362c;font-family:Arial,sans-serif}body{width:210mm}.council-paper{position:relative;width:210mm;min-height:297mm;padding:16mm 17mm 13mm;background:#fffef9;isolation:isolate}.frame{position:absolute;inset:8mm;border:1px solid #b89a50;outline:1px solid #e6d9b6;outline-offset:3px;pointer-events:none}.watermark{position:absolute;left:40mm;top:78mm;width:130mm;height:140mm;object-fit:contain;opacity:.035;z-index:-1}.letterhead{display:grid;grid-template-columns:19mm 1fr 19mm;gap:6mm;align-items:center;text-align:center;padding-bottom:5mm;border-bottom:2px solid #b89a50}.emblem{width:19mm;height:22mm;object-fit:contain}.letterhead h1{font:700 14pt/1.3 Georgia,serif;color:#075535;margin:0}.office{font-size:8pt;letter-spacing:1.7px;text-transform:uppercase;margin:3mm 0 0;color:#7a632d}.date{text-align:right;font-size:9pt;margin:5mm 0}.title{text-align:center}.title .eyebrow{font-size:8pt;letter-spacing:2px;color:#8a702f}.title h2{font:700 20pt/1.2 Georgia,serif;color:#075535;margin:3mm 0}.title h3{font-size:14pt;line-height:1.4;margin:2mm 0 5mm;overflow-wrap:anywhere}.intro{font-size:10pt;line-height:1.6;margin:0 0 4mm}table{width:100%;border-collapse:collapse;table-layout:fixed}col.no{width:8%}col.role{width:29%}col.member{width:47%}col.registry{width:16%}thead{background:#0b4b36;color:#fff}thead th{font-size:8pt;padding:3mm 2mm;text-align:left}tbody td,tbody th{font-size:9pt;line-height:1.4;padding:3mm 2mm;border-bottom:1px solid #dce5dc;vertical-align:middle;overflow-wrap:anywhere}tbody th{font-weight:500;text-align:left}tbody tr:nth-child(even){background:#f2f6ef}.commander th,.commander td{font-weight:700;font-size:10pt}.commander td strong{font-size:11pt}.number{text-align:center;font-variant-numeric:tabular-nums}.pending{display:block;color:#80672d;font-size:7.5pt;margin-top:1mm}.note{font-size:8pt;line-height:1.5;color:#5a685f;margin-top:3mm}.footer{margin-top:6mm;display:grid;grid-template-columns:1fr 25mm;gap:12mm;align-items:center}.signature{font-size:10pt;line-height:1.6}.signature .line{width:65mm;border-top:1px solid #b89a50;margin-bottom:3mm}.signature strong{display:block}.seal{width:25mm;height:25mm;object-fit:contain}.end{margin:5mm 0 0;padding-top:3mm;border-top:1px solid #c8b47d;font-size:7.5pt;color:#6b756c;text-align:center}@page{size:A4 portrait;margin:0}@media print{html,body{background:white;width:210mm}.council-paper{break-after:avoid;print-color-adjust:exact;-webkit-print-color-adjust:exact}}
      </style></head><body><article class="council-paper"><div class="frame"></div>${img("watermark","watermark","")}<header class="letterhead">${img("leftEmblem","emblem","Έμβλημα Τάγματος")}<div><h1>${escape(model.heading)}</h1><p class="office">Grand Secretary's Office · Μεγάλη Γραμματεία</p></div>${img("rightEmblem","emblem","Έμβλημα Αγίου Πατρικίου")}</header><p class="date">Ημερομηνία έκδοσης: ${escape(model.date)}</p><section class="title"><p class="eyebrow">LODGE COUNCIL OF OFFICERS</p><h2>Συμβούλιο Αξιωματικών</h2><h3>${escape(model.lodge)}</h3></section><p class="intro">Η σύνθεση του Συμβουλίου Αξιωματικών της ανωτέρω Στοάς, όπως έχει καταχωριστεί στο μητρώο της Μεγάλης Γραμματείας, έχει ως ακολούθως:</p><table><colgroup><col class="no"><col class="role"><col class="member"><col class="registry"></colgroup><thead><tr><th class="number">Α/Α</th><th>Αξίωμα / Office</th><th>Ονοματεπώνυμο</th><th class="number">Αρ. μητρώου</th></tr></thead><tbody>${rows}</tbody></table><p class="note">Οι κενές θέσεις και τυχόν εκκρεμότητες αντιστοίχισης αποτυπώνονται όπως εμφανίζονται στο μητρώο κατά την ημερομηνία έκδοσης.</p><footer class="footer"><div class="signature"><div class="line"></div>Ο Μέγας Γραμματεύς / Grand Recorder<strong>${escape(model.recorderName || "Sir Knight Christian Amine, KGC")}</strong><span>${escape(model.recorderOffice || "GRAND RECORDER")}</span></div>${img("seal","seal","Έμβλημα Μεγάλης Στοάς")}</footer><p class="end">The Grand Lodge of the Masonic Order of Saint Patrick · Συμβούλιο Αξιωματικών Στοάς</p></article></body></html>`;
  }
  function fileName(lodge) { return `Saint Patrick - ${String(lodge).replace(/[\\/:*?"<>|\u0000-\u001f]/g," ").trim().slice(0,100) || "Lodge"} - Officers.pdf`; }
  async function ready(frame) {
    const doc = frame.contentDocument;
    await doc.fonts.ready;
    await Promise.all([...doc.images].map(image => image.complete ? Promise.resolve() : new Promise((resolve,reject) => { image.onload=resolve; image.onerror=()=>reject(new Error("Δεν φορτώθηκε ένα λογότυπο. Δοκιμάστε ξανά.")); })));
    if ([...doc.images].some(image=>!image.naturalWidth)) throw new Error("Δεν φορτώθηκαν όλα τα λογότυπα.");
  }
  async function rasterize(frame) {
    for (const image of [...frame.contentDocument.images]) {
      const box = image.getBoundingClientRect();
      const canvas = frame.contentDocument.createElement("canvas");
      canvas.width = Math.ceil(box.width*2); canvas.height=Math.ceil(box.height*2);
      const context=canvas.getContext("2d");
      const ratio=Math.min(canvas.width/image.naturalWidth,canvas.height/image.naturalHeight);
      const w=image.naturalWidth*ratio,h=image.naturalHeight*ratio;
      context.drawImage(image,(canvas.width-w)/2,(canvas.height-h)/2,w,h);
      image.src=canvas.toDataURL("image/png");
      await image.decode();
    }
  }
  function mount({button, getModel, getImages, loadPdfLibs}) {
    const dialog=document.createElement("dialog");
    dialog.className="council-dialog";
    dialog.innerHTML='<header class="council-toolbar"><h2>Συμβούλιο Αξιωματικών</h2><button type="button" class="button" data-close>Κλείσιμο</button></header><div class="council-actions"><button type="button" class="button primary" data-pdf>Λήψη PDF</button><button type="button" class="button" data-print>Εκτύπωση</button><button type="button" class="button" data-share hidden>Κοινοποίηση PDF</button><a class="button" data-download hidden>Λήψη ξανά</a></div><p data-status role="status" aria-live="polite"></p><div class="council-preview"><iframe title="Προεπισκόπηση Συμβουλίου Αξιωματικών" sandbox="allow-same-origin allow-modals"></iframe></div>';
    document.body.append(dialog);
    const find=selector=>dialog.querySelector(selector), frame=find("iframe"), status=find("[data-status]"), pdfButton=find("[data-pdf]");
    let model=null, documentReady=null, file=null, url="", busy=false;
    const cleanup=()=>{if(url)URL.revokeObjectURL(url);url="";file=null;model=null;frame.srcdoc="";find("[data-download]").removeAttribute("href");};
    dialog.addEventListener("close",cleanup);
    find("[data-close]").addEventListener("click",()=>{if(!busy)dialog.close();});
    dialog.addEventListener("cancel",event=>{if(busy)event.preventDefault();});
    button.addEventListener("click",async()=>{
      try {
        model=await getModel();
        status.textContent="Προετοιμασία προεπισκόπησης…";
        find("[data-share]").hidden=true;find("[data-download]").hidden=true;
        pdfButton.disabled=true;find("[data-print]").disabled=true;
        documentReady=new Promise((resolve,reject)=>{frame.onload=()=>ready(frame).then(resolve,reject);});
        // Handle load errors even when the dialog is closed before rendering finishes.
        documentReady.catch(()=>{});
        frame.srcdoc=markup(model,getImages(),document.baseURI);
        dialog.showModal();
        await documentReady;
        if(!dialog.open)return;
        status.textContent=`${model.lodge} · ${model.rows.length} αξιώματα. Ελέγξτε την προεπισκόπηση και επιλέξτε Λήψη PDF.`;
        pdfButton.disabled=false;find("[data-print]").disabled=false;
      } catch(error) {status.textContent=error.message; if(!dialog.open)alert(error.message);}
    });
    find("[data-print]").addEventListener("click",()=>{frame.contentWindow.focus();frame.contentWindow.print();});
    pdfButton.addEventListener("click",async()=>{
      if(busy||!model)return;
      busy=true;pdfButton.disabled=true;status.textContent="Δημιουργία επίσημου εγγράφου PDF…";
      try {
        await documentReady;await loadPdfLibs();await rasterize(frame);
        const paper=frame.contentDocument.querySelector(".council-paper");
        const canvas=await window.html2canvas(paper,{scale:2,backgroundColor:"#fffef9",logging:false,windowWidth:794,windowHeight:1123});
        const pdf=new window.jspdf.jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
        const ratio=canvas.height/canvas.width;
        const width=Math.min(210,297/ratio),height=width*ratio;
        pdf.addImage(canvas.toDataURL("image/jpeg",.94),"JPEG",(210-width)/2,0,width,height,undefined,"FAST");
        pdf.setProperties({title:`${model.lodge} - Council of Officers`,creator:"Saint Patrick Grand Secretary"});
        file=new File([pdf.output("blob")],fileName(model.lodge),{type:"application/pdf"});
        if(url)URL.revokeObjectURL(url);url=URL.createObjectURL(file);
        const link=find("[data-download]");link.href=url;link.download=file.name;link.hidden=false;link.click();
        try{find("[data-share]").hidden=!(navigator.canShare&&navigator.canShare({files:[file]}));}catch{find("[data-share]").hidden=true;}
        status.textContent=`Έτοιμο: ${file.name}. Αν δεν άρχισε η λήψη, πατήστε Λήψη ξανά.`;
      }catch(error){status.textContent=`Το PDF δεν δημιουργήθηκε: ${error.message}`;}finally{busy=false;pdfButton.disabled=false;}
    });
    find("[data-share]").addEventListener("click",async()=>{if(!file)return;try{await navigator.share({files:[file],title:file.name});}catch(error){if(error.name!=="AbortError")status.textContent=error.message;}});
  }
  return {createModel,markup,fileName,mount};
});
