(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.SaintPatrickOfficerMessages=api;})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  function council(db,lodge,officers,properName,number){
    const recipients=new Map();
    const rows=officers.roles.map(role=>{
      const assigned=officers.resolve(db.lodgeOfficers,db.members,lodge,role);
      const member=db.members.find(item=>item.id===assigned.memberId);
      const phone=number(member?.phone||'');
      const valid=!!member&&/^[1-9]\d{7,14}$/.test(phone);
      const row={role,name:properName(assigned.name||''),status:assigned.status,memberId:member?.id||'',phone:valid?phone:''};
      if(member){
        if(!recipients.has(member.id))recipients.set(member.id,{id:member.id,name:row.name,phone:row.phone,roles:[]});
        recipients.get(member.id).roles.push(role);
      }
      return row;
    });
    return {lodge,rows,recipients:[...recipients.values()]};
  }
  function roster(model,language){
    const el=language==='el';
    return `${el?'Συμβούλιο Αξιωματικών':'Council of Officers'}\n${model.lodge}\n\n${model.rows.map(row=>`${row.role}: ${row.name||(el?'Δεν έχει οριστεί':'Vacant')}${row.status==='pending'||row.status==='missing'?(el?' (εκκρεμεί σύνδεση με το μητρώο)':' (register link pending)'):''}`).join('\n')}\n\n${el?'Με αδελφικούς χαιρετισμούς,\nΗ Γραμματεία της Στοάς':'With fraternal greetings,\nLodge Secretariat'}`;
  }
  function personal(recipient,text,language){return language==='el'?`Αγαπητέ Αδελφέ ${recipient.name},\nΤο αξίωμά σας στο Συμβούλιο: ${recipient.roles.join(' / ')}.\n\n${text}`:`Dear Brother ${recipient.name},\nYour office in the Council: ${recipient.roles.join(' / ')}.\n\n${text}`;}
  function mount({button,getCouncil,openWhatsapp}){
    const dialog=document.createElement('dialog');dialog.className='member-dialog officer-wa-dialog';
    dialog.innerHTML='<div class="officer-wa-content"><div class="dialog-heading"><h2>WhatsApp προς Αξιωματικούς / Officers</h2><button class="button" type="button" data-close>Κλείσιμο / Close</button></div><h3 data-lodge></h3><label>Γλώσσα / Language<select data-language><option value="el">Ελληνικά</option><option value="en">English</option></select></label><p class="muted small">Ελέγξτε τους αριθμούς και το κείμενο. Κάθε μήνυμα περιλαμβάνει το όνομα και το αξίωμα του παραλήπτη και όλο το Συμβούλιο. Το WhatsApp ανοίγει κάθε συνομιλία χωριστά· πατήστε Send μέσα στο WhatsApp. / Review the numbers and text. Each message contains the recipient’s name and office and the full council. Tap Send in each WhatsApp chat.</p><div data-recipients></div><p data-warnings class="muted small"></p><label>Κείμενο Συμβουλίου / Council message<textarea data-text rows="13"></textarea></label><div class="dialog-actions officer-wa-actions"><button class="button primary" type="button" data-next>Έναρξη προς όλους / Start all</button><button class="button" type="button" data-reset>Από την αρχή / Restart</button><button class="button" type="button" data-share>Κοινοποίηση λίστας / Share list</button><button class="button" type="button" data-copy>Αντιγραφή / Copy</button></div><p data-status role="status" aria-live="polite"></p><details><summary>Προεπισκόπηση προσωπικού μηνύματος / Personal message preview</summary><pre data-preview></pre></details></div>';
    document.body.append(dialog);
    const find=selector=>dialog.querySelector(selector);let model=null,opened=new Set(),selected=new Set();
    const language=()=>find('[data-language]').value;
    function render(){
      const container=find('[data-recipients]');container.replaceChildren();
      for(const recipient of model.recipients){
        const row=document.createElement('div');row.className='officer-wa-recipient';
        const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=selected.has(recipient.id);check.disabled=!recipient.phone;
        check.addEventListener('change',()=>{if(check.checked)selected.add(recipient.id);else selected.delete(recipient.id);updateNext();});
        const name=document.createElement('span');name.textContent=`${recipient.name} — ${recipient.roles.join(' / ')}`;
        const detail=document.createElement('small');detail.textContent=recipient.phone?`+${recipient.phone}${opened.has(recipient.id)?' · Ανοίχτηκε / Opened':''}`:'Χωρίς έγκυρο κινητό / Missing valid mobile';
        label.append(check,name,detail);row.append(label);
        const preview=document.createElement('button');preview.type='button';preview.className='button ghost';preview.textContent='Preview';preview.addEventListener('click',()=>{find('[data-preview]').textContent=personal(recipient,find('[data-text]').value,language());find('details').open=true;});
        const send=document.createElement('button');send.type='button';send.className='button secondary';send.textContent='WhatsApp Business';send.disabled=!recipient.phone;send.addEventListener('click',()=>openRecipient(recipient));
        row.append(preview,send);container.append(row);
      }
      const unresolved=model.rows.filter(row=>row.status==='pending'||row.status==='missing').map(row=>`${row.role}: ${row.name}`);
      const vacant=model.rows.filter(row=>row.status==='vacant').map(row=>row.role);
      find('[data-warnings]').textContent=[unresolved.length?`Εκκρεμεί σύνδεση / Register link pending: ${unresolved.join('; ')}.`:'',vacant.length?`Κενές θέσεις / Vacancies: ${vacant.join(', ')}.`:'','Προσθέστε τα κινητά που λείπουν στην καρτέλα μέλους. / Add missing mobiles in the member record.'].filter(Boolean).join(' ');
      updateNext();
    }
    function updateNext(){const remaining=model.recipients.filter(r=>r.phone&&selected.has(r.id)&&!opened.has(r.id));const next=find('[data-next]');next.disabled=!remaining.length;next.textContent=remaining.length?`WhatsApp: ${remaining[0].name} · ${remaining.length} απομένουν / remaining`:'Όλες οι επιλεγμένες συνομιλίες άνοιξαν / All selected chats opened';}
    function openRecipient(recipient){
      if(!recipient.phone)return;
      const text=personal(recipient,find('[data-text]').value,language());find('[data-preview]').textContent=text;
      openWhatsapp(recipient.phone,text);opened.add(recipient.id);render();
      find('[data-status]').textContent=`Άνοιξε η συνομιλία για ${recipient.name}. Η αποστολή ολοκληρώνεται στο WhatsApp· δεν έχει επιβεβαιωθεί εδώ. / Chat opened; delivery is not confirmed here.`;
    }
    find('[data-close]').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{model=null;opened.clear();selected.clear();find('[data-text]').value='';find('[data-preview]').textContent='';find('[data-recipients]').replaceChildren();});
    button.addEventListener('click',async()=>{try{model=await getCouncil();opened=new Set();selected=new Set(model.recipients.filter(r=>r.phone).map(r=>r.id));find('[data-lodge]').textContent=model.lodge;find('[data-text]').value=roster(model,language());find('[data-status]').textContent='';find('[data-preview]').textContent='';render();dialog.showModal();}catch(error){alert(error.message);}});
    find('[data-language]').addEventListener('change',()=>{if(!model)return;find('[data-text]').value=roster(model,language());find('[data-preview]').textContent='';});
    find('[data-next]').addEventListener('click',()=>{const r=model.recipients.find(r=>r.phone&&selected.has(r.id)&&!opened.has(r.id));if(r)openRecipient(r);});
    find('[data-reset]').addEventListener('click',()=>{opened.clear();render();find('[data-status]').textContent='Η λίστα ξεκίνησε ξανά. / List restarted.';});
    find('[data-copy]').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(find('[data-text]').value);find('[data-status]').textContent='Αντιγράφηκε / Copied';}catch{find('[data-status]').textContent='Επιλέξτε το κείμενο για αντιγραφή. / Select the text to copy.';}});
    find('[data-share]').addEventListener('click',()=>{if(model)openWhatsapp('',find('[data-text]').value);});
  }
  return {council,roster,personal,mount};
});
