import { summarizeStock } from '../lib/stock'
import test from 'node:test'
import assert from 'node:assert/strict'
import { organizationWeek, localMidnight } from '../lib/timezone'
import { finishedLogUnits, productionRate, quantityPresets } from '../lib/inventory'

test('organization week changes at local Monday midnight, including DST', () => {
  const zone = 'America/New_York'
  const spring = organizationWeek(new Date('2026-03-09T03:59:59Z'), zone)
  assert.equal(spring.start.toISOString(), '2026-03-02T05:00:00.000Z')
  assert.equal(spring.end.toISOString(), '2026-03-09T04:00:00.000Z')
  assert.equal(organizationWeek(spring.end, zone).start.getTime(), spring.end.getTime())
  assert.equal(localMidnight('2026-11-01', zone, 1).toISOString(), '2026-11-02T05:00:00.000Z')
  assert.equal(organizationWeek(new Date('2026-12-20T16:00:00Z'), 'Asia/Tokyo').start.toISOString(), '2026-12-20T15:00:00.000Z')
})

test('activity at earlier stations does not add to finished output or throughput', () => {
  const steps = [{id:'fill',name:'Fill',order:1,type:'COUNT'}, {id:'box',name:'Pack',order:2,type:'COUNT'}, {id:'skip',name:'[Skipped] Ship',order:3,type:'COUNT'}]
  const units = (id:string, quantity:number, unitRatio=1) => finishedLogUnits({quantity, batchStepId:id, batchStep:{unitRatio,batch:{steps}}})
  assert.equal(units('fill',350),0)
  assert.equal(units('skip',5),0)
  assert.equal(units('box',4,20),80)
  assert.equal(productionRate(80, 4),20)
  assert.equal(productionRate(80, 0),null)
  assert.equal(productionRate(0, 4),0)
})

test('quantity shortcuts never duplicate Rest or Same as last', () => {
  assert.deepEqual(quantityPresets(25, 25), [])
  assert.deepEqual(quantityPresets(100, 50), [25])
  assert.deepEqual(quantityPresets(null, 25), [50,100])
})

test('stock combines all batches, final counts, removals and corrections by product', () => {
  const batch = {
    id: 'a', name: 'Batch A', baseUnit: 'bags', status: 'ACTIVE',
    recipe: { id: 'r', name: 'Bags', brand: null }, product: null,
    steps: [
      { name: 'Fill', order: 1, type: 'COUNT', completedQuantity: 350, unitRatio: 1 },
      { name: 'Box', order: 2, type: 'COUNT', completedQuantity: 2, unitRatio: 10 },
    ],
    removals: [{ quantity: 5 }],
  }
  const batches = [batch, { ...batch, id: 'b', status: 'COMPLETED' }, {
    ...batch, id: 'c', product: { ...batch.recipe, id: 'p' },
  }]
  const rows = summarizeStock(batches, [
    { recipeId: 'r', productId: null, quantityDelta: -4 },
    { recipeId: 'r', productId: 'p', quantityDelta: -15 },
  ])
  assert.deepEqual(rows.map(row => row.onHand), [26, 0])
  assert.equal(rows[0].batches.length, 2)
})
