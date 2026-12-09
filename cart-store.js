/* Only non-sensitive cart display data is stored. Checkout quotes are always server-authoritative. */
(function(root){
 'use strict';
 const KEY='ags_cart_v1', RESUME='ags_cart_resume_v1', TTL=7*24*60*60*1000;
 const kinds=new Set(['product','bundling','premium','mentoring']);
 function clean(items){
  if(!Array.isArray(items))return [];
  const seen=new Set();return items.filter(i=>i&&typeof i.id==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(i.id)&&kinds.has(i.kind)&&Number.isSafeInteger(i.price)&&i.price>0&&i.price<=10000000).filter(i=>{if(seen.has(i.id))return false;seen.add(i.id);return true;}).slice(0,50).map(i=>({id:i.id,kind:i.kind,price:i.price,title:String(i.title||i.id).slice(0,160),meta:String(i.meta||'').slice(0,160)}));
 }
 function save(items){try{const data=clean(items);if(!data.length)root.localStorage.removeItem(KEY);else root.localStorage.setItem(KEY,JSON.stringify({at:Date.now(),items:data}));}catch{}}
 function load(){try{const v=JSON.parse(root.localStorage.getItem(KEY)||'null');return v&&Number.isFinite(v.at)&&Date.now()-v.at>=0&&Date.now()-v.at<TTL?clean(v.items):[];}catch{return [];}}
 function clear(){try{root.localStorage.removeItem(KEY);root.localStorage.removeItem(RESUME);}catch{}}
 function markResume(){try{root.localStorage.setItem(RESUME,String(Date.now()));}catch{}}
 function consumeResume(){try{const t=Number(root.localStorage.getItem(RESUME));root.localStorage.removeItem(RESUME);return t>0&&Date.now()-t>=0&&Date.now()-t<TTL;}catch{return false;}}
 function productAccess(item){if(!item)return null;const raw=item.access_url;if(typeof raw!=='string'||!/^https?:\/\//i.test(raw))return null;try{const u=new URL(raw);if(u.username||u.password)return null;if(item.id==='mw-1')return '/student-budget-tracker.html';if(item.id==='mw-2')return '/no-spend-challenge.html';return u.href;}catch{return null;}}
 root.AGSCartStore={clean,load,save,clear,markResume,consumeResume,productAccess};
})(globalThis);
