import test from 'node:test';
import assert from 'node:assert/strict';
import {DEMO_EMAIL, purchasedProductIds, summarizePaidOrders} from './admin-sales.js';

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

test('a bundle counts once in each included Growth Space, without splitting or doubling revenue', () => {
  const result = summarizePaidOrders([
    {status:'paid',buyer_email:'buyer@example.com',total_amount:10000,items:[
      {kind:'bundling',id:'bundle',product_ids:['mw-1','mw-2','ss-1']}
    ],fulfilled_product_ids:['mw-1','mw-2','ss-1']},
    {status:'paid',buyer_email:'buyer2@example.com',total_amount:5000,items:[{id:'mw-1',kind:'product'}]}
  ], DEMO_EMAIL, [
    {id:'mw-1',space:'Money Wise'}, {id:'mw-2',space:'Money Wise'}, {id:'ss-1',space:'Self Space'}
  ]);
  assert.equal(result.amount,15000);
  assert.equal(result.spaceCounts.get('Money Wise'),2);
  assert.equal(result.spaceCounts.get('Self Space'),1);
  assert.equal(result.counts.get('mw-1'),2);
  assert.equal(result.counts.get('mw-2'),1);
  assert.equal(result.spaceRevenue.get('Money Wise'),5000);
  assert.equal(result.unallocatedAmount,10000);
});

test('single-space bundle counts its discounted paid amount once for that space', () => {
  const result = summarizePaidOrders([
    {status:'paid',buyer_email:'buyer@example.com',total_amount:7200,
      items:[{kind:'bundling',id:'bnd-mw',price:8000,product_ids:['mw-1','mw-2']}],
      fulfilled_product_ids:['mw-1','mw-2']}
  ], DEMO_EMAIL,[{id:'mw-1',space:'Money Wise'},{id:'mw-2',space:'Money Wise'}]);
  assert.equal(result.spaceRevenue.get('Money Wise'),7200);
  assert.equal(result.unallocatedAmount,0);
  assert.equal([...result.spaceRevenue.values()].reduce((a,b)=>a+b,0)+result.unallocatedAmount,result.amount);
});
