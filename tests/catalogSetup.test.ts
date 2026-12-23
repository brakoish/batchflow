import test from 'node:test'
import assert from 'node:assert/strict'
import { getProducedBaseUnits, finishedLogUnits } from '../lib/inventory'
import { matchesItem, caseBreakdown, splitNames, recipeError, dependencyLimit, sameName, reorderSteps, violatesLink } from '../lib/catalog'

test('catalog searches any word order across brand, item, weight, category and strain', () => {
  const item = { name: 'Ground', brand: 'Acme', materialWeightGrams: 14, variations: [{ name: 'Blue Dream' }] }
  assert.ok(matchesItem(item, 'FLOWER', 'dream 14 g acme'))
  assert.ok(matchesItem(item, 'FLOWER', 'flower BLUE'))
  assert.ok(!matchesItem(item, 'FLOWER', 'red'))
  assert.ok(sameName(' ACME  Farms ', 'acme farms'))
  assert.deepEqual(splitNames('Blue, Red\n blue,  Lime  OG '), ['Blue', 'Red', 'Lime OG'])
})

test('case conversion keeps partial cases visible', () => {
  assert.deepEqual(caseBreakdown(125, 20), { cases: 6, loose: 5 })
  assert.equal(caseBreakdown(125, null), null)
})

test('explicit inventory station overrides last count in stock and worker totals', () => {
  const steps = [
    { id:'pack', order:1, name:'Pack', type:'COUNT', isOutput:true, completedQuantity:15 },
    { id:'box', order:2, name:'Box', type:'COUNT', completedQuantity:1, unitRatio:10 },
  ]
  assert.equal(getProducedBaseUnits(steps), 15)
  assert.equal(finishedLogUnits({batchStepId:'box',quantity:1,batchStep:{unitRatio:10,batch:{steps}}}), 0)
  assert.equal(getProducedBaseUnits(steps.map(s => ({...s, isOutput:false}))), 10)
})

test('reject incomplete steps, bad ratios, dangling dependencies or multiple outputs', () => {
  const step = {name:'Pack',type:'COUNT',isOutput:true}
  assert.match(recipeError([step, {...step,name:'Box'}],[]), /one/i)
  assert.ok(recipeError([{...step,dependsOnOrder:1}],[]))
  assert.ok(recipeError([{...step,name:''}],[]))
  assert.ok(recipeError([{...step,type:'ENTRY'}],[]))
  assert.ok(recipeError([{...step,unitName:'Box'}],[]))
  assert.ok(recipeError([step],[{name:'Box',ratio:0}]))
  assert.equal(recipeError([step,{name:'Label',type:'COUNT',dependsOnOrder:1}],[]),'')
})

test('linked quantities use base units and independent steps remain available', () => {
  const prior={name:'Pack',recipeStepId:'a',type:'COUNT',status:'IN_PROGRESS',completedQuantity:25,unitRatio:1}
  const step={...prior,recipeStepId:'b',name:'Box',unitRatio:10,completedQuantity:1}
  assert.equal(dependencyLimit(step,[prior]), null)
  assert.equal(dependencyLimit({...step,dependsOnRecipeStepId:'a'},[prior]), 1)
  assert.equal(dependencyLimit({...step,dependsOnRecipeStepId:'a'},[{...prior,type:'CHECK'}]), 0)
})

test('moving a linked step keeps the correct parent and removing it forces review', () => {
  const pack = { name: 'Pack', dependsOnOrder: null }
  const steps = [pack, { ...pack, name: 'Record' }, { name: 'Label', dependsOnOrder: 1 }]
  assert.equal(reorderSteps(steps, 0, 1)[2].dependsOnOrder, 2)
  assert.ok(recipeError(reorderSteps(steps, 0), []))
  assert.ok(recipeError(reorderSteps(steps, 2, 0), []))
})

test('corrections cannot invalidate linked counts and open batches can reach their checks', () => {
  const pack = { name: 'Pack', recipeStepId: 'p', status: 'IN_PROGRESS', type: 'COUNT', completedQuantity: 100, targetQuantity: null }
  const box = { ...pack, name: 'Box', recipeStepId: 'b', dependsOnRecipeStepId: 'p', completedQuantity: 50 }
  assert.equal(violatesLink([pack, box], pack, 49), true)
  assert.equal(violatesLink([pack, box], box, 101), true)
  assert.equal(violatesLink([pack, box], pack, 51), false)
  assert.equal(dependencyLimit({ ...box, type: 'CHECK' }, [pack]), null)
})
