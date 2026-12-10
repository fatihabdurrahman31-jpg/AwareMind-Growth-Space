(function(root) {
  'use strict';
  const buckets = new Set(['payment-proofs', 'product-files']);
  const agsOrigin = 'https://lioiufvcrjgkuqzqxhhb.supabase.co';

  function objectPath(value, bucket) {
    if (!buckets.has(bucket)) return null;
    try {
      const url = new URL(value);
      const prefix = '/storage/v1/object/public/' + bucket + '/';
      if (url.origin !== agsOrigin || url.username || url.password || !url.pathname.startsWith(prefix)) return null;
      const path = decodeURIComponent(url.pathname.slice(prefix.length));
      return path && path.split('/').every(part => part && part !== '.' && part !== '..') ? path : null;
    } catch {
      return null;
    }
  }

  async function download(client, bucket, path) {
    const {data, error} = await client.storage.from(bucket).download(path);
    if (error || !data) throw new Error('File belum dapat diunduh. Coba lagi atau hubungi admin.');
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url;
    link.download = path.split('/').pop();
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  root.AGSPrivateStorage = {objectPath, download};
})(globalThis);
