/* Customer access is independent of email delivery. Never creates entitlements. */
(function(root){
 'use strict';
 function createAccessSync({load,getUserId,apply}){
  let pending=null,owner=null,epoch=0;
  return async function sync(){
   const userId=getUserId();
   if(!userId){epoch++;pending=null;owner=null;return null;}
   if(pending&&owner===userId)return pending;
   const version=++epoch;owner=userId;
   const task=(async()=>{const data=await load();if(version!==epoch||getUserId()!==userId)return null;if(data?.user_id!==userId)throw Error('Akun berubah. Muat ulang Library.');apply(data);return data;})();
   pending=task;try{return await task;}finally{if(version===epoch)pending=null;}
  };
 }
 // A purchase snapshot, not the current marketplace bundle, determines what was bought.
 function purchasedBundles(orders,library){
  const owned=new Map((Array.isArray(library)?library:[]).map(p=>[p.id,p]));
  return (Array.isArray(orders)?orders:[]).filter(o=>o.status==='paid').flatMap(o=>
   (Array.isArray(o.items)?o.items:[]).filter(i=>i.kind==='bundling').map(i=>({
    orderId:o.id,title:i.title||'Paket Bundling',date:o.paid_at||o.created_at,
    products:[...new Set((Array.isArray(i.product_ids)?i.product_ids:[]).filter(id=>typeof id==='string'&&id))].map(id=>({id,product:owned.get(id)||null}))
   })));
 }
 function paidProductIds(orders){
  const ids=new Set();
  for(const order of Array.isArray(orders)?orders:[]){
   if(order.status!=='paid')continue;
   const fulfilled=Array.isArray(order.fulfilled_product_ids)?order.fulfilled_product_ids:[];
   if(fulfilled.length){for(const id of fulfilled)if(typeof id==='string')ids.add(id);continue;}
   for(const item of Array.isArray(order.items)?order.items:[]){
    if(Array.isArray(item.product_ids)){for(const id of item.product_ids)if(typeof id==='string')ids.add(id);}
    else if(item.kind!=='premium'&&item.kind!=='bundling'&&typeof item.id==='string')ids.add(item.id);
   }
  }
  return ids;
 }
 root.AGSAccessSync={createAccessSync,purchasedBundles,paidProductIds};
 if(typeof document==='undefined')return;
 const $=id=>document.getElementById(id),client=typeof sb!=='undefined'?sb:null;
 if(!client||!$('view-library'))return;
 const node=(tag,text,cls)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;if(cls)el.className=cls;return el;};
 const controls=node('div',null,'flex flex-wrap items-center justify-between gap-3');
 const status=node('p','Koleksi diperbarui dari akun pembelianmu.','text-xs text-[var(--ink-muted)]');status.setAttribute('role','status');
 const refresh=node('button','Perbarui Library','px-4 py-2 rounded-full border text-xs font-bold');refresh.type='button';controls.append(status,refresh);$('library-grid').before(controls);
 const grid=$('library-grid');
 const tabs=node('div',null,'surface-card rounded-2xl p-2 flex flex-wrap gap-2');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Pilih koleksi');
 const productsTab=node('button','Produk Saya (0)','');productsTab.type='button';productsTab.setAttribute('aria-controls','library-grid');
 const bundlesTab=node('button','Bundling Saya (0)','');bundlesTab.type='button';bundlesTab.setAttribute('aria-controls','ags-owned-bundles');tabs.append(productsTab,bundlesTab);grid.before(tabs);
 const bundlePanel=node('section',null,'space-y-4');bundlePanel.id='ags-owned-bundles';bundlePanel.setAttribute('aria-label','Bundling Saya');grid.after(bundlePanel);
 let selected='products',snapshotOwner=null;
 function selectCollection(name){
  selected=name==='bundles'?'bundles':'products';
  const isBundles=selected==='bundles';grid.classList.toggle('hidden',isBundles);bundlePanel.classList.toggle('hidden',!isBundles);
  for(const [button,active] of [[productsTab,!isBundles],[bundlesTab,isBundles]]){
   button.className='flex-1 min-w-0 px-3 py-3 rounded-xl text-sm font-extrabold transition '+(active?'bg-[var(--brand-royal)] text-white':'bg-[var(--bg-subtle)] text-[var(--ink-navy)]');
   button.setAttribute('aria-pressed',String(active));
  }
 }
 productsTab.onclick=()=>selectCollection('products');bundlesTab.onclick=()=>selectCollection('bundles');selectCollection('products');
 const purchases=node('section',null,'surface-card rounded-3xl p-5 space-y-4');purchases.id='ags-purchase-history';bundlePanel.after(purchases);
 function openOwnedProduct(id,owner){
  if(!owner||snapshotOwner!==owner||state.user?.id!==owner){showToast('Masuk kembali untuk membuka koleksimu.');return;}
  const idx=state.library.findIndex(p=>p.id===id);
  if(idx<0||!AGSCartStore.productAccess(state.library[idx])){showToast('Akses produk belum tersedia. Perbarui Library atau hubungi admin.');return;}
  openLibraryAsset(idx);
 }
 function renderBundles(orders,owner){
  const bundles=purchasedBundles(orders,state.library);snapshotOwner=owner;
  productsTab.textContent='Produk Saya ('+state.library.length+')';bundlesTab.textContent='Bundling Saya ('+bundles.length+')';
  bundlePanel.replaceChildren(node('h3','Bundling Saya','text-xl font-extrabold text-[var(--ink-navy)]'),node('p','Paket lunas dari riwayat pembelian akunmu. Semua isi paket juga tetap tersedia di Produk Saya.','text-sm text-[var(--ink-muted)]'));
  if(!bundles.length){const empty=node('div',null,'surface-card rounded-3xl p-6 text-center space-y-3');empty.append(node('p','Belum ada paket bundling lunas. Pesanan yang menunggu verifikasi tersedia di Riwayat Pembelian.','text-sm text-[var(--ink-muted)]'));const browse=node('button','Jelajahi Marketplace','px-5 py-2.5 rounded-full bg-[var(--brand-royal)] text-white text-xs font-extrabold');browse.type='button';browse.onclick=()=>switchView('explore');empty.append(browse);bundlePanel.append(empty);return;}
  const cards=node('div',null,'grid grid-cols-1 lg:grid-cols-2 gap-4');
  for(const bundle of bundles){
   const card=node('article',null,'surface-card rounded-3xl p-5 space-y-4 min-w-0');
   const head=node('div',null,'flex flex-wrap items-start justify-between gap-3');
   const details=node('div',null,'min-w-0 space-y-1');details.append(node('p','PAKET BUNDLING','text-[10px] font-extrabold tracking-wider text-[var(--brand-royal)]'),node('h4',bundle.title,'text-base font-extrabold break-words text-[var(--ink-navy)]'),node('p',bundle.products.length+' produk · Akses lifetime','text-xs text-[var(--ink-muted)]'));
   if(bundle.date){const date=new Date(bundle.date);if(!Number.isNaN(date.getTime()))details.append(node('p','Dibeli '+date.toLocaleDateString('id-ID',{day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Jakarta'}),'text-xs text-[var(--ink-muted)]'));}
   head.append(details,node('span','Lunas','rounded-full px-3 py-1 text-[10px] font-extrabold bg-[var(--teal-soft)] text-[var(--teal-ok)]'));card.append(head);
   const list=node('div',null,'space-y-2');
   for(const {id,product} of bundle.products){
    const ready=!!(product&&AGSCartStore.productAccess(product));
    const row=node('div',null,'flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] p-3');
    const info=node('div',null,'flex-1 min-w-0 space-y-1');info.append(node('p',product?.title||PRODUCTS.find(p=>p.id===id)?.title||id,'text-sm font-extrabold break-words text-[var(--ink-navy)]'),node('p',ready?(product.meta||'Siap dibuka'):'Akses belum tersedia · Hubungi admin','text-xs '+(ready?'text-[var(--ink-muted)]':'text-[var(--coral-alert)]')));
    const button=node('button',['mw-1','mw-2'].includes(id)?'Buka Aplikasi':'Buka Produk','shrink-0 px-4 py-2 rounded-full bg-[var(--brand-royal)] text-white text-xs font-extrabold disabled:opacity-40');button.type='button';button.disabled=!ready;button.onclick=()=>openOwnedProduct(id,owner);row.append(info,button);list.append(row);
   }
   if(!bundle.products.length)list.append(node('p','Rincian paket lama belum tersedia. Hubungi admin; produk yang dimiliki tetap ada di Produk Saya.','text-sm text-[var(--ink-muted)]'));
   card.append(list);cards.append(card);
  }
  bundlePanel.append(cards);
 }
 function clearBundleView(){snapshotOwner=null;bundlePanel.replaceChildren();productsTab.textContent='Produk Saya (0)';bundlesTab.textContent='Bundling Saya (0)';purchases.replaceChildren();selectCollection('products');}
 function renderHistory(orders){
  purchases.replaceChildren(node('h3','Riwayat Pembelian','text-lg font-extrabold'),node('p','Paket lunas tersedia di tab Bundling Saya. Produk yang sudah dimiliki tidak digandakan. Status email terpisah dari akses Library.','text-xs text-[var(--ink-muted)]'));
  if(!orders.length){purchases.append(node('p','Belum ada pesanan pada akun ini.','text-sm'));return;}
  for(const order of orders){
   const row=node('article',null,'border rounded-2xl p-4 space-y-2');
   const title=order.items.map(i=>i.title).join(', ');row.append(node('h4',title,'text-sm font-bold'));
   const label=order.status==='paid'?'Pembayaran di-ACC':order.status==='rejected'?'Pembayaran ditolak':'Menunggu verifikasi admin';
   row.append(node('p',label+' · Rp'+Number(order.total_amount).toLocaleString('id-ID'),'text-xs font-bold'));
   for(const item of order.items){
    if(item.kind==='bundling'){
     const list=node('ul',null,'text-xs space-y-1');
     for(const id of (Array.isArray(item.product_ids)?item.product_ids:[])){const product=state.library.find(p=>p.id===id);const label=product?.title||PRODUCTS.find(p=>p.id===id)?.title||id;const li=node('li',null,'flex flex-wrap items-center justify-between gap-2 border rounded-xl p-2');li.append(node('span',label+' · '+(product?'Tersedia di Library':order.status==='paid'?'Akses perlu diperiksa admin':'Aktif setelah ACC')));const url=product&&AGSCartStore.productAccess(product);if(order.status==='paid'&&url){const owner=snapshotOwner;const a=node('button','Buka produk','px-3 py-2 rounded-full bg-[var(--brand-royal)] text-white font-bold');a.type='button';a.onclick=()=>openOwnedProduct(id,owner);li.append(a);}else if(order.status==='paid'){li.append(node('span','Hubungi admin jika akses belum tersedia.','text-[var(--coral-alert)]'));}list.append(li);}
     row.append(list);
    }else if(item.kind==='mentoring'&&order.status==='paid')row.append(node('p','Sesi tersedia di Jadwal Sesi Saya. Waktu sesi ditentukan bersama admin.','text-xs'));
    else if(item.kind==='premium'&&order.status==='paid')row.append(node('p','Premium Lifetime aktif di akun pembelian.','text-xs'));
   }
   if(order.status==='paid')row.append(node('p',order.email_sent?'Email akses tercatat terkirim.':'Email belum terkirim. Produk yang sudah di-ACC tetap dapat dibuka dari akunmu.','text-xs text-[var(--ink-muted)]'));
   purchases.append(row);
  }
 }
 const sync=createAccessSync({getUserId:()=>state.user?.id,load:async()=>{const {data,error}=await client.rpc('get_my_ags_access');if(error)throw Error(error.message);return data;},apply:data=>{
  state.library=data.library;state.bookings=data.bookings;state.isPremium=data.is_premium;
  state.paidProductIds=paidProductIds(data.orders);
  const badge=$('nav-tier-badge');badge.textContent=data.is_premium?'PREMIUM':'FREE';
  updateBadges();renderLibrary();renderBookings();renderFeatured();renderCatalog();renderBundlings();renderBundles(data.orders,data.user_id);renderHistory(data.orders);
 }});
 root.refreshAgsAccess=async function({quiet=false}={}){
  if(!state.user){clearBundleView();await sync();return null;}
  if(snapshotOwner&&snapshotOwner!==state.user.id)clearBundleView();
  refresh.disabled=true;if(!quiet)status.textContent='Menyinkronkan koleksi dan pesanan...';
  try{const data=await sync();if(data)status.textContent='Tersinkron · '+new Date().toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'});return data;}
  catch(error){status.textContent='Koleksi belum dapat diperbarui: '+error.message;return null;}
  finally{refresh.disabled=false;}
 };
 refresh.onclick=()=>root.refreshAgsAccess();
 const originalSwitch=switchView;switchView=function(name){originalSwitch(name);if((name==='library'||name==='sessions')&&state.user)root.refreshAgsAccess();};
 const visible=()=>$('view-library')&&!$('view-library').classList.contains('hidden')||$('view-sessions')&&!$('view-sessions').classList.contains('hidden');
 const whenVisible=()=>{if(!document.hidden&&state.user&&visible())root.refreshAgsAccess({quiet:true});};
 window.addEventListener('focus',whenVisible);document.addEventListener('visibilitychange',whenVisible);
 window.addEventListener('storage',event=>{if(event.key==='ags-access-updated'&&state.user)root.refreshAgsAccess({quiet:true});});
 client.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT')setTimeout(()=>{state.user=null;state.cart=[];AGSCartStore.clear();state.library=[];state.paidProductIds=new Set();state.bookings=[];state.isPremium=false;sync();updateBadges();renderLibrary();renderBookings();clearBundleView();status.textContent='Masuk untuk memuat koleksi akunmu.';},0);});
 setInterval(whenVisible,30000);
})(typeof globalThis==='undefined'?window:globalThis);
