/* Admin-controlled website copy. Product records and transaction state are independent. */
(function (root) {
  'use strict';
  const SETTINGS_KEY = 'site_content_v1';
  const KEY_PATTERN = /^(copy_[a-f0-9]{20}|placeholder_[a-f0-9]{20}|page_title|page_description)$/;
  function validateEntries(entries) {
    if (!entries || Array.isArray(entries) || typeof entries !== 'object') throw new Error('Format isi website tidak valid.');
    if (Object.keys(entries).length > 500) throw new Error('Terlalu banyak bagian teks.');
    for (const [key, value] of Object.entries(entries)) {
      if (!KEY_PATTERN.test(key) || typeof value !== 'string' || value.length > 3000) throw new Error('Teks tidak valid atau melebihi 3.000 karakter.');
    }
    if (new TextEncoder().encode(JSON.stringify(entries)).length > 131072) throw new Error('Ukuran isi website terlalu besar.');
    return entries;
  }
  function validateDocument(doc) {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('Data isi website tidak valid.');
    validateEntries(doc.entries);
    if (doc.revision != null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(doc.revision)) throw new Error('Versi isi website tidak valid.');
    return doc;
  }
  function applyValues(document, entries, manifest) {
    validateEntries(entries);
    const allowed = new Set(manifest.fields.map(field => field.key));
    for (const element of document.querySelectorAll('[data-ags-copy]')) {
      const key = element.dataset.agsCopy;
      if (allowed.has(key) && Object.hasOwn(entries, key)) { element.textContent = entries[key]; element.style.whiteSpace = 'pre-line'; }
    }
    for (const element of document.querySelectorAll('[data-ags-placeholder]')) {
      const key = element.dataset.agsPlaceholder;
      if (allowed.has(key) && Object.hasOwn(entries, key)) element.setAttribute('placeholder', entries[key]);
    }
    if (allowed.has('page_title') && Object.hasOwn(entries, 'page_title')) document.title = entries.page_title;
    if (allowed.has('page_description') && Object.hasOwn(entries, 'page_description')) {
      const meta = document.querySelector('meta[name="description"]');
      if (meta) meta.setAttribute('content', entries.page_description);
    }
  }
  function collectEntries(fields, values, existing = {}) {
    const entries = {...existing};
    for (const field of fields) {
      const value = values[field.key];
      if (typeof value !== 'string') throw new Error('Salah satu teks belum terbaca.');
      if (value === field.default) delete entries[field.key]; else entries[field.key] = value;
    }
    return validateEntries(entries);
  }
  function changesBetween(fields, before, after) {
    return fields.map(field => ({...field, before: Object.hasOwn(before, field.key) ? before[field.key] : field.default, after: Object.hasOwn(after, field.key) ? after[field.key] : field.default})).filter(change => change.before !== change.after);
  }
  root.AGSWebsiteCopy = Object.freeze({validateEntries, validateDocument, applyValues, collectEntries, changesBetween});
  if (typeof document === 'undefined') return;

  const client = typeof sb !== 'undefined' ? sb : null;
  const adminMode = !!document.querySelector('script[data-admin-editor]');
  async function loadManifest() {
    const response = await fetch('site-content-manifest.json', {cache:'no-store'});
    if (!response.ok) throw new Error('Daftar bagian website belum tersedia.');
    const manifest = await response.json();
    if (!Array.isArray(manifest.fields) || !manifest.id || manifest.fields.some(field => !KEY_PATTERN.test(field.key) || typeof field.default !== 'string')) throw new Error('Daftar bagian website tidak valid.');
    return manifest;
  }
  async function readPublished() {
    if (!client) throw new Error('Koneksi website belum tersedia.');
    const {data, error} = await client.from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle();
    if (error) throw error;
    return data ? validateDocument(JSON.parse(data.value)) : {revision:null, entries:{}, previous:null};
  }
  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  async function mountEditor(manifest) {
    const state = {doc:null, loaded:false, canSave:false, inputs:new Map(), rows:[], busy:false};
    const anchor = document.getElementById('tabbtn-settings');
    if (!anchor) return;
    const tab = element('button', '4. Isi Website', anchor.className);
    tab.type = 'button'; tab.id = 'tabbtn-site-copy'; tab.style.order='4'; tab.disabled = true;
    anchor.parentElement.append(tab);
    const panel = element('section', null, 'hidden surface-card rounded-3xl p-5 sm:p-6 space-y-4');
    panel.id = 'tab-site-copy';
    const heading = element('h2', 'Edit Isi Website', 'font-extrabold text-lg text-[var(--ink-navy)]');
    const intro = element('p', 'Edit teks per bagian, periksa preview, lalu tayangkan. Produk tetap dikelola melalui tab produk.', 'text-sm text-[var(--ink-muted)]');
    const status = element('p', 'Masuk dengan akun admin untuk mengedit.', 'text-sm font-bold');
    status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
    const filters = element('div', null, 'flex flex-wrap gap-3');
    const search = element('input', null, 'border rounded-xl px-3 py-2 flex-1 min-w-0'); search.type='search'; search.placeholder='Cari judul, tombol, atau kata...'; search.setAttribute('aria-label','Cari teks website');
    const area = element('select', null, 'border rounded-xl px-3 py-2'); area.setAttribute('aria-label','Bagian website');
    const allAreas=element('option','Semua bagian');allAreas.value='';area.append(allAreas);
    for(const label of [...new Set(manifest.fields.map(f=>f.area))]) {const option=element('option',label);option.value=label;area.append(option);}
    filters.append(search,area);
    const actions=element('div',null,'flex flex-wrap gap-2 items-center');
    const buttonClass='px-4 py-2 rounded-full border text-xs font-bold disabled:opacity-50';
    const preview=element('button','Preview & Tayangkan',buttonClass+' bg-[var(--brand-royal)] text-white');
    const reload=element('button','Muat ulang',buttonClass);
    const restore=element('button','Pulihkan versi sebelumnya',buttonClass);
    const counter=element('span','0 perubahan','text-xs font-bold');
    for(const b of [preview,reload,restore]) {b.type='button';actions.append(b);}
    actions.append(counter);
    const list=element('div',null,'space-y-4');
    const dialog=element('dialog',null,'rounded-3xl p-6 max-w-3xl w-full border space-y-4');dialog.setAttribute('aria-label','Preview perubahan website');
    const diffList=element('div',null,'space-y-4');
    const confirm=element('button','Tayangkan perubahan',buttonClass+' bg-[var(--brand-royal)] text-white');confirm.type='button';
    const cancel=element('button','Kembali mengedit',buttonClass);cancel.type='button';cancel.onclick=()=>dialog.close();
    const dialogStatus=element('p','','text-sm font-bold');dialogStatus.setAttribute('role','status');
    dialog.append(element('h3','Periksa sebelum ditayangkan','text-lg font-extrabold'),diffList,dialogStatus,cancel,confirm);
    panel.append(heading,intro,status,filters,actions,list,dialog);document.querySelector('main').append(panel);
    tab.onclick=()=>{
      if (!state.canSave) return;
      for(const name of ['products','orders','settings','bundles','services','ambassadors']) document.getElementById('tab-'+name)?.classList.add('hidden');
      panel.classList.remove('hidden');
    };
    function values() {return Object.fromEntries([...state.inputs].map(([key,input])=>[key,input.value]));}
    function draft() {return collectEntries(manifest.fields,values(),state.doc?.entries||{});}
    function dirty() {return !!state.doc && changesBetween(manifest.fields,state.doc.entries,draft()).length>0;}
    function updateControls() {
      let changes=[];
      try {if(state.doc) changes=changesBetween(manifest.fields,state.doc.entries,draft());} catch(error) {status.textContent=error.message;}
      counter.textContent=changes.length+' perubahan';
      preview.disabled=!state.loaded||!state.canSave||state.busy||!changes.length;
      reload.disabled=state.busy;
      restore.disabled=!state.loaded||!state.canSave||state.busy||!state.doc?.previous;
      for(const input of state.inputs.values()) input.disabled=!state.loaded||!state.canSave||state.busy;
    }
    function fillFields() {
      list.replaceChildren();state.inputs.clear();state.rows=[];
      for(const field of manifest.fields) {
        const row=element('div',null,'border rounded-2xl p-4 space-y-2');
        const label=element('label',field.area+' · '+field.label,'block text-xs font-bold text-[var(--ink-navy)]');label.htmlFor='cms-'+field.key;
        const input=element('textarea',null,'w-full border rounded-xl px-3 py-2 text-sm');input.id='cms-'+field.key;input.rows=field.default.length>120?3:2;input.maxLength=3000;input.value=Object.hasOwn(state.doc.entries,field.key)?state.doc.entries[field.key]:field.default;
        const original=element('p','Bawaan: '+field.default,'text-xs text-[var(--ink-muted)]');
        const reset=element('button','Gunakan teks bawaan',buttonClass);reset.type='button';
        reset.onclick=()=>{if(!state.canSave||state.busy)return;input.value=field.default;updateControls();};
        input.addEventListener('input',updateControls);row.append(label,input,original,reset);list.append(row);state.inputs.set(field.key,input);state.rows.push({field,row,input});
      }
      filterRows();updateControls();
    }
    function filterRows() {
      const term=search.value.toLocaleLowerCase('id');
      for(const {field,row,input} of state.rows) row.hidden=!!(area.value&&field.area!==area.value)||![field.label,field.default,input.value].join(' ').toLocaleLowerCase('id').includes(term);
    }
    search.oninput=filterRows;area.onchange=filterRows;
    async function load() {
      state.loaded=false;updateControls();status.textContent='Memuat isi website...';
      try {state.doc=await readPublished();state.loaded=true;fillFields();status.textContent='Siap. '+manifest.fields.length+' bagian teks dapat diedit.';}
      catch(error) {status.textContent='Belum dapat memuat isi website: '+error.message;updateControls();}
    }
    reload.onclick=()=>{if(dirty()&&!root.confirm('Buang perubahan yang belum ditayangkan dan muat ulang?'))return;load();};
    async function refreshAuth() {
      state.canSave=false;tab.disabled=true;updateControls();
      if(!client)return;
      const {data,error}=await client.auth.getUser();
      if(!error&&data.user) {
        const result=await client.from('profiles').select('role').eq('id',data.user.id).single();
        state.canSave=!result.error&&result.data?.role==='admin';
      }
      tab.disabled=!state.canSave;
      if(!state.canSave){panel.classList.add('hidden');status.textContent='Akses edit isi website hanya untuk admin.';}
      else if(!state.loaded) await load();
      updateControls();
    }
    let pendingEntries=null;
    preview.onclick=()=>{
      if(!state.canSave||!state.loaded||state.busy)return;
      try {
        pendingEntries=draft();const changes=changesBetween(manifest.fields,state.doc.entries,pendingEntries);diffList.replaceChildren();dialogStatus.textContent='';
        for(const change of changes) {
          const box=element('div',null,'border rounded-xl p-3 space-y-2');
          box.append(element('p',change.area+' · '+change.label,'text-xs font-bold'),element('p','Sebelum: '+change.before,'text-sm'),element('p','Sesudah: '+change.after,'text-sm'));diffList.append(box);
        }
        if(changes.length)dialog.showModal();
      }catch(error){status.textContent=error.message;}
    };
    async function publish(mode,entries) {
      if(!state.canSave||!state.loaded||state.busy)return;
      state.busy=true;confirm.disabled=true;updateControls();dialogStatus.textContent='Menyimpan...';
      try {
        const {data,error}=await client.rpc('save_ags_site_content',{expected_revision:state.doc.revision||null,new_entries:entries,editor_manifest:manifest.id,restore_previous:mode==='restore'});
        if(error)throw error;
        const saved=validateDocument(data);state.doc=saved;state.loaded=true;fillFields();dialog.close();
        status.textContent='Berhasil ditayangkan. Muat ulang website untuk melihat teks terbaru.';
      }catch(error){dialogStatus.textContent=error.message;status.textContent='Perubahan belum ditayangkan: '+error.message;}
      finally{state.busy=false;confirm.disabled=false;updateControls();}
    }
    confirm.onclick=()=>publish('save',pendingEntries);
    restore.onclick=()=>{
      if(!state.canSave||!state.doc?.previous)return;
      if(root.confirm('Pulihkan teks website ke versi sebelum penerbitan terakhir? Perubahan yang belum ditayangkan akan dibuang.'))publish('restore',{});
    };
    client?.auth.onAuthStateChange(()=>setTimeout(()=>{refreshAuth().catch(error=>{status.textContent=error.message;});},0));
    await refreshAuth();
  }
  async function start() {
    try {
      const manifest=await loadManifest();
      if(adminMode) await mountEditor(manifest);
      else {const doc=await readPublished();applyValues(document,doc.entries,manifest);}
    } catch(error) {if(adminMode) console.error('Editor isi website belum tersedia:',error.message);}
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})(typeof window!=='undefined'?window:globalThis);
