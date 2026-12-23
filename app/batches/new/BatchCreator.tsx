'use client'

import { useState, useRef, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { caseBreakdown, matchesItem, sameName } from '@/lib/catalog'
import { PROCESSING_CATEGORIES } from '@/lib/processingCategories'
import usePins from '@/app/products/usePins'
import Draft, { clearDraft } from './Draft'
import { CheckIcon, PlusIcon } from '@heroicons/react/24/solid'
import { haptic } from '@/lib/haptic'
import { emitBatchChanged } from '@/lib/batchEvents'
import NewProductWizard, { type NewBatchRecipe } from './NewProductWizard'

type Recipe = NewBatchRecipe

type Worker = { id: string; name: string }
type WorkTeam = { id: string; name: string; members: { workerId: string }[] }

type TargetMode = 'base' | string

function formatAmount(value: number) {
  return Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 4 })
}

type Previous = {
  productId: string | null; recipeId: string; variationId: string | null; targetQuantity: number | null
  assignments: { workerId: string }[]; leadWorkerId: string | null
}

export default function BatchCreator({ recipes, workers, teams, recent, source, userKey }: {
  recipes: Recipe[]; workers: Worker[]; teams: WorkTeam[]; recent: Previous[]; source: Previous | null; userKey: string
}) {
  const params = useSearchParams()
  const [usingDraft, setUsingDraft] = useState(false)
  const draftKey = 'batch-draft-' + userKey
  const { pins } = usePins(userKey)
  const [category, setCategory] = useState('')
  const [sort, setSort] = useState('all')
  const initialItem = source?.productId || params.get('item')
  const initial = recipes.find(r => initialItem ? r.products.some(p => p.id === initialItem) : r.id === source?.recipeId && !r.products.length)
  const item = initial?.products.find(p => p.id === initialItem)
  const variation = item?.variations.find(v => v.id === source?.variationId)
  const [recipeOptions, setRecipeOptions] = useState(recipes)
  const [selectedId, setSelectedId] = useState(initial?.id || '')
  const [name, setName] = useState([item?.name || initial?.name, variation?.name].filter(Boolean).join(' · '))
  const [productId, setProductId] = useState(item?.id || '')
  const [variationId, setVariationId] = useState(variation?.id || '')
  const [batchType, setBatchType] = useState<'fixed' | 'open'>(source && initial && !source.targetQuantity ? 'open' : 'fixed')
  const [targetQuantity, setTargetQuantity] = useState('')
  const [targetMode, setTargetMode] = useState<TargetMode>('base')
  const [targetInput, setTargetInput] = useState(initial && source?.targetQuantity ? String(source.targetQuantity) : '')
  const [priority, setPriority] = useState<'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'>('NORMAL')
  const [selectedDueDate, setSelectedDueDate] = useState<string | null>(null)
  const [selectedWorkers, setSelectedWorkers] = useState<string[]>([])
  const [leadWorkerId, setLeadWorkerId] = useState('')
  const [metrcBatchId, setMetrcBatchId] = useState('')
  const [lotNumber, setLotNumber] = useState('')
  const [strain, setStrain] = useState(variation?.name || '')
  const [packageTag, setPackageTag] = useState('')
  const [notes, setNotes] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [teamFeedback, setTeamFeedback] = useState('')
  const [showMetrc, setShowMetrc] = useState(false)
  const [setupMode, setSetupMode] = useState<'existing' | 'new'>(params.has('new') || params.has('copy') ? 'new' : 'existing')
  const [productQuery, setProductQuery] = useState('')
  const [addingVariation, setAddingVariation] = useState(false)
  const [newVariationName, setNewVariationName] = useState('')
  const [variationSaving, setVariationSaving] = useState(false)
  const [knownBrands, setKnownBrands] = useState<string[]>([])
  const router = useRouter()

  useEffect(() => {
    fetch('/api/brands', { cache: 'no-store' }).then((response) => response.ok ? response.json() : { brands: [] }).then((data) => setKnownBrands(Array.isArray(data.brands) ? data.brands : [])).catch(() => setKnownBrands([]))
  }, [])

  const nameRef = useRef<HTMLInputElement>(null)
  const qtyRef = useRef<HTMLInputElement>(null)

  const selected = recipeOptions.find((r) => r.id === selectedId)
  const selectedProduct = selected?.products.find(product => product.id === productId)
  const productOptions = recipeOptions.flatMap(recipe => recipe.products.map(product => ({ recipe, product })))
    .filter(({ recipe, product }) => matchesItem(product, recipe.category || '', productQuery) && (!category || recipe.category === category))
    .filter(({ product }) => sort === 'all' || (sort === 'pins' ? pins.includes(product.id) : recent.some(b => b.productId === product.id)))
  const rank = (id: string) => {
    if (sort === 'popular') return -recent.filter(b => b.productId === id).length
    if (sort === 'recent') return recent.findIndex(b => b.productId === id)
    return pins.includes(id) ? -1 : 0
  }
  productOptions.sort((a, b) => rank(a.product.id) - rank(b.product.id) || [a.product.brand, a.product.name].join(' ').localeCompare([b.product.brand, b.product.name].join(' ')))
  const last = source && source.productId === productId ? source : recent.find(b => productId ? b.productId === productId : b.recipeId === selectedId)
  const eligible = workers.filter(w => last?.assignments.some(a => a.workerId === w.id))
  const units = selected?.units.map(u => selectedProduct?.unitsPerCase && /^cases?$/i.test(u.name.trim()) ? { ...u, ratio: selectedProduct.unitsPerCase } : u) || []
  const caseSize = selectedProduct?.unitsPerCase || units.find(u => /^cases?$/i.test(u.name.trim()) && Number.isInteger(u.ratio))?.ratio
  const fixedTargetInvalid = batchType === 'fixed' && (!targetQuantity || parseInt(targetQuantity) <= 0)
  const targetUnit = units.find(unit => unit.id === targetMode)
  const targetInputNumber = parseFloat(targetInput)
  const calculatedTarget = batchType === 'fixed' && Number.isFinite(targetInputNumber) && targetInputNumber > 0
    ? targetMode === 'base'
      ? Math.floor(targetInputNumber)
      : Math.floor(targetInputNumber * (targetUnit?.ratio || 1))
    : 0
  const targetModeLabel = targetMode === 'base' ? selected?.baseUnit : targetUnit?.name
  const targetHelp = batchType === 'fixed' && targetMode !== 'base' && targetUnit
    ? targetUnit.ratio >= 1
      ? `1 ${targetUnit.name} = ${formatAmount(targetUnit.ratio)} ${selected?.baseUnit || 'base units'}`
      : `${formatAmount(1 / targetUnit.ratio)} ${targetUnit.name} = 1 ${selected?.baseUnit || 'base unit'}`
    : ''

  const breakdown = caseBreakdown(calculatedTarget, caseSize)
  function setCases(cases: number, loose: number) {
    if (!caseSize || cases < 0 || loose < 0 || !Number.isInteger(cases) || !Number.isInteger(loose)) return
    setTargetMode('base')
    setTargetInput(String(cases * caseSize + loose))
  }
  const draft = { name, selectedId, productId, variationId, strain, batchType, targetInput, targetMode, priority, selectedDueDate, selectedWorkers, leadWorkerId, notes, metrcBatchId, lotNumber, packageTag }
  type BatchDraft = typeof draft
  function resume(d: BatchDraft) {
    const recipe = recipeOptions.find(r => r.id === d.selectedId)
    const product = recipe?.products.find(p => p.id === d.productId)
    if (!recipe || ((d.productId || recipe.products.length) && !product) || (d.variationId && !product?.variations.some(v => v.id === d.variationId)) || (d.targetMode !== 'base' && !recipe.units.some(u => u.id === d.targetMode))) {
      setError('Draft setup changed. Choose an active item or discard the draft.')
      return
    }
    setUsingDraft(true); setSelectedId(d.selectedId); setProductId(d.productId); setVariationId(d.variationId); setName(d.name); setStrain(d.strain)
    setBatchType(d.batchType); setTargetInput(d.targetInput); setTargetMode(d.targetMode)
    setSelectedWorkers(d.selectedWorkers.filter(id => workers.some(w => w.id === id)))
    setLeadWorkerId(d.leadWorkerId); setNotes(d.notes); setPriority(d.priority); setSelectedDueDate(d.selectedDueDate)
    setMetrcBatchId(d.metrcBatchId); setLotNumber(d.lotNumber); setPackageTag(d.packageTag); setError('')
  }

  const chooseProduct = (recipe: Recipe, product: Recipe['products'][number]) => {
    setSelectedId(recipe.id)
    setProductId(product.id)
    setVariationId('')
    setStrain('')
    setName(product.name)
    setProductQuery('')
    haptic('light')
  }

  const addVariation = async () => {
    if (!selectedProduct || !newVariationName.trim()) return
    const match = selectedProduct.variations.find(v => sameName(v.name, newVariationName))
    if (match) {
      setVariationId(match.id); setStrain(match.name); setName(selectedProduct.name + ' · ' + match.name)
      setNewVariationName(''); setAddingVariation(false); setError('Already listed. Selected the existing variation.')
      return
    }
    setVariationSaving(true); setError('')
    try {
      const res = await fetch(`/api/products/${selectedProduct.id}/variations`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: newVariationName }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || 'Unable to add variation'); return }
      setRecipeOptions(current => current.map(recipe => recipe.id !== selectedId ? recipe : { ...recipe, products: recipe.products.map(product => product.id !== selectedProduct.id ? product : { ...product, variations: [...product.variations.filter(variation => variation.id !== data.variation.id), data.variation].sort((a, b) => a.name.localeCompare(b.name)) }) }))
      setVariationId(data.variation.id); setStrain(data.variation.name); setName(`${selectedProduct.name} · ${data.variation.name}`); setNewVariationName(''); setAddingVariation(false)
      haptic('medium')
    } catch { setError('Connection error') }
    finally { setVariationSaving(false) }
  }

  useEffect(() => {
    if (batchType !== 'fixed') return
    setTargetQuantity(calculatedTarget > 0 ? String(calculatedTarget) : '')
  }, [batchType, calculatedTarget])


  useEffect(() => {
    if (leadWorkerId && !selectedWorkers.includes(leadWorkerId)) setLeadWorkerId('')
  }, [selectedWorkers, leadWorkerId])

  const toggleWorker = (id: string) => {
    haptic('light')
    setSelectedWorkers(prev =>
      prev.includes(id) ? prev.filter(w => w !== id) : [...prev, id]
    )
  }

  const handleSubmit = async () => {
    if (loading) return
    if (!selectedId) { setError('Pick an item'); return }
    if (selected?.products.length && !productId) { setError('Pick the finished item'); return }
    if (selectedProduct && !variationId) { setError('Pick or add a variation'); return }
    if (!name.trim()) { setError('Give this batch a name'); nameRef.current?.focus(); return }
    if (batchType === 'fixed' && (!targetQuantity || parseInt(targetQuantity) <= 0)) { setError('Enter a quantity'); qtyRef.current?.focus(); return }

    const dueDate = selectedDueDate || undefined

    haptic('medium')
    setLoading(true); setError('')
    try {
      const res = await fetch('/api/batches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipeId: selectedId, productId: productId || undefined, variationId: variationId || undefined, name,
          targetQuantity: batchType === 'open' ? null : parseInt(targetQuantity),
          priority,
          dueDate,
          workerIds: selectedWorkers.length > 0 ? selectedWorkers : undefined,
          leadWorkerId: leadWorkerId || undefined,
          metrcBatchId: metrcBatchId || undefined, lotNumber: lotNumber || undefined,
          strain: strain || undefined, packageTag: packageTag || undefined,
          notes: notes.trim() || undefined,
        }),
      })
      if (!res.ok) { setError((await res.json()).error); return }
      const data = await res.json()
      if (usingDraft) clearDraft(draftKey)
      emitBatchChanged(data.batch?.id, 'create')
      router.push(`/batches/${data.batch.id}`)
    } catch { setError('Connection error') }
    finally { setLoading(false) }
  }

  return (
    <fieldset disabled={loading || variationSaving} aria-busy={loading || variationSaving} className={`min-w-0 space-y-8 ${selected ? 'pb-28 sm:pb-0' : ''}`}>

      {!selected && setupMode === 'existing' && <Draft<BatchDraft> storageKey={draftKey} resume={resume} />}
      {setupMode === 'new' && !selected && <NewProductWizard userKey={userKey} recipes={recipeOptions} knownBrands={knownBrands} onCancel={() => setSetupMode('existing')} onCreated={(recipe, nextProductId, nextVariationId) => {
        setRecipeOptions(current => [...current, recipe])
        setSelectedId(recipe.id)
        setProductId(nextProductId)
        setVariationId(nextVariationId)
        const product = recipe.products.find(item => item.id === nextProductId)!
        const variation = product.variations.find(item => item.id === nextVariationId)!
        setStrain(variation.name)
        setName(`${product.name} · ${variation.name}`)
        setKnownBrands(current => [...new Set([...current, product.brand].filter(Boolean) as string[])].sort())
      }} />}

      {setupMode === 'existing' && !selected && <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Select an item</h2>
          <button onClick={() => setSetupMode('new')} className="bf-btn bf-btn-secondary bf-btn-sm">Create new item</button>
        </div>
        <input type="search" aria-label="Search catalog" className="catalog-field" placeholder="Brand, item, variation, category or weight" value={productQuery} onChange={e => setProductQuery(e.target.value)} />
        <div className="flex gap-2">
          <select className="catalog-field" aria-label="Category" value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">All categories</option>{PROCESSING_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          <select className="catalog-field" aria-label="Show items" value={sort} onChange={e => setSort(e.target.value)}>
            <option value="all">All items</option><option value="recent">Recent</option><option value="popular">Popular</option><option value="pins">Pinned</option>
          </select>
        </div>
        {params.get('repeat') && !initial && <p>This item or recipe is unavailable. Choose an active item.</p>}
        <div className="grid gap-2">{productOptions.map(({ recipe, product }) => <button key={product.id} type="button" onClick={() => chooseProduct(recipe, product)} className="flex min-h-[58px] items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left hover:border-emerald-500/50"><span className="min-w-0"><span className="block truncate text-sm font-semibold text-foreground">{pins.includes(product.id) && "★ "}{product.brand ? `${product.brand} · ` : ''}{product.name}</span><span className="block truncate text-xs text-muted-foreground">{product.variations.length} variation{product.variations.length === 1 ? '' : 's'} · {recipe.steps.length} steps</span></span><span className="text-muted-foreground">›</span></button>)}</div>
        {recipeOptions.filter(recipe => recipe.products.length === 0).length > 0 && <section aria-label="Legacy workflows" className="space-y-2"><h3 className="font-semibold">Use a recipe without an item</h3><p className="text-sm text-muted-foreground">These batches have no catalog item or variation.</p>{recipeOptions.filter(recipe => recipe.products.length === 0).map(recipe => <button type="button" key={recipe.id} onClick={() => { setSelectedId(recipe.id); setProductId(''); setVariationId(''); setStrain(''); setName(recipe.name) }} className="bf-btn w-full justify-start">{recipe.name} · {recipe.steps.length} steps</button>)}</section>}
        {productOptions.length === 0 && <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">No matching items. Try another search or create an item.</p>}
      </section>}

      {/* ── Details (shown after recipe selection) ── */}
      {selected && !selected.steps.length && <p role="alert">Add steps to this recipe before creating a batch.</p>}
      {!selected && error && <p role="alert">{error}</p>}
      {selected && (
        <div className="space-y-5 animate-in fade-in slide-in-from-bottom-2 duration-200">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3"><div className="min-w-0"><p className="truncate text-sm font-semibold text-foreground">{selectedProduct?.brand ? `${selectedProduct.brand} · ` : ''}{selectedProduct?.name || selected.name}</p><p className="text-xs text-muted-foreground">{selected.steps.length} saved steps</p></div><button type="button" onClick={() => { setUsingDraft(false); setSelectedId(''); setProductId(''); setTargetMode('base'); setTargetInput(''); setSelectedWorkers([]); setTeamFeedback(''); setError(''); setMetrcBatchId(''); setLotNumber(''); setPackageTag(''); setNotes(''); setSelectedDueDate(null); setPriority('NORMAL'); setBatchType('fixed'); setVariationId(''); setSetupMode('existing'); setName(''); setStrain('') }} className="bf-btn bf-btn-ghost bf-btn-sm">Change</button></div>

          {selectedProduct && (
            <div>
              <div className="mb-2 flex items-center justify-between gap-3"><label className="block text-xs font-medium uppercase tracking-wider text-muted-foreground">Variation / strain</label><button type="button" onClick={() => setAddingVariation(current => !current)} className="bf-btn bf-btn-ghost bf-btn-sm"><PlusIcon className="h-4 w-4" /> New</button></div>
              <div className="grid grid-cols-2 gap-2">
                {selectedProduct.variations.map(variation => <button type="button" key={variation.id} aria-pressed={variationId === variation.id} onClick={() => { setVariationId(variation.id); setStrain(variation.name); setName(`${selectedProduct.name} · ${variation.name}`) }} className={`bf-select-btn justify-center ${variationId === variation.id ? 'bf-select-btn-active' : ''}`}>{variationId === variation.id && <CheckIcon aria-hidden="true" className="h-4 w-4" />}{variation.name}</button>)}
              </div>
              {addingVariation && <div className="mt-2 flex gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-2"><input autoFocus aria-label="New strain or flavor" value={newVariationName} onChange={event => setNewVariationName(event.target.value.slice(0, 120))} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addVariation() } }} placeholder="New strain or flavor" className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-input bg-card px-3 text-base text-foreground" /><button type="button" onClick={addVariation} disabled={variationSaving || !newVariationName.trim()} className="bf-btn bf-btn-success">{variationSaving ? 'Adding…' : 'Add'}</button></div>}
              {selectedProduct.variations.length === 0 && !addingVariation && <p className="rounded-xl border border-dashed border-border p-3 text-sm text-muted-foreground">Add the first strain, flavor, or variation for this product.</p>}
            </div>
          )}

          {/* Batch Type */}
          <div>
            <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider block mb-2">Batch type</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                aria-pressed={batchType === 'fixed'}
                onClick={() => { haptic('medium'); setBatchType('fixed') }}
                disabled={loading}
                className={`bf-select-btn ${
                  batchType === 'fixed'
                    ? 'bf-select-btn-active'
                    : ''
                }`}
              >
                {batchType === 'fixed' && <CheckIcon aria-hidden="true" className="h-4 w-4 shrink-0" />}Fixed target
              </button>
              <button
                aria-pressed={batchType === 'open'}
                onClick={() => { haptic('medium'); setBatchType('open') }}
                disabled={loading}
                className={`bf-select-btn ${
                  batchType === 'open'
                    ? 'bf-select-btn-active'
                    : ''
                }`}
              >
                {batchType === 'open' && <CheckIcon aria-hidden="true" className="h-4 w-4 shrink-0" />}Open — count as we go
              </button>
            </div>
            {batchType === 'open' && (
              <p className="text-xs text-muted-foreground mt-2">Workers will log what they produce. Mark the batch done when the run is finished.</p>
            )}
          </div>

          {/* Quantity (only shown for fixed batches) */}
          {batchType === 'fixed' && (
            <div className="rounded-xl border border-border bg-card p-4">
              <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider block mb-1.5">
                Calculate target from
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={targetMode === 'base'}
                  onClick={() => { haptic('light'); setTargetMode('base'); setTargetInput('') }}
                  disabled={loading}
                  className={`bf-select-btn justify-start ${targetMode === 'base' ? 'bf-select-btn-active' : ''}`}
                >
                  {selected.baseUnit}
                </button>
                {units.map((unit) => (
                  <button
                    key={unit.id}
                    aria-pressed={targetMode === unit.id}
                    type="button"
                    onClick={() => { haptic('light'); setTargetMode(unit.id); setTargetInput('') }}
                    disabled={loading}
                    className={`bf-select-btn justify-start ${targetMode === unit.id ? 'bf-select-btn-active' : ''}`}
                  >
                    {unit.name}
                  </button>
                ))}
              </div>

              <div className="mt-3">
                <label htmlFor="new-batch-targetInput" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground block mb-1.5">
                  Amount of {targetModeLabel || selected.baseUnit}
                </label>
                <input
                  ref={qtyRef}
                  type="number"
                  inputMode="decimal"
                  step="any"
                  id="new-batch-targetInput" value={targetInput}
                  onChange={(e) => setTargetInput(e.target.value)}
                  placeholder="0"
                  min="0"
                  className="w-full px-4 py-3 min-h-[48px] rounded-xl bg-card border-2 border-border text-foreground text-2xl font-bold tabular-nums placeholder:text-muted-foreground placeholder:font-normal placeholder:text-base focus:outline-none focus:border-emerald-500 transition-all"
                  disabled={loading}
                />
              </div>

              {targetHelp && (
                <p className="mt-2 text-xs text-muted-foreground">{targetHelp}</p>
              )}

              <div className="mt-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 px-3 py-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Batch target</p>
                <p className="text-lg font-bold tabular-nums text-foreground">
                  {calculatedTarget > 0 ? calculatedTarget.toLocaleString() : '0'} {selected.baseUnit}
                </p>
                {targetMode !== 'base' && targetInputNumber > 0 && calculatedTarget <= 0 && (
                  <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
                    Amount is less than one finished {selected.baseUnit}.
                  </p>
                )}
              </div>
              {breakdown && <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                <label>Cases of {caseSize}<input className="catalog-field" type="number" min="0" value={breakdown.cases || ''} placeholder="0" onChange={e => setCases(Number(e.target.value), breakdown.loose)} /></label>
                <label>Loose {selected.baseUnit}<input className="catalog-field" type="number" min="0" value={breakdown.loose || ''} placeholder="0" onChange={e => setCases(breakdown.cases, Number(e.target.value))} /></label>
              </div>}
            </div>
          )}
          {!!eligible.length && <button className="bf-btn bf-btn-secondary w-full !whitespace-normal" onClick={() => {
            setSelectedWorkers(eligible.map(w => w.id))
            setLeadWorkerId(eligible.find(w => w.id === last?.leadWorkerId)?.id || '')
            setTeamFeedback('Previous team applied. Review before starting.')
          }}>Use previous team · {eligible.map(w => w.name).join(', ')}</button>}
          {/* Workers */}
          {workers.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">Assign team</label>
                <button
                  onClick={() => { haptic('light'); setSelectedWorkers(selectedWorkers.length === workers.length ? [] : workers.map(w => w.id)) }}
                  className="text-xs text-emerald-600 dark:text-emerald-400 font-medium"
                >
                  {selectedWorkers.length === workers.length ? 'Clear' : 'All'}
                </button>
              </div>
              {teams.length > 0 && <div className="mb-3 flex gap-2 overflow-x-auto pb-1">{teams.map(team => <button type="button" key={team.id} onClick={() => { const ids=team.members.map(m=>m.workerId); setSelectedWorkers(ids); setTeamFeedback(`Applied ${team.name}: ${ids.length} people selected. Previous selection replaced.`); if (leadWorkerId && !ids.includes(leadWorkerId)) setLeadWorkerId(''); haptic('light') }} className="bf-select-btn shrink-0">Apply {team.name}</button>)}</div>}
              {teams.length > 0 && <p className="mb-2 text-xs text-muted-foreground">Applying a saved team replaces the selected people.</p>}
              {teamFeedback && <p role="status" className="text-xs text-muted-foreground">{teamFeedback}</p>}
              <div className="flex flex-wrap gap-2">
                {workers.map((w) => {
                  const on = selectedWorkers.includes(w.id)
                  return (
                    <button
                      key={w.id}
                      aria-pressed={on}
                      onClick={() => toggleWorker(w.id)}
                      disabled={loading}
                      className={`bf-select-btn ${
                        on
                          ? 'bf-select-btn-active'
                          : ''
                      }`}
                    >
                      {on && <CheckIcon aria-hidden="true" className="h-4 w-4 shrink-0" />}{w.name}
                    </button>
                  )
                })}
              </div>
              {selectedWorkers.length > 0 && <div className="mt-3"><label htmlFor="new-batch-leadWorkerId" className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-muted-foreground">Team lead</label><select id="new-batch-leadWorkerId" value={leadWorkerId} onChange={e=>setLeadWorkerId(e.target.value)} className="w-full min-h-[48px] rounded-xl border border-border bg-card px-3 text-foreground"><option value="">No lead</option>{workers.filter(w=>selectedWorkers.includes(w.id)).map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></div>}
              {selectedWorkers.length === 0 && (
                <p className="text-xs text-muted-foreground mt-2">No one selected = unassigned</p>
              )}
            </div>
          )}
          <details className="space-y-4 rounded-xl border border-border p-4">
            <summary className="cursor-pointer text-sm font-semibold">Batch name, priority, due date, tracking & notes</summary>
          {/* Batch Name */}
          <div>
            <label htmlFor="new-batch-name" className="text-xs font-medium text-muted-foreground uppercase tracking-wider block mb-1.5">Batch name</label>
            <input
              ref={nameRef}
              type="text"
              id="new-batch-name" value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={`e.g., ${selected.name} - Monday Run`}
              className="w-full px-4 py-3 min-h-[48px] rounded-xl bg-card border-2 border-border text-foreground text-base placeholder:text-muted-foreground focus:outline-none focus:border-emerald-500 transition-all"
              disabled={loading}
            />
          </div>

          {/* Priority */}
          <div>
            <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider block mb-2">Priority</label>
            <div className="grid grid-cols-4 gap-2">
              <button
                aria-pressed={priority === 'LOW'}
                onClick={() => { haptic('light'); setPriority('LOW') }}
                disabled={loading}
                className={`bf-select-btn px-2 text-xs ${
                  priority === 'LOW'
                    ? 'bf-select-btn-active'
                    : ''
                }`}
              >
                {priority === 'LOW' && <CheckIcon aria-hidden="true" className="h-4 w-4 shrink-0" />}Low
              </button>
              <button
                aria-pressed={priority === 'NORMAL'}
                onClick={() => { haptic('light'); setPriority('NORMAL') }}
                disabled={loading}
                className={`bf-select-btn px-2 text-xs ${
                  priority === 'NORMAL'
                    ? 'bf-select-btn-active'
                    : ''
                }`}
              >
                {priority === 'NORMAL' && <CheckIcon aria-hidden="true" className="h-4 w-4 shrink-0" />}Normal
              </button>
              <button
                aria-pressed={priority === 'HIGH'}
                onClick={() => { haptic('light'); setPriority('HIGH') }}
                disabled={loading}
                className={`bf-select-btn px-2 text-xs ${
                  priority === 'HIGH'
                    ? 'bf-select-btn-active'
                    : ''
                }`}
              >
                {priority === 'HIGH' && <CheckIcon aria-hidden="true" className="h-4 w-4 shrink-0" />}High
              </button>
              <button
                aria-pressed={priority === 'URGENT'}
                onClick={() => { haptic('light'); setPriority('URGENT') }}
                disabled={loading}
                className={`bf-select-btn px-2 text-xs ${
                  priority === 'URGENT'
                    ? 'bf-select-btn-active'
                    : ''
                }`}
              >
                {priority === 'URGENT' && <CheckIcon aria-hidden="true" className="h-4 w-4 shrink-0" />}Urgent
              </button>
            </div>
          </div>
            <label className="block text-sm">Due date<input className="catalog-field" type="date" value={selectedDueDate || ''} onChange={e => setSelectedDueDate(e.target.value || null)} /></label>
          {/* Tracking (collapsible) */}
          {/* Notes */}
          <div>
            <label htmlFor="new-batch-notes" className="text-xs text-foreground font-semibold uppercase tracking-wider block mb-1.5">Notes <span className="text-muted-foreground normal-case font-normal">(optional)</span></label>
            <textarea
              id="new-batch-notes" value={notes}
              onChange={(e) => setNotes(e.target.value.slice(0, 2000))}
              rows={3}
              placeholder="Anything the team should know (e.g. flower came in wet, add 1h dry time)"
              disabled={loading}
              autoCapitalize="sentences"
              inputMode="text"
              className="w-full min-h-[88px] px-4 py-3 rounded-xl bg-card border-2 border-border text-foreground text-base placeholder:text-muted-foreground focus:outline-none focus:border-emerald-500 transition-all resize-y"
            />
            {notes.length > 0 && (
              <p className="mt-1 text-xs text-muted-foreground text-right tabular-nums">{notes.length}/2000</p>
            )}
          </div>

          <button
            type="button"
            onClick={() => { haptic('light'); setShowMetrc(!showMetrc) }}
            aria-expanded={showMetrc} aria-controls="batch-tracking" className="bf-btn bf-btn-ghost bf-btn-full"
          >
            <svg className={`w-4 h-4 transition-transform ${showMetrc ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
            {showMetrc ? 'Hide' : 'Add'} tracking info
          </button>

          {showMetrc && (
            <div id="batch-tracking" className="space-y-3 animate-in fade-in slide-in-from-top-1 duration-150">
              {[
                { value: strain, set: setStrain, placeholder: 'Strain' },
                { value: metrcBatchId, set: setMetrcBatchId, placeholder: 'METRC Batch ID' },
                { value: lotNumber, set: setLotNumber, placeholder: 'Lot Number' },
                { value: packageTag, set: setPackageTag, placeholder: 'Package Tag' },
              ].map((f, i) => (
                <label key={i} className="block text-xs text-muted-foreground">{f.placeholder}<input
                  aria-label={f.placeholder}
                  type="text"
                  value={f.value}
                  onChange={(e) => f.set(e.target.value)}
                  placeholder={f.placeholder}
                  className="w-full px-4 py-3 min-h-[48px] rounded-xl bg-card border-2 border-border text-foreground text-sm placeholder:text-muted-foreground focus:outline-none focus:border-emerald-500 transition-all"
                  disabled={loading}
                /></label>
              ))}
            </div>
          )}
          </details>
          <details><summary className="cursor-pointer text-sm font-semibold">Preview {selected.steps.length} production steps</summary>
          {/* What workers will get */}
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Worker flow</p>
                <p className="text-sm font-semibold text-foreground truncate">{selected.name}</p>
              </div>
              <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
                {selected.steps.length} steps
              </span>
            </div>
            <div className="space-y-1.5">
              {selected.steps.map((step, index) => (
                <div key={step.id} className="flex items-center gap-2 rounded-lg bg-muted/45 px-3 py-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-card text-xs font-bold text-muted-foreground tabular-nums">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{step.name}</p>
                    {step.notes && <p className="truncate text-xs text-muted-foreground">{step.notes}</p>}
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Batch edits can change steps for one run later without changing this recipe.
            </p>
          </div>
          </details>
          <Draft storageKey={draftKey} onSave={() => setUsingDraft(true)} value={draft} resume={resume} />
          {/* Error */}
          {error && (
            <div role="alert" className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20">
              <p className="text-red-500 dark:text-red-400 text-sm text-center">{error}</p>
            </div>
          )}

          {/* Review */}
          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Review</p>
                <p className="text-sm font-semibold text-foreground truncate">{name.trim() || 'Unnamed batch'}</p>
              </div>
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
                priority === 'URGENT'
                  ? 'bg-red-500/10 text-red-500 dark:text-red-400 border border-red-500/20'
                  : priority === 'HIGH'
                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
                  : 'bg-muted text-muted-foreground'
              }`}>
                {priority}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-muted/50 px-3 py-2">
                <p className="text-muted-foreground">Recipe</p>
                <p className="font-medium text-foreground truncate">{selected.name}</p>
              </div>
              <div className="rounded-lg bg-muted/50 px-3 py-2">
                <p className="text-muted-foreground">Target</p>
                <p className="font-medium text-foreground truncate">
                  {batchType === 'open' ? 'Open batch' : `${targetQuantity || '0'} ${selected.baseUnit}`}
                </p>
              </div>
              <div className="rounded-lg bg-muted/50 px-3 py-2">
                <p className="text-muted-foreground">Due</p>
                <p className="font-medium text-foreground truncate">
                  {selectedDueDate ? new Date(selectedDueDate + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'No deadline'}
                </p>
              </div>
              <div className="rounded-lg bg-muted/50 px-3 py-2">
                <p className="text-muted-foreground">Team</p>
                <p className="font-medium text-foreground truncate">
                  {selectedWorkers.length ? `${selectedWorkers.length} assigned` : 'Unassigned'}
                </p>
              </div>
            </div>
            {!!selectedWorkers.length && <p className="text-sm">{workers.filter(w => selectedWorkers.includes(w.id)).map(w => w.name).join(', ')}</p>}
            {selectedProduct && <p className="text-sm">{selectedProduct.brand} · {selectedProduct.name} · {selectedProduct.variations.find(v => v.id === variationId)?.name || 'Choose a variation'}</p>}
          </div>

          {/* Submit */}
          <button
            onClick={handleSubmit}
            disabled={loading || !selected?.steps.length || !name.trim() || (!!selectedProduct && !variationId) || fixedTargetInvalid}
            className="bf-btn bf-btn-success bf-btn-lg bf-btn-full hidden sm:inline-flex"
          >
            {loading ? (
              <>
                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Creating...
              </>
            ) : (
              <>Create Batch &rarr;</>
            )}
          </button>
        </div>
      )}

      {selected && (
        <div
          className="fixed inset-x-0 z-30 border-t border-border bg-background/95 px-4 py-3 shadow-[0_-8px_24px_rgba(0,0,0,0.12)] backdrop-blur-xl sm:hidden"
          style={{ bottom: 'calc(4rem + max(env(safe-area-inset-bottom, 0px), 1rem))' }}
        >
          <div className="mx-auto max-w-lg">
            {error && <p className="mb-2 truncate text-center text-xs font-medium text-red-500">{error}</p>}
            <button
              type="button"
              onClick={handleSubmit}
              disabled={loading || !selected?.steps.length || !name.trim() || (!!selectedProduct && !variationId) || fixedTargetInvalid}
              className="bf-btn bf-btn-success bf-btn-lg bf-btn-full"
            >
              {loading ? (
                <>
                  <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  Creating...
                </>
              ) : (
                <>Create Batch &rarr;</>
              )}
            </button>
          </div>
        </div>
      )}
    </fieldset>
  )
}
