// AGS: authenticated admin only. Recipient and products are loaded from a paid order.
export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export default async function handler(req,res) {
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="POST") { res.setHeader("Allow","POST"); return res.status(405).json({error:"Method not allowed"}); }
  const token=(req.headers.authorization||"").match(/^Bearer\s+(\S+)$/i)?.[1];
  if(!token) return res.status(401).json({error:"Login admin diperlukan."});
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if(url!=="https://lioiufvcrjgkuqzqxhhb.supabase.co" || !key) return res.status(503).json({error:"Konfigurasi AGS belum tersedia."});
  const headers={apikey:key,Authorization:`Bearer ${token}`,"Content-Type":"application/json"};
  const request=async(path,options={})=>{
    const response=await fetch(`${url}${path}`,{...options,headers,signal:AbortSignal.timeout(10000)});
    if(!response.ok) throw new Error("Database request failed");
    return response.status===204?null:response.json();
  };
  try {
    const auth=await fetch(`${url}/auth/v1/user`,{headers,signal:AbortSignal.timeout(10000)});
    if(!auth.ok) return res.status(401).json({error:"Sesi tidak valid."});
    const user=await auth.json();
    const profiles=await request(`/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`);
    if(profiles[0]?.role!=="admin") return res.status(403).json({error:"Hanya admin yang boleh mengirim email akses."});
    if(req.body?.checkStatus===true) {
      const missing=['RESEND_API_KEY','EMAIL_FROM'].filter(name=>!process.env[name]);
      return res.status(200).json({configured:missing.length===0,senderConfigured:!!process.env.EMAIL_FROM,missing});
    }
    const orderId=req.body?.orderId;
    if(typeof orderId!=="string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) return res.status(400).json({error:"orderId valid diperlukan."});
    if(!process.env.RESEND_API_KEY) return res.status(503).json({error:"Email belum aktif: konfigurasi Resend belum tersedia."});
    if(!process.env.EMAIL_FROM) return res.status(503).json({error:"Email belum aktif: domain pengirim belum dikonfigurasi. Library tetap tersedia setelah ACC."});
    const orders=await request(`/rest/v1/orders?id=eq.${orderId}&select=id,status,user_id,buyer_email,buyer_name,items,email_sent,fulfilled_product_ids,fulfillment_version`);
    const order=orders[0];
    if(!order || order.status!=="paid") return res.status(409).json({error:"Pesanan belum terverifikasi."});
    if(order.email_sent) return res.status(200).json({ok:true,alreadySent:true});
    if(order.fulfillment_version!==1) return res.status(409).json({error:"Pesanan lama belum memiliki catatan fulfillment terverifikasi."});
    const claimed=await request("/rest/v1/rpc/claim_ags_order_email",{method:"POST",body:JSON.stringify({order_id:orderId})});
    if(!claimed) return res.status(409).json({error:"Pengiriman sedang diproses. Periksa lagi setelah 60 detik."});
    const library="https://awaremind-growthspace.vercel.app/#library";
    const purchased=order.fulfilled_product_ids?.length ? await request(`/rest/v1/user_library?user_id=eq.${encodeURIComponent(order.user_id)}&product_id=in.(${order.fulfilled_product_ids.map(id=>encodeURIComponent(id)).join(",")})&select=product_title`) : [];
    const titles=purchased.length ? [...purchased.map(p=>p.product_title),...(order.items||[]).filter(p=>p.kind==='mentoring'||p.kind==='premium').map(p=>p.title)] : (order.items||[]).map(p=>p.title);
    const hasMentoring=(order.items||[]).some(p=>p.kind==='mentoring');
    const items=titles.map(title=>`<li>${escapeHtml(title)}</li>`).join("");
    const response=await fetch("https://api.resend.com/emails",{
      method:"POST",signal:AbortSignal.timeout(15000),
      headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,"Content-Type":"application/json","Idempotency-Key":`ags-access-${orderId}`},
      body:JSON.stringify({from:process.env.EMAIL_FROM,to:[order.buyer_email],subject:"Pembayaranmu Terverifikasi — AwareMind Growth Space",html:`<div style="font-family:Arial,sans-serif;color:#121A4A;padding:24px"><h1>Pembayaranmu Terverifikasi!</h1><p>Halo ${escapeHtml(order.buyer_name||"Mindbuddy")}, pembayaranmu sudah diverifikasi.</p><ul>${items}</ul><p>Produk digital dan seluruh isi bundling tersedia di Library Saya. Buka dengan akun pembelianmu.</p>${hasMentoring?'<p>Sesi mentoring tercatat di Jadwal Sesi Saya pada menu HealMind &amp; Mentoring. Jadwal waktunya akan ditentukan bersama admin.</p>':''}<p><a href="${library}">Buka Library Saya</a></p><p>Tautan komunitas pembeli tersedia setelah kamu masuk ke akunmu.</p><p>AwareMind Growth Space · Platform edukasi non-klinis</p></div>`})
    });
    const result=await response.json().catch(()=>({}));
    if(!response.ok || !result.id) return res.status(502).json({error:"Layanan email belum menerima pengiriman. Coba lagi setelah 60 detik."});
    await request(`/rest/v1/orders?id=eq.${orderId}`,{method:"PATCH",body:JSON.stringify({email_sent:true})});
    return res.status(200).json({ok:true,id:result.id});
  } catch { return res.status(503).json({error:"Pengiriman belum dapat dikonfirmasi. Periksa konfigurasi atau coba lagi setelah 60 detik."}); }
}
