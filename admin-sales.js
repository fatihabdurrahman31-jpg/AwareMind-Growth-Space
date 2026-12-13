export const DEMO_EMAIL = 'jamaahfutsalkedukan@gmail.com';

// Each paid order counts once per product, even when the same product appears
// both directly and inside a bundle. Historical orders may lack fulfillment IDs.
export function purchasedProductIds(order) {
  if (Array.isArray(order.fulfilled_product_ids) && order.fulfilled_product_ids.length) {
    return [...new Set(order.fulfilled_product_ids.filter(id => typeof id === 'string' && id))];
  }
  const ids = [];
  for (const item of Array.isArray(order.items) ? order.items : []) {
    if (Array.isArray(item.product_ids)) ids.push(...item.product_ids);
    else if (item.kind !== 'premium' && item.kind !== 'bundling' && typeof item.id === 'string') ids.push(item.id);
  }
  return [...new Set(ids.filter(id => typeof id === 'string' && id))];
}

export function summarizePaidOrders(orders, excludedEmail = DEMO_EMAIL) {
  const counts = new Map();
  const buyers = new Set();
  let paidOrders = 0, amount = 0;
  for (const order of orders) {
    const email = String(order.buyer_email || '').trim().toLowerCase();
    if (order.status !== 'paid' || !email || email === excludedEmail) continue;
    const total = Number(order.total_amount);
    if (!Number.isSafeInteger(total) || total < 0) continue;
    paidOrders++;
    buyers.add(email);
    amount += total;
    for (const id of purchasedProductIds(order)) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return {paidOrders, buyers: buyers.size, amount, counts};
}
