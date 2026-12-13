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

export function summarizePaidOrders(orders, excludedEmail = DEMO_EMAIL, products = []) {
  const counts = new Map();
  const spaceCounts = new Map();
  const spaceRevenue = new Map();
  const productSpaces = new Map(products.map(p => [p.id, p.space]));
  const buyers = new Set();
  let paidOrders = 0, amount = 0, unallocatedAmount = 0;
  for (const order of orders) {
    const email = String(order.buyer_email || '').trim().toLowerCase();
    if (order.status !== 'paid' || !email || email === excludedEmail) continue;
    const total = Number(order.total_amount);
    if (!Number.isSafeInteger(total) || total < 0) continue;
    paidOrders++;
    buyers.add(email);
    amount += total;
    const productIds = purchasedProductIds(order);
    const spacesInOrder = new Set();
    for (const id of productIds) {
      counts.set(id, (counts.get(id) || 0) + 1);
      const space = productSpaces.get(id);
      if (space) spacesInOrder.add(space);
    }
    for (const space of spacesInOrder) spaceCounts.set(space, (spaceCounts.get(space) || 0) + 1);
    // The full paid amount belongs to one space only if every line and every
    // component is known to be in that space. Cross-space bundles and Premium
    // wait for an explicit allocation rule; never double-count their value.
    const items = Array.isArray(order.items) ? order.items : [];
    const eligible = items.length > 0 && items.every(i => i && (i.kind === 'product' || i.kind === 'bundling' || (!i.kind && typeof i.id === 'string')))
      && productIds.length > 0 && productIds.every(id => productSpaces.has(id));
    if (eligible && spacesInOrder.size === 1) {
      const space = [...spacesInOrder][0];
      spaceRevenue.set(space, (spaceRevenue.get(space) || 0) + total);
    } else unallocatedAmount += total;
  }
  return {paidOrders, buyers: buyers.size, amount, counts, spaceCounts, spaceRevenue, unallocatedAmount};
}
