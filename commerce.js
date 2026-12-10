/* AGS bundle management and QRIS. Product records are never written here. */
(function(){
 'use strict';
 const $=id=>document.getElementById(id);
 const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
 const buttonClass='px-4 py-2 rounded-full bg-[var(--brand-royal)] text-white text-xs font-bold';
 const inputClass='w-full border rounded-xl px-3 py-2 text-sm';
 const money=n=>'Rp'+Number(n).toLocaleString('id-ID');
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const isAdminPage=typeof document!=='undefined'&&!!$('admin-products-list');
 let bundles=[],loaded=false,canManage=false,qrisUrl='',danaNumber='',paymentStatus='loading',paymentImageReady=false,paymentReadVersion=0,busy=false,quoteVersion=0,checkoutReady=false;
 let lastQuote=null;
 // The same buyer and receipt yield the same request ID across reloads and tabs.
 async function checkoutRequestId(userId,file){
  const receipt=new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()));
  const scope=new TextEncoder().encode('ags-checkout-v1:'+userId+':');
  const input=new Uint8Array(scope.length+receipt.length);
  input.set(scope);input.set(receipt,scope.length);
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',input)).slice(0,16);
  digest[6]=(digest[6]&15)|128;
  digest[8]=(digest[8]&63)|128;
  const hex=Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
 }
 // Compare purchase terms, independent of JSON object key order.
 function quoteSignature(q){return JSON.stringify({items:q.items.map(i=>({id:i.id,kind:i.kind,price:i.price,product_ids:i.product_ids||[],bundle_revision:i.bundle_revision||null,service_revision:i.service_revision||null,duration_minutes:i.duration_minutes||null})),subtotal:q.subtotal,discount:q.discount_amount,total:q.total_amount,referral:q.referral_code||null});}
 const getClient=()=>typeof sb!=='undefined'?sb:null;
 const rpc=async(name,args)=>{const c=getClient();if(!c)throw Error('Koneksi belum tersedia');const r=await c.rpc(name,args);if(r.error)throw Error(r.error.message);return r.data;};
 function validImage(file){return file&&['image/png','image/jpeg','image/webp'].includes(file.type)&&file.size>0&&file.size<=5*1024*1024;}

 // Catalog banners: normalize near-4:1 artwork to 1200x300; never overwrite existing objects.
 const bannerTypes={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
 const bannerLimit=5*1024*1024;
 function bannerError(file){if(!file||!bannerTypes[file.type])return 'Pilih PNG, JPG atau WebP.';if(file.size<=0||file.size>20*1024*1024)return 'Ukuran file asli maksimal 20 MB.';return '';}
 async function inspectBanner(file){
  const err=bannerError(file);if(err)throw Error(err);
  const url=URL.createObjectURL(file);
  try{
   const img=new Image();img.src=url;await img.decode();
   const w=img.naturalWidth,h=img.naturalHeight;
   if(!w||!h||w*h>40000000)throw Error('Resolusi gambar terlalu besar atau tidak valid.');
   if(Math.abs(w/h/4-1)>0.03)throw Error('Rasio gambar '+w+' × '+h+' px tidak mendekati 4:1. Gunakan banner horizontal 4:1.');
   if(w===1200&&h===300&&file.size<=bannerLimit)return file;
   const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=300;
   const ctx=canvas.getContext('2d');if(!ctx)throw Error('Browser tidak mendukung penyesuaian gambar.');
   ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
   const scale=Math.max(1200/w,300/h),dw=w*scale,dh=h*scale;
   ctx.drawImage(img,(1200-dw)/2,(300-dh)/2,dw,dh);
   const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Gagal menyesuaikan gambar.')),file.type,0.92));
   if(!bannerTypes[blob.type]||!blob.size||blob.size>bannerLimit)throw Error('Hasil banner tidak valid atau melebihi 5 MB.');
   return blob;
  }finally{URL.revokeObjectURL(url);}
 }
 function bannerPreview(input,preview,status){let url=null,version=0;const clear=(current='')=>{version++;if(url)URL.revokeObjectURL(url);url=null;input.value='';preview.hidden=!current;preview.removeAttribute('src');if(current)preview.src=current;status.textContent=current?'Banner tersimpan. Pilih gambar baru untuk mengganti.':'Belum ada banner custom.';};input.addEventListener('change',async()=>{const v=++version;if(url)URL.revokeObjectURL(url);url=null;preview.hidden=true;preview.removeAttribute('src');const f=input.files[0];if(!f){status.textContent='Tidak ada file baru.';return;}status.textContent='Memeriksa dan menyesuaikan gambar…';try{const normalized=await inspectBanner(f);if(v!==version)return;url=URL.createObjectURL(normalized);preview.src=url;preview.hidden=false;status.textContent='1200 × 300 px · siap diunggah saat menyimpan.';}catch(e){if(v!==version)return;status.textContent=e.message;input.value='';}});return clear;}
 async function uploadBanner(client,file,folder){const normalized=await inspectBanner(file);const path=folder+'/'+crypto.randomUUID()+'.'+bannerTypes[normalized.type];const {error}=await client.storage.from('product-banners').upload(path,normalized,{contentType:normalized.type,upsert:false,cacheControl:'31536000'});if(error)throw Error('Upload banner gagal: '+error.message);const publicUrl=client.storage.from('product-banners').getPublicUrl(path).data.publicUrl;return {path,publicUrl};}
 const savings=(normal,price)=>{normal=Number(normal)||0;price=Number(price)||0;const amount=Math.max(0,normal-price);return {amount,percent:normal>0?Math.round(amount/normal*1000)/10:0};};
 if(typeof window!=='undefined')window.AGSBanner={inspect:inspectBanner,preview:bannerPreview,upload:uploadBanner};
 function paymentImage(value){
  try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.href:'';}catch{return '';}
 }
 async function readPayment(){
  const version=++paymentReadVersion;
  try{
   const settings=await rpc('get_ags_payment_settings',{});
   if(version!==paymentReadVersion)return;
   qrisUrl=String(settings?.qris_image_url||'').trim();
   danaNumber=String(settings?.dana_number||'').trim();
   paymentStatus='ready';
  }catch(error){
   if(version!==paymentReadVersion)return;
   paymentStatus='error';qrisUrl='';danaNumber='';
   if(isAdminPage)throw error;
  }
  if(isAdminPage){
   const img=$('ags-qris-current');img.hidden=!paymentImage(qrisUrl);
   if(!img.hidden)img.src=paymentImage(qrisUrl);
   $('ags-qris-state').textContent=img.hidden?'QRIS belum dipasang.':'QRIS tersimpan. Periksa nama penerima pada gambar.';
  }else renderPayment();
 }
 function paymentAvailable(){
  return paymentStatus==='ready'&&(state.payMethod==='QRIS'?paymentImageReady:!!danaNumber);
 }
 function renderPayment(){
  const box=$('ags-checkout-qris');
  if(!box)return;
  box.replaceChildren();paymentImageReady=false;
  const info=$('pay-info-text');
  const button=$('btn-checkout-submit');
  const updateButton=()=>{if(state.user)button.disabled=busy||!checkoutReady||!paymentAvailable();};
  updateButton();
  if(paymentStatus==='loading'){info.textContent='Memuat tujuan pembayaran…';return;}
  if(paymentStatus==='error'){
   info.textContent='Tujuan pembayaran gagal dimuat. Jangan transfer.';
   const retry=el('button','Muat ulang tujuan pembayaran',buttonClass);retry.type='button';retry.onclick=readPayment;box.append(retry);return;
  }
  if(state.payMethod==='DANA'){
   info.textContent=danaNumber?'DANA Bisnis: '+danaNumber:'Nomor DANA belum tersedia. Jangan transfer.';
   return;
  }
  const url=paymentImage(qrisUrl);
  info.textContent=url?'Memuat gambar QRIS…':'QRIS belum tersedia. Pilih DANA atau hubungi admin.';
  if(!url)return;
  const img=el('img',undefined,'w-full max-w-xs mx-auto rounded-xl');
  img.alt='QRIS pembayaran AwareMind Growth Space';img.referrerPolicy='no-referrer';
  img.onload=()=>{if(img.parentNode!==box)return;paymentImageReady=true;info.textContent='Periksa nama penerima sebelum membayar.';updateButton();};
  img.onerror=()=>{if(img.parentNode!==box)return;img.remove();info.textContent='Gambar QRIS gagal dimuat. Jangan transfer melalui QRIS ini.';updateButton();};
  box.append(img);img.src=url;
 }
 async function loadBundles(){bundles=await rpc('list_ags_bundles',{});loaded=true;if(isAdminPage)renderBundleList();else renderBuyerBundles();}
 function renderBuyerBundles(){
  const grid=$('bundling-grid');if(!grid)return;grid.replaceChildren();
  const available=bundles.filter(b=>b.is_active&&b.ready);
  const featured=available.find(b=>b.id==='bnd-2');const promo=$('featured-bundle');if(promo){promo.style.display=featured?'':'none';if(featured){$('featured-bundle-title').textContent=featured.title;const hero=promo.querySelector('img');if(hero&&featured.banner_url){hero.src=featured.banner_url;hero.alt=featured.title;}const badge=promo.querySelector('[data-ags-copy="copy_9761c1713f88985d6f40"], [data-ags-bundle-badge]');if(badge){badge.removeAttribute('data-ags-copy');badge.setAttribute('data-ags-bundle-badge','');badge.textContent=(document.documentElement.lang==='en'?`${featured.products.length}-product bundle`:'Bundling '+featured.products.length+' Produk');}$('featured-bundle-price').textContent=money(featured.price);$('featured-bundle-normal').textContent=featured.normal_price>featured.price?money(featured.normal_price):'';}}
  if(!available.length){grid.append(el('p',loaded?'Paket bundling sedang disiapkan. Produk satuan tetap tersedia di katalog.':'Memuat paket bundling...','col-span-full surface-card rounded-2xl p-5 text-sm'));return;}
  for(const b of available){
   const card=el('article',undefined,'surface-card rounded-3xl overflow-hidden bg-white');
   const old=BUNDLINGS.find(x=>x.id===b.id);const banner=b.banner_url||old?.img;if(banner){const img=el('img');img.src=banner;img.alt=b.title;img.loading='lazy';img.decoding='async';img.className='w-full aspect-[4/1] object-cover';card.append(img);}
   const body=el('div',undefined,'p-5 space-y-3');body.append(el('p','PAKET '+b.products.length+' PRODUK','text-xs font-bold text-[var(--teal-ok)]'),el('h3',b.title,'text-lg font-extrabold'));
   if(b.description)body.append(el('p',b.description,'text-sm'));
   const list=el('ul',undefined,'text-xs space-y-2');for(const p of b.products)list.append(el('li','• '+p.title));body.append(list);
   const discount=savings(b.normal_price,b.price);if(discount.amount>0)body.append(el('p',money(b.normal_price),'text-xs line-through'),el('p','Hemat '+money(discount.amount)+' ('+discount.percent.toLocaleString('id-ID')+'%)','text-xs font-bold text-[var(--teal-ok)]'));
   body.append(el('p',money(b.price),'text-xl font-extrabold text-[var(--brand-royal)]'));
   const owned=b.products.every(p=>state.library.some(l=>l.id===p.id));
   const buy=el('button',owned?'Buka Paket di Library':'Ambil Paket',buttonClass);buy.type='button';buy.onclick=()=>owned?switchView('library'):addBundlingToCart(b.id);body.append(buy);card.append(body);grid.append(card);
  }
 }
 function showMessage(id,text,error=false){const box=$(id);if(box){box.textContent=text;box.className='text-sm font-semibold '+(error?'text-[var(--coral-alert)]':'text-[var(--teal-ok)]');}}
 function setupAdmin(){
  const nav=$('tabbtn-settings').parentElement;
  const tab=el('button','5. Paket Bundling',buttonClass);tab.type='button';tab.id='tabbtn-bundles';tab.style.order='5';tab.disabled=true;tab.onclick=()=>showTab('bundles');nav.append(tab);
  const panel=el('section',undefined,'hidden surface-card rounded-3xl p-5 space-y-5');panel.id='tab-bundles';
  panel.innerHTML='<h2 class="font-extrabold text-lg">Kelola Paket Bundling</h2><p class="text-sm">Pilih minimal dua produk untuk paket tayang. Tidak ada batas maksimum selain jumlah produk yang tersedia. Paket nonaktif tidak dijual; akses pembeli lama tetap aman.</p><p id="ags-bundle-status" role="status"></p><div id="ags-bundle-list" class="grid md:grid-cols-3 gap-3"></div><form id="ags-bundle-form" class="space-y-3"><label class="block">Judul paket<input id="ags-bundle-title" class="'+inputClass+'" required maxlength="160"></label><label class="block">Deskripsi paket<textarea id="ags-bundle-description" class="'+inputClass+'" maxlength="1500"></textarea></label><label class="block">Harga paket (Rp)<input id="ags-bundle-price" class="'+inputClass+'" type="number" min="1" max="10000000" required></label><label class="block">Banner paket (1200 × 300 px)<input id="ags-bundle-banner" type="file" accept="image/png,image/jpeg,image/webp" class="block w-full text-sm"></label><img id="ags-bundle-banner-preview" alt="Preview banner paket" class="w-full max-w-xl aspect-[4/1] object-cover rounded-xl" hidden><p id="ags-bundle-banner-status" class="text-xs" role="status"></p><fieldset><legend>Pilih produk berbeda (minimal 2 untuk tayang)</legend><div id="ags-bundle-products" class="grid sm:grid-cols-2 gap-2 mt-2"></div></fieldset><label class="block"><input id="ags-bundle-active" type="checkbox"> Tayangkan paket setelah disimpan</label><div class="flex flex-wrap gap-2"><button id="ags-bundle-save" class="'+buttonClass+'" type="submit" disabled>Simpan Paket</button><button id="ags-bundle-new" class="'+buttonClass+'" type="button" disabled>+ Paket Baru</button><button id="ags-bundle-archive" class="px-4 py-2 rounded-full border border-red-300 text-red-700 text-xs font-bold" type="button" disabled>Nonaktifkan Paket</button><button id="ags-bundle-reload" class="'+buttonClass+'" type="button">Muat Ulang</button></div><p id="ags-bundle-summary" class="text-sm"></p></form>';
  document.querySelector('main').append(panel);
  const section=el('div',undefined,'border rounded-2xl p-4 space-y-3');
  section.innerHTML='<h3 class="font-extrabold">Upload QRIS Pembayaran AGS</h3><p class="text-xs">PNG, JPG, atau WebP maksimal 5 MB. Periksa nama penerima dan kode pada pratinjau sebelum memasang.</p><p id="ags-qris-state" role="status"></p><img id="ags-qris-current" alt="QRIS yang sedang digunakan" class="max-w-xs w-full" hidden><label class="block text-sm" for="ags-qris-file">Pilih gambar QRIS</label><input id="ags-qris-file" type="file" accept="image/png,image/jpeg,image/webp"><img id="ags-qris-preview" alt="Pratinjau QRIS baru" class="max-w-xs w-full" hidden><label class="block text-sm"><input id="ags-qris-confirm" type="checkbox"> Saya sudah memeriksa gambar dan nama penerima QRIS AGS ini.</label><button id="ags-qris-save" type="button" class="'+buttonClass+'" disabled>Upload & Pasang QRIS</button><p id="ags-qris-status" role="status"></p>';
  $('tab-settings').append(section);
  let edited=null,products=[];let objectUrl=null;const resetBanner=bannerPreview($('ags-bundle-banner'),$('ags-bundle-banner-preview'),$('ags-bundle-banner-status'));
  function summary(){const picked=[...document.querySelectorAll('.ags-bundle-product:checked')].map(x=>products.find(p=>p.id===x.value));const normal=picked.reduce((s,p)=>s+Number(p.price),0), price=Number($('ags-bundle-price').value),d=savings(normal,price);$('ags-bundle-summary').textContent=`${picked.length} produk dipilih · Harga satuan total ${money(normal)} · Hemat ${money(d.amount)} (${d.percent.toLocaleString('id-ID')}%)`;}
  $('ags-bundle-price').addEventListener('input',summary);
  async function refreshProducts(){const {data,error}=await getClient().from('products').select('id,title,price,is_active').order('title');if(error)throw Error(error.message);products=data||[];const list=$('ags-bundle-products');list.replaceChildren();for(const p of products){const label=el('label',undefined,'border rounded-xl p-2 text-xs');const input=el('input');input.type='checkbox';input.className='ags-bundle-product';input.value=p.id;input.onchange=summary;label.append(input,document.createTextNode(' '+p.title+' · '+money(p.price)+(p.is_active?'':' (nonaktif)')));list.append(label);}}
  function edit(b){edited=b;resetBanner(b?.banner_url||'');$('ags-bundle-title').value=b?.title||'';$('ags-bundle-description').value=b?.description||'';$('ags-bundle-price').value=b?.price||10000;$('ags-bundle-active').checked=!!b?.is_active;$('ags-bundle-archive').disabled=!canManage||busy||!b?.is_active;for(const input of document.querySelectorAll('.ags-bundle-product'))input.checked=!!b?.products.some(p=>p.id===input.value);summary();}
  window.agsEditBundle=id=>{if(!busy)edit(bundles.find(b=>b.id===id));};
  $('ags-bundle-new').onclick=()=>{if(!busy)edit(null);};
  $('ags-bundle-archive').onclick=async()=>{if(!canManage||busy||!edited?.is_active)return;const b=edited;if(!window.confirm('Nonaktifkan '+b.title+' dari marketplace? Produk dan riwayat pembeli lama tetap tersimpan.'))return;busy=true;$('ags-bundle-archive').disabled=true;$('ags-bundle-save').disabled=true;try{await rpc('save_ags_bundle',{bundle_id:b.id,bundle_title:b.title,bundle_description:b.description||'',bundle_price:b.price,product_ids:b.products.map(p=>p.id),publish:false,expected_revision:b.revision});await loadBundles();edit(bundles.find(x=>x.id===b.id)||null);showMessage('ags-bundle-status','Paket dinonaktifkan. Untuk menayangkan kembali, pilih paket dan centang Tayangkan.');}catch(e){showMessage('ags-bundle-status',e.message,true);}finally{busy=false;$('ags-bundle-save').disabled=!canManage;$('ags-bundle-archive').disabled=!canManage||!edited?.is_active;}};
  $('ags-bundle-reload').onclick=()=>refreshAdmin().catch(e=>showMessage('ags-bundle-status',e.message,true));
  $('ags-bundle-form').onsubmit=async e=>{e.preventDefault();if(!canManage||busy)return;busy=true;$('ags-bundle-save').disabled=true;try{const picked=[...document.querySelectorAll('.ags-bundle-product:checked')].map(x=>x.value);const oldIds=(edited?.products||[]).map(p=>p.id).filter(id=>picked.includes(id));const ids=[...oldIds,...picked.filter(id=>!oldIds.includes(id))];if($('ags-bundle-active').checked&&ids.length<2)throw Error('Paket tayang memerlukan minimal dua produk berbeda.');const price=Number($('ags-bundle-price').value);const bundleId=edited?.id||'bnd-'+crypto.randomUUID();const file=$('ags-bundle-banner').files[0];const uploaded=file?await uploadBanner(getClient(),file,'bundles'):null;await rpc('save_ags_bundle_with_banner',{banner_object_path:uploaded?.path||null,bundle_id:bundleId,bundle_title:$('ags-bundle-title').value.trim(),bundle_description:$('ags-bundle-description').value.trim(),bundle_price:price,product_ids:ids,publish:$('ags-bundle-active').checked,expected_revision:edited?.revision||null});await loadBundles();edit(bundles.find(b=>b.id===bundleId)||null);showMessage('ags-bundle-status','Paket berhasil disimpan. Produk aslinya tidak berubah.');}catch(e){showMessage('ags-bundle-status',e.message,true);}finally{busy=false;$('ags-bundle-save').disabled=!canManage;$('ags-bundle-archive').disabled=!canManage||!edited?.is_active;}};
  const updateQrisButton=()=>{$('ags-qris-save').disabled=!canManage||!validImage($('ags-qris-file').files[0])||!$('ags-qris-confirm').checked||busy;};
  $('ags-qris-file').onchange=async()=>{if(objectUrl)URL.revokeObjectURL(objectUrl);$('ags-qris-confirm').checked=false;const f=$('ags-qris-file').files[0];const img=$('ags-qris-preview');img.hidden=!validImage(f);if(!img.hidden){try{const bitmap=await createImageBitmap(f);if(bitmap.width<100||bitmap.height<100)throw Error('too small');bitmap.close();}catch{img.hidden=true;$('ags-qris-file').value='';showMessage('ags-qris-status','Gambar tidak dapat dibaca atau terlalu kecil. Pilih gambar QRIS asli.',true);updateQrisButton();return;}objectUrl=URL.createObjectURL(f);img.src=objectUrl;showMessage('ags-qris-status','Periksa QRIS sebelum memasang.');}else showMessage('ags-qris-status','Pilih PNG/JPG/WebP maksimal 5 MB.',true);updateQrisButton();};
  $('ags-qris-confirm').onchange=updateQrisButton;
  $('ags-qris-save').onclick=async()=>{if(!canManage||busy||!$('ags-qris-confirm').checked)return;const f=$('ags-qris-file').files[0];if(!validImage(f))return;busy=true;updateQrisButton();try{const ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[f.type];const path='qris/'+crypto.randomUUID()+'.'+ext;const {error}=await getClient().storage.from('payment-assets').upload(path,f,{contentType:f.type,upsert:false,cacheControl:'31536000'});if(error)throw Error(error.message);await rpc('save_ags_qris',{object_path:path,expected_url:qrisUrl});await readPayment();$('ags-qris-file').value='';$('ags-qris-preview').hidden=true;$('ags-qris-confirm').checked=false;showMessage('ags-qris-status','QRIS berhasil dipasang dan tersedia di checkout.');}catch(e){showMessage('ags-qris-status','Gagal memasang QRIS: '+e.message,true);}finally{busy=false;updateQrisButton();}};
  async function refreshAdmin(){const c=getClient();const {data:{session}}=await c.auth.getSession();canManage=false;$('ags-bundle-archive').disabled=true;if(session){const {data}=await c.from('profiles').select('role').eq('id',session.user.id).single();canManage=data?.role==='admin';}tab.disabled=!canManage;$('ags-bundle-save').disabled=!canManage;$('ags-bundle-new').disabled=!canManage;$('ags-qris-file').disabled=!canManage;updateQrisButton();if(!canManage){showMessage('ags-bundle-status','Login dengan akun admin untuk mengatur paket.');return;}await Promise.all([refreshProducts(),loadBundles(),readPayment()]);edit(null);showMessage('ags-bundle-status','Siap. Pilih paket untuk mengubah isi, harga, atau status tayangnya.');}
  refreshAdmin().catch(e=>showMessage('ags-bundle-status',e.message,true));getClient()?.auth.onAuthStateChange(()=>setTimeout(()=>refreshAdmin().catch(e=>showMessage('ags-bundle-status',e.message,true)),0));
 }
 function renderBundleList(){const list=$('ags-bundle-list');if(!list)return;list.replaceChildren();for(const b of bundles){const button=el('button',b.title+' · '+b.products.length+' produk · '+money(b.price)+' · '+(b.is_active?(b.ready?'Tayang':'Akses belum lengkap'):'Nonaktif / Draft'),'border rounded-2xl p-4 text-left text-sm');button.type='button';button.onclick=()=>window.agsEditBundle(b.id);list.append(button);}}
 function setupBuyer(){
  const box=el('div',undefined,'border rounded-xl p-3 mb-3');box.id='ags-checkout-qris';$('pay-info-box').after(box);
  $('checkout-email').readOnly=true;
  const originalSelect=selectPayMethod;selectPayMethod=function(method){if(busy)return;originalSelect(method);renderPayment();};
  renderBundlings=renderBuyerBundles;
  addBundlingToCart=function(id){const b=bundles.find(b=>b.id===id&&b.is_active&&b.ready);if(!b){showToast('Paket ini belum siap dijual. Pilih paket yang sudah tayang.');return;}if(b.products.every(p=>state.library.some(l=>l.id===p.id))){switchView('library');return;}if(!state.cart.some(c=>c.id===id))state.cart.push({id:b.id,title:b.title,meta:'Paket '+b.products.length+' Produk',price:b.price,kind:'bundling'});updateBadges();openCartModal();};
  applyReferral=function(){refreshQuote();};
  function originalCart(){
   const list=$('cart-items-list');list.replaceChildren();
   if(!state.cart.length)list.append(el('p','Keranjangmu masih kosong.','p-4 text-sm'));
   state.cart.forEach((item,index)=>{const row=el('div',undefined,'flex items-center justify-between gap-3 p-3 rounded-xl border bg-white');const info=el('div');info.append(el('p',item.title,'text-sm font-bold'),el('p',item.meta,'text-xs'));const actions=el('div',undefined,'flex gap-3 items-center');const remove=el('button','Hapus','text-xs font-bold text-[var(--coral-alert)]');remove.type='button';remove.onclick=()=>removeFromCart(index);actions.append(el('span',money(item.price),'text-sm font-bold'),remove);row.append(info,actions);list.append(row);});
   $('cart-subtotal').textContent=money(state.cart.reduce((sum,item)=>sum+item.price,0));$('cart-total').textContent='Memeriksa...';$('cart-disc-row').classList.add('hidden');
  }
  renderCartModal=function(){originalCart();refreshQuote();};
  const originalRemove=removeFromCart;removeFromCart=function(index){if(!busy)originalRemove(index);};
  async function refreshQuote(){
   const version=++quoteVersion;checkoutReady=false;lastQuote=null;state.referralApplied=false;
   const btn=$('btn-checkout-submit');btn.disabled=true;
   $('checkout-fields').hidden=!state.user;
   const referral=$('referral-input').value.trim();const msg=$('referral-msg');msg.classList.add('hidden');
   if(!state.cart.length){$('cart-total').textContent=money(0);return;}
   if(!state.user){$('cart-total').textContent='Dihitung setelah masuk';btn.textContent='Masuk untuk Checkout';btn.disabled=false;setCheckoutMsg('Keranjang tersimpan di browser ini, termasuk setelah muat ulang. Masuk atau daftar saat siap checkout; total dan diskon akan diperiksa server sebelum membayar.');return;}
   btn.textContent='Kirim Bukti & Selesaikan Pesanan';
   try{
    const q=await rpc('quote_ags_checkout',{cart:state.cart.map(({id,kind})=>({id,kind})),referral:referral||null});if(version!==quoteVersion)return;
    state.cart=q.items;updateBadges();originalCart();lastQuote=q;
    $('cart-subtotal').textContent=money(q.subtotal);$('cart-total').textContent=money(q.total_amount);
    $('cart-discount').textContent='-'+money(q.discount_amount);$('cart-disc-row').classList.toggle('hidden',!q.discount_amount);
    state.referralApplied=!!q.referral_code;
    if(q.referral_code){msg.textContent=q.discount_amount>0?'Kode '+q.referral_code+' berlaku. Diskon 10% sudah dihitung server.':'Kode '+q.referral_code+' tercatat. Periode diskon 10% telah berakhir.';msg.classList.remove('hidden');}
    checkoutReady=true;btn.disabled=!paymentAvailable();setCheckoutMsg('Bayar sesuai Total Bayar hanya jika tujuan pembayaran tersedia. Jika sudah transfer, unggah bukti tanpa membayar ulang.');
   }catch(e){if(version===quoteVersion){$('cart-total').textContent='Belum terverifikasi';setCheckoutMsg(e.message,true);}}
  }
  completeCheckout=function(){if(!state.cart.length||busy)return;if(!state.user){AGSCartStore.markResume();requireAuth(()=>{AGSCartStore.consumeResume();openCartModal();});return;}requireAuth(async()=>{
   const btn=$('btn-checkout-submit');busy=true;btn.disabled=true;$('referral-input').disabled=true;
   try{
    if(!checkoutReady)throw Error('Harga belum terverifikasi. Buka ulang keranjang.');
    const {data:{session}}=await getClient().auth.getSession();if(!session)throw Error('Silakan login ulang.');
    const f=$('checkout-proof').files[0];if(!validImage(f))throw Error('Unggah bukti pembayaran PNG/JPG/WebP maksimal 5 MB.');
    if(!paymentAvailable())throw Error('Tujuan pembayaran belum tersedia. Jika sudah transfer, simpan bukti dan hubungi admin.');
    const client=getClient();
    const requestId=await checkoutRequestId(session.user.id,f);
    const findExisting=async()=>{
     const {data,error}=await client.from('orders').select('id').eq('user_id',session.user.id).eq('checkout_request_id',requestId).maybeSingle();
     if(error)throw Error('Status pesanan belum dapat diperiksa.');
     return data;
    };
    const existing=await findExisting();
    if(existing){
     setCheckoutMsg('Bukti ini sudah tercatat pada pesanan '+existing.id+'. Cek Riwayat Pembelian. Jangan membayar ulang.');
     return;
    }
    const q=await rpc('quote_ags_checkout',{cart:state.cart.map(({id,kind})=>({id,kind})),referral:$('referral-input').value.trim()||null});
    if(!lastQuote||quoteSignature(q)!==quoteSignature(lastQuote)){await refreshQuote();throw Error('Harga atau isi keranjang berubah. Jika sudah transfer, hubungi admin untuk mencocokkan pembayaran.');}
    btn.textContent='Menyimpan bukti dan pesanan...';
    const ext={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'}[f.type];
    const path=session.user.id+'/'+requestId+'.'+ext;
    const proofs=client.storage.from('payment-proofs');
    const {error:uploadError}=await proofs.upload(path,f,{upsert:false,contentType:f.type,cacheControl:'0'});
    if(uploadError&&String(uploadError.statusCode)!=='409'&&uploadError.error!=='Duplicate')throw Error('Bukti belum dapat diunggah.');
    // Keep the URL-shaped identifier expected by the existing order trigger.
    const proofReference=proofs.getPublicUrl(path).data.publicUrl;
    const payload={user_id:session.user.id,buyer_email:session.user.email,items:q.items,subtotal:q.subtotal,discount_amount:q.discount_amount,referral_code:q.referral_code||null,total_amount:q.total_amount,pay_method:state.payMethod,proof_url:proofReference,status:'pending',checkout_request_id:requestId};
    const {error}=await client.from('orders').insert(payload);
    if(error&&!(await findExisting()))throw Error('Pesanan belum dapat dikonfirmasi.');
    state.cart=[];state.referralApplied=false;lastQuote=null;checkoutReady=false;
    $('referral-input').value='';$('referral-msg').classList.add('hidden');updateBadges();originalCart();
    $('checkout-proof').value='';$('cart-total').textContent=money(0);
    setCheckoutMsg('Pesanan diterima dan menunggu pemeriksaan pembayaran. Cek status di Riwayat Pembelian.');
    showToast('Pesanan berhasil disimpan. Menunggu ACC admin.');
   }catch(e){
    setCheckoutMsg(e.message+' Jangan membayar ulang. Simpan bukti asli, coba kirim file yang sama atau hubungi admin.',true);
   }finally{
    busy=false;$('referral-input').disabled=false;
    btn.textContent='Kirim Bukti & Selesaikan Pesanan';btn.disabled=!state.cart.length||!checkoutReady||!paymentAvailable();
   }
  });};
  $('referral-input').addEventListener('input',()=>{state.referralApplied=false;refreshQuote();});
  renderBuyerBundles();Promise.all([loadBundles(),readPayment()]).catch(e=>setCheckoutMsg(e.message,true));
  getClient()?.auth.onAuthStateChange(()=>setTimeout(()=>{loadBundles().catch(()=>{});if(state.cart.length)refreshQuote();},0));
 }
 if(typeof module!=='undefined')module.exports={validImage,paymentImage,escape,quoteSignature,checkoutRequestId};
 if(typeof document!=='undefined'){if(isAdminPage)setupAdmin();else setupBuyer();}
})();
