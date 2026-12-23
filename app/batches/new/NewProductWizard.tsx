'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { recipeError, reorderSteps, sameName, splitNames } from '@/lib/catalog'
import Draft, { clearDraft } from './Draft'
import { useEffect, useMemo, useState } from 'react'
import { ChevronDownIcon, ChevronUpIcon, PlusIcon, XMarkIcon } from '@heroicons/react/24/solid'
import { haptic } from '@/lib/haptic'
import { baseStepsForCategory, categoryLabel, PROCESSING_CATEGORIES, type ProcessingCategory } from '@/lib/processingCategories'

export type NewBatchRecipe = {
  id: string
  name: string
  description: string | null
  baseUnit: string
  category?: string
  units: { id: string; name: string; ratio: number }[]
  products: { id: string; name: string; brand: string | null; unitsPerCase: number | null; materialWeightGrams: number | null; variations: { id: string; name: string }[] }[]
  steps: { isOutput?: boolean; dependsOnOrder?: number | null; id: string; name: string; order: number; notes: string | null; type: string; entryUnit?: string | null; unit?: { name: string } | null; materials?: { name: string; quantityPerUnit: number; unit: string }[] }[]
}

type StepDraft = { isOutput?: boolean; dependsOnOrder?: number | null; name: string; notes: string; type: 'CHECK' | 'COUNT' | 'ENTRY'; entryUnit: string; unitName: string; materials: { name: string; quantityPerUnit: number; unit: string }[] }

function suggestedBaseUnit(category: ProcessingCategory) {
  if (category === 'FLOWER') return 'Jars'
  if (category === 'VAPE') return 'Cartridges'
  if (category === 'PRE_ROLL') return 'Pre-rolls'
  if (category === 'PRE_ROLL_PACK') return 'Packs'
  return 'Units'
}

function categorySteps(category: ProcessingCategory): StepDraft[] {
  const defaults = baseStepsForCategory(category)
  if (!defaults.length) return [{ name: '', notes: '', type: 'COUNT', entryUnit: 'g', unitName: '', materials: [] }]
  return defaults.map(step => ({
    name: step.name,
    notes: step.notes,
    type: step.type,
    entryUnit: step.entryUnit,
    unitName: step.unitName,
    materials: step.materials,
  }))
}

export default function NewProductWizard({ recipes, knownBrands, onCancel, onCreated, userKey }: {
  userKey: string
  recipes: NewBatchRecipe[]
  knownBrands: string[]
  onCancel: () => void
  onCreated: (recipe: NewBatchRecipe, productId: string, variationId: string) => void
}) {
  const params = useSearchParams()
  const router = useRouter()
  const [usingDraft, setUsingDraft] = useState(false)
  const key = 'item-draft-' + userKey
  const [page, setPage] = useState(1)
  const [size, setSize] = useState('')
  const [category, setCategory] = useState<ProcessingCategory>('OTHER')
  const [brand, setBrand] = useState(params.get('brand') || '')
  const [productName, setProductName] = useState('')
  const [variationName, setVariationName] = useState('')
  const [baseUnit, setBaseUnit] = useState('Units')
  const [materialWeightGrams, setMaterialWeightGrams] = useState('')
  const [source, setSource] = useState<'category' | 'copy' | 'blank'>('category')
  const [copyRecipeId, setCopyRecipeId] = useState('')
  const [steps, setSteps] = useState<StepDraft[]>(categorySteps('OTHER'))
  const [units, setUnits] = useState<{ name: string; ratio: number }[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const copyOptions = useMemo(() => recipes.flatMap(recipe => recipe.products.map(product => ({ recipe, product })))
    .sort((a, b) => `${a.product.brand || ''} ${a.product.name}`.localeCompare(`${b.product.brand || ''} ${b.product.name}`)), [recipes])

  const chooseCategory = (next: ProcessingCategory) => {
    if (steps.some(step => step.name.trim()) && !window.confirm('Replace the current workflow steps with category defaults?')) return
    setCategory(next)
    setBaseUnit(suggestedBaseUnit(next))
    setSource('category')
    setCopyRecipeId('')
    setUnits([])
    setSteps(categorySteps(next))
    haptic('light')
  }

  const chooseSource = (next: 'category' | 'copy' | 'blank') => {
    if (steps.some(step => step.name.trim()) && !window.confirm('Replace the current workflow? Existing step edits will be discarded.')) return
    setSource(next)
    if (next === 'copy') { setCopyRecipeId(''); setSteps([]); setUnits([]) }
    if (next === 'category') {
      setCopyRecipeId('')
      setUnits([])
      setSteps(categorySteps(category))
    }
    if (next === 'blank') {
      setCopyRecipeId('')
      setUnits([])
      setSteps([{ name: '', notes: '', type: 'COUNT', entryUnit: 'g', unitName: '', materials: [] }])
    }
  }

  const copyWorkflow = (recipeId: string) => {
    setCopyRecipeId(recipeId)
    const recipe = recipes.find(item => item.id === recipeId)
    if (!recipe) return
    setCategory((recipe.category as ProcessingCategory) || 'OTHER')
    setBaseUnit(recipe.baseUnit)
    setUnits(recipe.units.map(unit => ({ name: unit.name, ratio: unit.ratio })))
    setSteps(recipe.steps.map(step => ({ isOutput: step.isOutput, dependsOnOrder: step.dependsOnOrder, name: step.name, notes: step.notes || '', type: step.type as StepDraft['type'], entryUnit: step.entryUnit || 'g', unitName: step.unit?.name || '', materials: step.materials || [] })))
  }

  useEffect(() => {
    const original = copyOptions.find(o => o.product.id === params.get('copy'))
    if (!original) return
    const p = original.product
    setBrand(p.brand || '')
    setProductName(p.name + ' copy')
    setMaterialWeightGrams(String(p.materialWeightGrams || ''))
    setSize(String(p.unitsPerCase || ''))
    setVariationName(p.variations.map(v => v.name).join(', '))
    setSource('copy')
    copyWorkflow(original.recipe.id)
  }, [copyOptions, params])

  const suggestion = [materialWeightGrams && materialWeightGrams + 'g', category !== 'OTHER' && categoryLabel(category), baseUnit !== 'Units' && baseUnit].filter(Boolean).join(' ')
  const duplicateItem = copyOptions.some(o => sameName(o.product.name, productName) && sameName(o.product.brand || '', brand))
  const variations = splitNames(variationName)
  const updateStep = (index: number, patch: Partial<StepDraft>) => setSteps(current => current.map((step, itemIndex) => itemIndex === index ? { ...step, ...patch } : step))
  const moveStep = (index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= steps.length) return
    setSteps(current => reorderSteps(current, index, target))
  }

  const save = async (continueToBatch: boolean) => {
    if (saving) return
    if (source === 'copy' && !copyRecipeId) { setError('Select a workflow to copy'); return }
    const invalid = recipeError(steps, units)
    if (invalid) { setError(invalid); return }
    if (duplicateItem) { setError('This item already exists under this brand.'); return }
    const cleanSteps = steps.filter(step => step.name.trim())
    if (!brand.trim() || !productName.trim()) { setError('Add the brand and product name'); return }
    if (!variations.length || variations.some(v => v.length > 120)) { setError('Add the first strain, flavor, or variation'); return }
    if (!baseUnit.trim()) { setError('Enter what this product counts'); return }
    if (materialWeightGrams.trim() && (!Number.isFinite(Number(materialWeightGrams)) || Number(materialWeightGrams) <= 0)) { setError('Material weight must be greater than 0'); return }
    if (!cleanSteps.length) { setError('Add at least one production step'); return }
    const duplicate = cleanSteps.find((step, index) => cleanSteps.findIndex(candidate => candidate.name.trim().toLowerCase() === step.name.trim().toLowerCase()) !== index)
    if (duplicate) { setError(`Step names must be unique: ${duplicate.name.trim()}`); return }

    setSaving(true); setError('')
    try {
      const response = await fetch('/api/recipes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `${brand.trim()} · ${productName.trim()}`,
          baseUnit: baseUnit.trim(),
          category,
          units,
          products: [{ name: productName.trim(), brand: brand.trim(), materialWeightGrams: materialWeightGrams || null, unitsPerCase: size ? Number(size) : null, variations }],
          steps: cleanSteps.map(step => ({ isOutput: step.isOutput, dependsOnOrder: step.dependsOnOrder, name: step.name.trim(), notes: step.notes.trim() || undefined, type: step.type, entryUnit: step.type === 'ENTRY' ? step.entryUnit || 'g' : undefined, unitName: step.type === 'COUNT' ? step.unitName || undefined : undefined, materials: step.materials })),
        }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) { setError(data.error || 'Unable to create product'); return }
      const recipe = data.recipe as NewBatchRecipe
      const product = recipe.products[0]
      const variation = product?.variations.find(v => sameName(v.name, variations[0]))
      if (!product || !variation) { setError('Product was created without its first variation'); return }
      haptic('medium')
      if (usingDraft) clearDraft(key)
      if (!continueToBatch) { router.push('/products?item=' + product.id); return }
      onCreated(recipe, product.id, variation.id)
    } catch {
      setError('Connection error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <fieldset disabled={saving} aria-busy={saving} className="min-w-0 space-y-5 rounded-2xl border border-emerald-500/25 bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div><h2 className="text-base font-semibold text-foreground">Set up an item</h2><p className="mt-1 text-xs text-muted-foreground">Save its normal steps, then start the first batch.</p></div>
        <button type="button" onClick={onCancel} disabled={saving} className="bf-btn bf-btn-ghost bf-btn-sm">Cancel</button>
      </div>

      <Draft storageKey={key} onSave={() => setUsingDraft(true)} value={{ category, brand, productName, variationName, baseUnit, size, materialWeightGrams, source, copyRecipeId, steps, units }} resume={d => {
        setUsingDraft(true); setCategory(d.category); setBrand(d.brand); setProductName(d.productName); setVariationName(d.variationName)
        setBaseUnit(d.baseUnit); setSize(d.size); setMaterialWeightGrams(d.materialWeightGrams)
        setSource(d.source); setCopyRecipeId(d.copyRecipeId); setSteps(d.steps); setUnits(d.units); setPage(1)
      }} />
      {page === 1 ? <>
      <div>
        <p className="mb-2 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">1. Category</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{PROCESSING_CATEGORIES.map(option => <button key={option.value} aria-pressed={category === option.value} type="button" onClick={() => chooseCategory(option.value)} className={`bf-select-btn justify-center ${category === option.value ? 'bf-select-btn-active' : ''}`}>{option.label}</button>)}</div>
      </div>

      <div className="space-y-2">
        <p className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground">2. Item</p>
        <label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">Brand</span><input value={brand} onChange={event => setBrand(event.target.value.slice(0, 100))} list="new-product-brand-options" placeholder="Brand" className="min-h-[48px] w-full rounded-xl border border-input bg-muted px-3 text-base text-foreground" /></label>
        <datalist id="new-product-brand-options">{knownBrands.map(value => <option key={value} value={value} />)}</datalist>
        <label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">Item name</span><input value={productName} onChange={event => setProductName(event.target.value.slice(0, 120))} placeholder="Product — e.g. 3.5g Jar" className="min-h-[48px] w-full rounded-xl border border-input bg-muted px-3 text-base text-foreground" /></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block min-w-0 text-xs">Items per case (optional)<input type="number" min="1" className="catalog-field" value={size} onChange={e => setSize(e.target.value)} /></label>
          <label className="block min-w-0 min-w-0"><span className="block basis-full text-xs font-medium text-muted-foreground">Counted unit</span><input value={baseUnit} onChange={event => setBaseUnit(event.target.value.slice(0, 40))} placeholder="Count as — Jars" className="min-h-[48px] min-w-0 rounded-xl border border-input bg-muted px-3 text-base text-foreground" /></label>
        </div>
        <label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">Material per finished item (g, optional)</span><input type="number" inputMode="decimal" min="0.01" step="0.01" value={materialWeightGrams} onChange={event => setMaterialWeightGrams(event.target.value)} placeholder="Material per finished unit in grams (optional)" className="min-h-[48px] w-full rounded-xl border border-input bg-muted px-3 text-base text-foreground" /></label>
        {suggestion && suggestion !== productName && <button className="bf-btn bf-btn-secondary bf-btn-sm" onClick={() => setProductName(suggestion)}>Use name “{suggestion}”</button>}
        {duplicateItem && <p role="alert">Item already exists under this brand.</p>}
        <label className="block text-xs">Variations · strains or flavors<textarea className="catalog-field" placeholder="One per line or separated by commas" value={variationName} onChange={e => setVariationName(e.target.value)} /></label>
        {variations.length < variationName.split(/[,\n]/).filter(s => s.trim()).length && <p>Duplicate names will be combined.</p>}
      </div>
      <button className="bf-btn bf-btn-primary w-full" onClick={() => {
        if (!brand.trim() || !productName.trim() || !baseUnit.trim() || !variations.length || variations.some(v => v.length > 120)) { setError('Enter a brand, item, counted unit and at least one variation (120 characters each).'); return }
        if (size && (!Number.isSafeInteger(Number(size)) || Number(size) <= 0)) { setError('Enter a positive whole number per case.'); return }
        setError(''); setPage(2); window.scrollTo(0, 0)
      }} disabled={duplicateItem}>Next · Production steps →</button>
      </> : <>
      <button className="bf-btn bf-btn-secondary" onClick={() => { setError(''); setPage(1) }}>← {brand} · {productName}</button>
      <div>
        <p className="mb-2 block text-xs font-semibold uppercase tracking-wider text-muted-foreground">3. Start the steps from</p>
        <div className="grid grid-cols-3 gap-2">
          <button type="button" aria-pressed={source === 'category'} onClick={() => chooseSource('category')} className={`bf-select-btn justify-center px-2 text-xs ${source === 'category' ? 'bf-select-btn-active' : ''}`}>{categoryLabel(category)} base</button>
          <button type="button" aria-pressed={source === 'copy'} onClick={() => chooseSource('copy')} className={`bf-select-btn justify-center px-2 text-xs ${source === 'copy' ? 'bf-select-btn-active' : ''}`}>Copy item</button>
          <button type="button" aria-pressed={source === 'blank'} onClick={() => chooseSource('blank')} className={`bf-select-btn justify-center px-2 text-xs ${source === 'blank' ? 'bf-select-btn-active' : ''}`}>Start blank</button>
        </div>
        {source === 'copy' && <label className="block min-w-0 mt-2 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">Workflow to copy</span><select value={copyRecipeId} onChange={event => copyWorkflow(event.target.value)} className="mt-2 min-h-[48px] w-full rounded-xl border border-input bg-muted px-3 text-base text-foreground"><option value="">Choose a product to copy…</option>{copyOptions.map(({ recipe, product }) => <option key={product.id} value={recipe.id}>{product.brand ? `${product.brand} · ` : ''}{product.name}</option>)}</select></label>}
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between"><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">4. Normal production steps</p><span className="text-xs text-muted-foreground">{steps.filter(step => step.name.trim()).length} steps</span></div>
        <div className="space-y-2">
          {steps.map((step, index) => <div key={index} className="rounded-xl border border-border bg-muted/25 p-3">
            <div className="flex gap-2">
              <span className="flex h-10 w-8 shrink-0 items-center justify-center text-xs font-bold text-muted-foreground">{index + 1}</span>
              <label className="block min-w-0 min-w-0 flex-1"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Step name ${index + 1}`} </span><input value={step.name} onChange={event => updateStep(index, { name: event.target.value })} placeholder="Step name" className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-input bg-card px-3 text-base text-foreground" /></label>
              <button type="button" onClick={() => setSteps(current => reorderSteps(current, index))} aria-label={`Remove step ${index + 1}`} className="bf-icon-btn bf-icon-btn-danger"><XMarkIcon className="h-4 w-4" /></button>
            </div>
            <div className="mt-2 grid grid-cols-[1fr_auto_auto] gap-2 pl-10">
              <label className="block min-w-0 "><span className="block basis-full text-xs font-medium text-muted-foreground">{`Step type ${index + 1}`} </span><select value={step.type} onChange={event => updateStep(index, { type: event.target.value as StepDraft['type'], isOutput: false, unitName: '' })} className="min-h-[40px] rounded-lg border border-input bg-card px-2 text-sm text-foreground"><option value="COUNT">Count</option><option value="CHECK">Confirm</option><option value="ENTRY">Record weight</option></select></label>
              <button type="button" disabled={index === 0} onClick={() => moveStep(index, -1)} aria-label="Move step up" className="bf-icon-btn"><ChevronUpIcon className="h-4 w-4" /></button>
              <button type="button" disabled={index === steps.length - 1} onClick={() => moveStep(index, 1)} aria-label="Move step down" className="bf-icon-btn"><ChevronDownIcon className="h-4 w-4" /></button>
            </div>
            {step.type === 'COUNT' && units.length > 0 && <select aria-label="Count packaging" className="catalog-field mt-2" value={step.unitName} onChange={e => updateStep(index, { unitName: e.target.value })}>
              <option value="">{baseUnit}</option>{units.map(u => <option key={u.name}>{u.name}</option>)}
            </select>}
            {(index > 0 || step.dependsOnOrder != null) && <label className="mt-2 block text-xs">Wait for
              <select className="catalog-field" value={step.dependsOnOrder ?? ''} onChange={e => updateStep(index, { dependsOnOrder: Number(e.target.value) || null })}>
                <option value="">No dependency</option>
                {step.dependsOnOrder != null && (!step.dependsOnOrder || step.dependsOnOrder > index) && <option value={step.dependsOnOrder}>Choose an earlier step</option>}
                {steps.slice(0, index).map((s, j) => <option key={j} value={j + 1}>{s.name}</option>)}
              </select>
            </label>}
            {step.type === 'ENTRY' && <label className="block min-w-0 ml-10 mt-2"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Measurement unit ${index + 1}`} </span><input value={step.entryUnit} onChange={event => updateStep(index, { entryUnit: event.target.value.slice(0, 30) })} placeholder="Measurement unit — g" style={{ width: 'calc(100% - 2.5rem)' }} className="ml-10 mt-2 min-h-[40px] rounded-lg border border-input bg-card px-3 text-sm text-foreground" /></label>}
            <label className="block min-w-0 ml-10 mt-2"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Instructions (optional) ${index + 1}`} </span><input value={step.notes} onChange={event => updateStep(index, { notes: event.target.value })} placeholder="Instructions (optional)" style={{ width: 'calc(100% - 2.5rem)' }} className="ml-10 mt-2 min-h-[40px] rounded-lg border border-input bg-card px-3 text-sm text-foreground" /></label>
          </div>)}
        </div>
        <button type="button" onClick={() => setSteps(current => [...current, { name: '', notes: '', type: 'COUNT', entryUnit: 'g', unitName: '', materials: [] }])} className="bf-btn bf-btn-secondary mt-3 w-full border-dashed"><PlusIcon className="h-4 w-4" /> Add step</button>
      </div>

      <label className="block text-sm">Which count adds finished stock?
        <select className="catalog-field" value={steps.findIndex(s => s.isOutput)} onChange={e => setSteps(steps.map((s, i) => ({ ...s, isOutput: i === Number(e.target.value) })))}>
          <option value={-1}>Last count (automatic)</option>
          {steps.map((s, i) => s.type === 'COUNT' && <option key={i} value={i}>{s.name}</option>)}
        </select>
      </label>
      <button type="button" onClick={() => save(false)} className="bf-btn bf-btn-secondary w-full">Save item only</button>
      <button type="button" onClick={() => save(true)} className="bf-btn bf-btn-success w-full">Save item & continue to batch</button>
      </>}
      {error && <p role="alert" className="rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
    </fieldset>
  )
}
