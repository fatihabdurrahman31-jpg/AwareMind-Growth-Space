import test from 'node:test';
import assert from 'node:assert/strict';
import {purchasedProductIds, summarizePaidOrders} from './admin-sales.js';

test('bundles count each included product once and do not multiply order revenue', () => {
  const result = summarizePaidOrders([{
    status:'paid',buyer_email:'buyer@example.com',total_amount:7200,
    items:[{kind:'bundling',id:'bnd-1',product_ids:['mw-1','mw-2']}],
    fulfilled_product_ids:['mw-1','mw-2','mw-1']
  }]);
  assert.equal(result.amount,7200);
  assert.equal(result.paidOrders,1);
  assert.deepEqual([...result.counts], [['mw-1',1],['mw-2',1]]);
});

test('legacy orders fall back to purchased item snapshots', () => {
  assert.deepEqual(purchasedProductIds({items:[{id:'ss-1'},{kind:'bundling',id:'bnd-1',product_ids:['ss-1','fr-1']},{kind:'premium',id:'premium-tier',product_ids:[]}]}), ['ss-1','fr-1']);
});

test('demo and pending orders do not enter sales totals', () => {
  const result = summarizePaidOrders([
    {status:'paid',buyer_email:' JAMAahFutsalKedukan@gmail.com ',total_amount:85000,items:[{id:'mw-1'}]},
    {status:'pending',buyer_email:'x@example.com',total_amount:9000,items:[{id:'mw-1'}]},
    {status:'paid',buyer_email:'y@example.com',total_amount:5000,items:[{id:'mw-1'}]},
    {status:'paid',buyer_email:'y@example.com',total_amount:7000,items:[{id:'mw-2'}]},
  ]);
  assert.equal(result.amount,12000);
  assert.equal(result.paidOrders,2);
  assert.equal(result.buyers,1);
  assert.deepEqual([...result.counts], [['mw-1',1],['mw-2',1]]);
});
