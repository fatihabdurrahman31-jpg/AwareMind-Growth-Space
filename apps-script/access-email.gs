// Deploy as a web app that executes as its owner. Set AGS_MAIL_SECRET in Script Properties.
// The Vercel function is the only caller; never place the secret in website JavaScript.
function doPost(e) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return reply_({ok:false,error:'busy'});
  try {
    var data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var secret = PropertiesService.getScriptProperties().getProperty('AGS_MAIL_SECRET');
    if (!secret || secret.length < 32 || !sameSecret_(secret, data.secret)) return reply_({ok:false,error:'unauthorized'});
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.orderId || '') ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.to || '') ||
        data.subject !== 'Pembayaranmu Terverifikasi — AwareMind Growth Space' ||
        typeof data.html !== 'string' || data.html.length > 30000 || !data.html) return reply_({ok:false,error:'invalid_request'});

    var key = 'sent_' + data.orderId.toLowerCase();
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty(key)) return reply_({ok:true,orderId:data.orderId,alreadySent:true});
    if (MailApp.getRemainingDailyQuota() < 1) return reply_({ok:false,error:'quota'});
    MailApp.sendEmail({
      to:data.to,
      subject:data.subject,
      body:'Pembayaranmu telah diverifikasi. Masuk ke https://awaremind-growthspace.vercel.app/#library untuk membuka Library Saya.',
      htmlBody:data.html,
      name:'AwareMind Growth Space'
    });
    props.setProperty(key, new Date().toISOString());
    return reply_({ok:true,orderId:data.orderId});
  } catch (error) {
    console.error('AGS access email error', error);
    return reply_({ok:false,error:'send_failed'});
  } finally {
    lock.releaseLock();
  }
}

function sameSecret_(expected, actual) {
  if (typeof actual !== 'string') return false;
  var length = Math.max(expected.length, actual.length);
  var diff = expected.length ^ actual.length;
  for (var i = 0; i < length; i++) diff |= (expected.charCodeAt(i) || 0) ^ (actual.charCodeAt(i) || 0);
  return diff === 0;
}

function reply_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
