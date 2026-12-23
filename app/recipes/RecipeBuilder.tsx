'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CheckCircleIcon, HashtagIcon, PencilSquareIcon, ChevronUpIcon, ChevronDownIcon, XMarkIcon, PlusIcon } from '@heroicons/react/24/solid'
import { recipeError, reorderSteps } from '@/lib/catalog'
import { haptic } from '@/lib/haptic'
import MeasurementUnitPicker from '@/app/components/MeasurementUnitPicker'
import { baseStepsForCategory, PROCESSING_CATEGORIES, type ProcessingCategory } from '@/lib/processingCategories'

// Relations between units. Three fields:
//  - name:   the unit being defined (Pre-rolls, Case, Tray, etc.)
//  - count:  the number in the sentence
//  - basedOn: which already-known unit the count is in terms of.
//            '' means the sellable (base) unit; otherwise an earlier relation’s name.
//  - direction:
//      'bigger'  → sentence reads "1 {name} = {count} {basedOn}"    (Case = 20 Tins)
//      'smaller' → sentence reads "{count} {name} = 1 {basedOn}"   (14 Pre-rolls = 1 Tin)
// The stored ratio (base units per 1 of {name}) is computed on submit:
//   bigger  : ratio = count × basedOnRatio
//   smaller : ratio = basedOnRatio / count   (fractional — requires Float in DB)
type UnitDef = { name: string; count: number; basedOn?: string; direction?: 'bigger' | 'smaller' }
type Settings = { isOutput?: boolean; dependsOnOrder?: number | null; materials?: {name: string; quantityPerUnit: number; unit: string}[] }
type StepDef = Settings & { id?: string; name: string; notes: string; type: 'CHECK' | 'COUNT' | 'ENTRY'; unitName: string; entryUnit: string }
type ProductDef = { id?: string; name: string; brand: string; materialWeightGrams: string; variations: string }
type AvailableProduct = { id: string; name: string; brand: string | null; recipeId: string; unitsPerCase: number | null; materialWeightGrams?: number | null; variations?: { name: string }[] }
type EditRecipe = {
  id: string; name: string; brand: string | null; description: string | null; baseUnit: string; category?: string
  units: { name: string; ratio: number }[]
  products: { id: string; name: string; brand: string | null; materialWeightGrams?: number | null; variations?: { name: string }[] }[]
  steps: (Settings & { id: string; name: string; notes: string | null; type: string; unit: { name: string } | null; entryUnit?: string | null })[]
} | null

function parseRelationCount(value: string) {
  const parsed = parseFloat(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1
}

function formatRelationCount(value: number) {
  return Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 4 })
}

export default function RecipeBuilder({ editRecipe, availableProducts, library, onDone }: { library: NonNullable<EditRecipe>[]; editRecipe?: EditRecipe; availableProducts: AvailableProduct[]; onDone?: () => void }) {
  const [scope, setScope] = useState('')
  const shared = (editRecipe?.products.length || 0) > 1
  const fork = shared && scope && scope !== 'all'
  const dragged = useRef<number | null>(null)
  const isEdit = !!editRecipe
  const [name, setName] = useState(editRecipe?.name || '')
  const [category, setCategory] = useState<ProcessingCategory>((editRecipe?.category as ProcessingCategory) || 'OTHER')
  const [knownBrands, setKnownBrands] = useState<string[]>([])
  const [description, setDescription] = useState(editRecipe?.description || '')
  const [products, setProducts] = useState<ProductDef[]>(editRecipe?.products.map(product => ({ id: product.id, name: product.name, brand: product.brand || editRecipe.brand || '', materialWeightGrams: product.materialWeightGrams?.toString() || '', variations: product.variations?.map(variation => variation.name).join(', ') || '' })) || [])
  const [existingProductId, setExistingProductId] = useState('')
  const [baseUnit, setBaseUnit] = useState(editRecipe?.baseUnit || '')
  // When editing an existing recipe we only have the flat base-unit ratio,
  // not the chain. Default basedOn='' (base unit) and surface the raw count;
  // users can switch basedOn on the fly to re-express it without needing a
  // data migration.
  // When editing an existing recipe we only have the flat base-unit ratio,
  // not the chain. Re-express:
  //   ratio >= 1  → 'bigger', count = ratio (e.g. Case ratio 20 → '1 Case = 20 base')
  //   ratio <  1  → 'smaller', count = round(1/ratio)
  // basedOn stays '' (base) — users can nest further after loading.
  const [units, setUnits] = useState<UnitDef[]>(
    editRecipe?.units.length
      ? editRecipe.units.map(u => {
          const r = u.ratio
          if (r < 1 && r > 0) {
            return { name: u.name, count: 1 / r, basedOn: '', direction: 'smaller' as const }
          }
          return { name: u.name, count: Math.max(1, r), basedOn: '', direction: 'bigger' as const }
        })
      : []
  )
  const [steps, setSteps] = useState<StepDef[]>(
    editRecipe?.steps.length
      ? editRecipe.steps.map(s => ({
          id: s.id, isOutput: s.isOutput, dependsOnOrder: s.dependsOnOrder, materials: s.materials,
          name: s.name,
          notes: s.notes || '',
          type: s.type as 'CHECK' | 'COUNT' | 'ENTRY',
          unitName: s.unit?.name || '',
          entryUnit: s.entryUnit || 'g',
        }))
      : [{ name: '', notes: '', type: 'COUNT', unitName: '', entryUnit: 'g' }]
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(isEdit && !!editRecipe?.units.length)
  const [expandedStep, setExpandedStep] = useState<number | null>(isEdit ? null : 0)
  const router = useRouter()

  useEffect(() => {
    fetch('/api/brands', { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : { brands: [] })
      .then((data) => setKnownBrands(Array.isArray(data.brands) ? data.brands : []))
      .catch(() => {})
  }, [])
  const trimmedUnits = units.map(u => ({ ...u, name: u.name.trim(), basedOn: (u.basedOn || '').trim() }))
  const validUnitNames = trimmedUnits.filter(u => u.name).map(u => u.name)
  const duplicateUnits = validUnitNames.filter((unit, index) => validUnitNames.indexOf(unit) !== index)
  const duplicateSteps = steps
    .map(s => s.name.trim())
    .filter(Boolean)
    .filter((step, index, all) => all.indexOf(step) !== index)
  const missingStepUnits = steps
    .filter(s => s.type === 'COUNT' && s.unitName && !validUnitNames.includes(s.unitName))
    .map(s => s.name.trim() || 'Unnamed step')
  const emptyStepCount = steps.filter(s => !s.name.trim()).length
  const countStepCount = steps.filter(s => s.name.trim() && s.type === 'COUNT').length
  const checkStepCount = steps.filter(s => s.name.trim() && s.type === 'CHECK').length
  const entryStepCount = steps.filter(s => s.name.trim() && s.type === 'ENTRY').length
  // Unit helpers
  const addUnit = () => { haptic('light'); setUnits([...units, { name: '', count: 1, basedOn: '', direction: 'bigger' }]) }
  const removeUnit = (i: number) => {
    const removed = units[i]
    // If any later unit was based on this one, fall them back to the base unit
    // so we don't leave dangling references.
    const next = units
      .filter((_, idx) => idx !== i)
      .map(u => (u.basedOn === removed?.name ? { ...u, basedOn: '' } : u))
    setUnits(next)
    if (removed?.name) {
      setSteps(prev => prev.map(step => step.unitName === removed.name ? { ...step, unitName: '' } : step))
    }
  }
  const updateUnit = (i: number, field: string, value: any) => {
    const u = [...units]; (u[i] as any)[field] = value
    // If a user renamed a unit that later units depend on, update their basedOn
    // to match so the chain stays intact.
    if (field === 'name') {
      const oldName = units[i].name
      if (oldName) {
        for (let j = i + 1; j < u.length; j++) {
          if (u[j].basedOn === oldName) u[j].basedOn = value
        }
      }
      if (oldName) {
        setSteps(prev => prev.map(step => step.unitName === oldName ? { ...step, unitName: value } : step))
      }
    }
    setUnits(u)
  }

  // Options for a unit's basedOn dropdown:
  //  - the base unit, plus any packaging unit defined *before* this one.
  // Only earlier units are offered so we can't form circular references.
  const basedOnOptions = (i: number): { value: string; label: string }[] => {
    const opts = [{ value: '', label: baseUnit || 'base unit' }]
    for (let j = 0; j < i; j++) {
      const u = units[j]
      if (u.name.trim()) opts.push({ value: u.name, label: u.name })
    }
    return opts
  }

  // Step helpers
  const addStep = () => {
    haptic('light')
    setSteps([...steps, { name: '', notes: '', type: 'COUNT', unitName: '', entryUnit: 'g' }])
    setExpandedStep(steps.length)
  }
  const removeStep = (i: number) => {
    if (steps.length <= 1) return
    setSteps(reorderSteps(steps, i))
    setExpandedStep((current) => current === i ? null : current != null && current > i ? current - 1 : current)
  }
  const updateStep = (i: number, field: string, value: string) => {
    setSteps(steps.map((s, index) => index !== i ? s : {
      ...s, [field]: value, ...(field === 'type' && value !== 'COUNT' ? { isOutput: false, unitName: '' } : {}),
    }))
  }
  const moveStep = (i: number, dir: 'up' | 'down') => {
    const t = dir === 'up' ? i - 1 : i + 1
    if (t < 0 || t >= steps.length) return
    haptic('light')
    setSteps(reorderSteps(steps, i, t))
    setExpandedStep(t)
  }

  const applyCategoryBase = (nextCategory: ProcessingCategory) => {
    const defaults = baseStepsForCategory(nextCategory)
    if (!defaults.length) return
    setSteps(defaults)
    setExpandedStep(0)
    if (!baseUnit) {
      const suggested = nextCategory === 'FLOWER' ? 'Jars' : nextCategory === 'VAPE' ? 'Cartridges' : nextCategory.startsWith('PRE_ROLL') ? 'Pre-rolls' : 'Units'
      setBaseUnit(suggested)
    }
  }

  // How many base units are in one of `unitName`. Walks the basedOn chain,
  // applying each relation’s direction:
  //   bigger  → multiply by count (1 Case = 20 Tins → ratio ×= 20)
  //   smaller → divide by count    (14 Pre-rolls = 1 Tin → 1 Pre-roll = 1/14 Tin, ratio ÷= 14)
  // Guard with a seen set so a malformed cycle can't loop forever.
  const getBaseRatio = (unitName: string): number => {
    if (!unitName || unitName === baseUnit) return 1
    const seen = new Set<string>()
    let currentName: string | undefined = unitName
    let ratio = 1
    while (currentName && !seen.has(currentName)) {
      seen.add(currentName)
      const u = units.find(x => x.name === currentName)
      if (!u) break
      const c = u.count || 1
      if (u.direction === 'smaller') {
        ratio /= c
      } else {
        ratio *= c
      }
      if (!u.basedOn) break
      currentName = u.basedOn
    }
    return ratio
  }

  const validationError = (() => {
    if (shared && !scope) return 'Choose which items these changes should affect.'
    if (fork && !products.some(p => p.id === scope)) return 'Choose an item for the copy.'
    const invalid = recipeError(steps, trimmedUnits.map(u => ({ name: u.name, ratio: u.count })))
    if (invalid) return invalid
    if (trimmedUnits.some(u => u.name.toLowerCase() === baseUnit.trim().toLowerCase())) return 'Packages need a different name from the counted unit.'
    if (!name.trim()) return 'Give your recipe a name — like "1g Pre-Rolls" or "Flower Jars"'
    if (!baseUnit.trim()) return 'What are you counting? Enter a base unit like "bags", "jars", or "pre-rolls"'
    if (!steps.some(s => s.name.trim())) return 'Add at least one step so your team knows what to do'
    if (products.some(product => product.name.trim() && !product.brand.trim())) return 'Add a brand for each finished product'
    if (duplicateUnits.length) return `Unit names must be unique: ${Array.from(new Set(duplicateUnits)).join(', ')}`
    if (duplicateSteps.length) return `Step names must be unique: ${Array.from(new Set(duplicateSteps)).join(', ')}`
    if (missingStepUnits.length) return `These steps point to a missing unit: ${missingStepUnits.join(', ')}`
    const badUnit = trimmedUnits.find(u => u.name && (!Number.isFinite(u.count) || u.count <= 0))
    if (badUnit) return `Check the relation for ${badUnit.name}. The number must be greater than 0.`

    if (products.some(p => p.materialWeightGrams.trim() && (!Number.isFinite(Number(p.materialWeightGrams)) || Number(p.materialWeightGrams) <= 0))) return 'Material weight must be greater than 0.'
    return ''
  })()

  const formRef = useRef<HTMLDivElement>(null)
  const handleSubmit = async () => {
    if (loading) return
    if (validationError) {
      setError(validationError)
      const labels = Array.from(formRef.current?.querySelectorAll('label') || [])
      const purpose = !name.trim() ? 'Recipe name' : !baseUnit.trim() ? 'Counted unit' : !steps.some(s => s.name.trim()) ? 'Step name 1' : products.some(p => p.name.trim() && !p.brand.trim()) ? `Brand ${products.findIndex(p => p.name.trim() && !p.brand.trim()) + 1}` : ''
      const field = labels.find(label => purpose && label.textContent?.trim().startsWith(purpose))?.querySelector<HTMLElement>('input,select,textarea')
      if (field) { field.focus(); field.scrollIntoView({ block: 'center' }) }
      else { const summary = formRef.current?.querySelector<HTMLElement>('[data-validation-summary]'); summary?.focus() }
      return
    }
    const chosen = fork ? products.filter(p => p.id === scope) : products
    const moving = chosen.filter(p => p.id && (fork || !editRecipe?.products.some(item => item.id === p.id)))
    const omitted = !fork && editRecipe?.products.filter(p => !chosen.some(c => c.id === p.id && c.name.trim()))
    if (omitted && omitted.length && !confirm('Archive these items? ' + omitted.map(p => p.name).join(', '))) return
    if (moving.length && !confirm('Move ' + moving.map(p => p.name).join(', ') + ' to this recipe for future batches? Their history will stay attached.')) return
    const validSteps = steps.filter(s => s.name.trim())
    haptic('medium')
    setLoading(true); setError('')
    try {
      const url = isEdit && !fork ? `/api/recipes/${editRecipe!.id}` : '/api/recipes'
      const method = isEdit && !fork ? 'PUT' : 'POST'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fork ? name + ' · ' + chosen[0].name : name.trim(), description: description || null, baseUnit, category,
          confirmedMoves: moving.map(p => p.id), affectedIds: editRecipe?.products.map(p => p.id),
          products: chosen.map(product => ({ id: product.id, name: product.name.trim(), brand: product.brand.trim(), materialWeightGrams: product.materialWeightGrams || null, variations: product.variations.split(',').map(value => value.trim()).filter(Boolean) })).filter(product => product.name),
          // Submit each unit's ratio in base-units-per-1-of-this-unit.
          // getBaseRatio already honors direction ('bigger' multiplies, 'smaller' divides).
          units: units.filter(u => u.name.trim()).map(u => ({
            name: u.name,
            ratio: getBaseRatio(u.name),
          })),
          steps: validSteps.map(s => ({
            materials: s.materials, isOutput: s.isOutput, dependsOnOrder: s.dependsOnOrder,
            id: s.id, name: s.name, notes: s.notes || undefined, type: s.type, unitName: s.unitName || undefined, entryUnit: s.type === 'ENTRY' ? s.entryUnit || 'g' : undefined,
          })),
        }),
      })
      if (!res.ok) { setError((await res.json()).error); return }
      const savedBrands = products.map(product => product.brand.trim()).filter(Boolean)
      if (savedBrands.length) setKnownBrands((current) => Array.from(new Set([...current, ...savedBrands])).sort((a, b) => a.localeCompare(b)))
      if (!isEdit) {
        setName(''); setDescription(''); setBaseUnit(''); setCategory('OTHER')
        setProducts([])
        setUnits([]); setSteps([{ name: '', notes: '', type: 'COUNT', unitName: '', entryUnit: 'g' }])
      }
      router.refresh()
      onDone?.()
    } catch { setError('Connection error') }
    finally { setLoading(false) }
  }

  return (
    <div ref={formRef}>
      <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
        {isEdit ? 'Edit Recipe' : 'New Recipe'}
      </h2>
      <fieldset disabled={loading} aria-busy={loading} className="space-y-8 min-w-0">
        {shared && <section className="rounded-xl bg-amber-500/10 p-4 text-sm">
          <strong>Shared by {editRecipe!.products.length} items</strong>
          <p className="my-2">{editRecipe!.products.map(p => [p.brand, p.name].join(' · ')).join(', ')}</p>
          <label>Apply changes to
            <select className="catalog-field mt-2" value={scope} onChange={e => setScope(e.target.value)}>
              <option value="">Choose before saving</option><option value="all">All items using this recipe</option>
              {editRecipe!.products.map(p => <option key={p.id} value={p.id}>Independent copy for {p.brand} · {p.name}</option>)}
            </select>
          </label>
          <p className="mt-2">Existing batches keep their steps. {fork && 'Only the selected item moves to a new recipe.'}</p>
        </section>}
        {library.some(r => r.id !== editRecipe?.id) && <label className="block text-sm font-medium">Copy steps and packaging
          <select className="catalog-field mt-1" value="" onChange={e => {
            const r = library.find(r => r.id === e.target.value)
            if (!r || (steps.some(s => s.name) && !confirm('Replace these steps, category and packaging? Items will stay where they are.'))) return
            setCategory(r.category as ProcessingCategory)
            setBaseUnit(r.baseUnit)
            setUnits(r.units.map(u => ({ name: u.name, count: u.ratio < 1 ? 1 / u.ratio : u.ratio, direction: u.ratio < 1 ? 'smaller' : 'bigger' })))
            setSteps(r.steps.map(s => ({ ...s, id: undefined, notes: s.notes || '', type: s.type as StepDef['type'], unitName: s.unit?.name || '', entryUnit: s.entryUnit || 'g' })))
            setExpandedStep(null)
          }}><option value="">Choose a recipe to copy from</option>{library.filter(r => r.id !== editRecipe?.id).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        </label>}
        {/* ── Recipe and products ── */}
        <div className="rounded-xl border border-border bg-card p-5">
          <p className="text-base text-foreground font-semibold block mb-1">Processing category</p>
          <p className="mb-3 text-sm text-muted-foreground">Start with the common touch points, then tailor them to this brand and product.</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {PROCESSING_CATEGORIES.map(option => <button key={option.value} aria-pressed={category === option.value} type="button" onClick={() => { setCategory(option.value); if (!isEdit && steps.length === 1 && !steps[0].name.trim()) applyCategoryBase(option.value) }} className={`bf-select-btn justify-center ${category === option.value ? 'bf-select-btn-active' : ''}`}>{option.label}</button>)}
          </div>
          {category !== 'OTHER' && <button type="button" onClick={() => { if (!steps.some(s => s.name.trim()) || confirm('Replace current steps with category defaults?')) applyCategoryBase(category) }} className="bf-btn bf-btn-secondary mt-3 w-full">Reset steps to {PROCESSING_CATEGORIES.find(option => option.value === category)?.label} base</button>}

          <div className="mt-5 border-t border-border pt-5">
          <p className="text-base text-foreground font-semibold block mb-1">Name this recipe</p>
          <p className="text-sm text-muted-foreground mb-3">
            Use one recipe for items that follow the same steps. Strains or flavors belong under it as variations.
          </p>
          <label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">Recipe name</span><input type="text" value={name} onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Charas Jars, 1g Pre-Roll Tins" disabled={loading}
            className="w-full px-4 py-3 min-h-[48px] rounded-xl bg-muted/50 border-2 border-border text-foreground text-base placeholder:text-muted-foreground/40 focus:outline-none focus:border-emerald-500 transition-all" /></label>
          </div>

          <datalist id="batchflow-brand-options">
            {knownBrands.map((option) => <option key={option} value={option} />)}
          </datalist>

          <div className="mt-4 border-t border-border pt-4">
            <p className="text-sm font-semibold text-foreground">Items using this recipe</p>
            <p className="mb-3 mt-1 text-xs text-muted-foreground">The sellable format this workflow makes. Example: Terp Selection · 3.5g Jar.</p>
            <div className="space-y-2">
              {products.map((product, index) => (!fork || product.id === scope) && (
                <div key={index} className="rounded-xl border border-border bg-muted/20 p-2">
                  <div className="flex gap-2"><label className="block min-w-0 flex-1"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Item name ${index + 1}`} </span><input type="text" value={product.name} readOnly={!!product.id} title={product.id ? "Rename in Catalog → Items" : undefined} onChange={(event) => setProducts(current => current.map((value, itemIndex) => itemIndex === index ? { ...value, name: event.target.value } : value))} placeholder="Finished item name" maxLength={120} disabled={loading} className="min-h-[46px] flex-1 rounded-xl border-2 border-border bg-muted/50 px-4 text-base text-foreground placeholder:text-muted-foreground/40 focus:border-emerald-500 focus:outline-none" /></label>
                  <button type="button" onClick={() => setProducts(current => current.filter((_, itemIndex) => itemIndex !== index))} className="bf-icon-btn bf-icon-btn-danger" aria-label="Remove product">
                    <XMarkIcon className="h-5 w-5" />
                  </button></div>
                  <label className="block min-w-0 mt-2 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Brand ${index + 1}`} </span><input type="text" value={product.brand} onChange={(event) => setProducts(current => current.map((value, itemIndex) => itemIndex === index ? { ...value, brand: event.target.value } : value))} list="batchflow-brand-options" placeholder="Brand — e.g., Terp Selection" maxLength={100} disabled={loading} className="mt-2 min-h-[46px] w-full rounded-xl border-2 border-border bg-muted/50 px-4 text-base text-foreground placeholder:text-muted-foreground/40 focus:border-emerald-500 focus:outline-none" /></label>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="block min-w-0 "><span className="block basis-full text-xs font-medium text-muted-foreground">{`Material per item (g, optional) ${index + 1}`} </span><input type="number" inputMode="decimal" min="0.01" step="0.01" value={product.materialWeightGrams} onChange={(event) => setProducts(current => current.map((value, itemIndex) => itemIndex === index ? { ...value, materialWeightGrams: event.target.value } : value))} placeholder="Material per item (g)" disabled={loading} className="min-h-[46px] rounded-xl border-2 border-border bg-muted/50 px-4 text-base text-foreground placeholder:text-muted-foreground/40 focus:border-emerald-500 focus:outline-none" /></label>
                    <label className="block min-w-0 "><span className="block basis-full text-xs font-medium text-muted-foreground">{`Variations (comma separated) ${index + 1}`} </span><input type="text" value={product.variations} onChange={(event) => setProducts(current => current.map((value, itemIndex) => itemIndex === index ? { ...value, variations: event.target.value } : value))} placeholder="Variations — Blue Dream, LCG" disabled={loading} className="min-h-[46px] rounded-xl border-2 border-border bg-muted/50 px-4 text-base text-foreground placeholder:text-muted-foreground/40 focus:border-emerald-500 focus:outline-none" /></label>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">Variations share this workflow. Separate names with commas.</p>
                </div>
              ))}
            </div>
            {!fork && (isEdit || products.length === 0) && <button type="button" onClick={() => setProducts(current => [...current, { name: '', brand: '', materialWeightGrams: '', variations: '' }])} disabled={loading} className="bf-btn bf-btn-secondary mt-3 w-full border-dashed">
              <PlusIcon className="h-4 w-4" /> {products.length ? 'Add another item' : 'Add item'}
            </button>}
            <div className="mt-2 flex gap-2">
              <label className="block min-w-0 min-w-0 flex-1"><span className="block basis-full text-xs font-medium text-muted-foreground">Existing item</span><select disabled={!!fork} value={existingProductId} onChange={(event) => setExistingProductId(event.target.value)} className="min-h-[46px] min-w-0 flex-1 rounded-xl border border-input bg-card px-3 text-sm text-foreground">
                <option value="">Use existing item…</option>
                {availableProducts.filter((option) => !products.some((product) => product.id === option.id)).map((option) => <option key={option.id} value={option.id}>{option.brand ? `${option.brand} · ` : ''}{option.name}</option>)}
              </select></label>
              <button type="button" disabled={!existingProductId} onClick={() => { const selected = availableProducts.find((option) => option.id === existingProductId); if (selected) setProducts((current) => [...current, { id: selected.id, name: selected.name, brand: selected.brand || '', materialWeightGrams: selected.materialWeightGrams?.toString() || '', variations: selected.variations?.map(variation => variation.name).join(', ') || '' }]); setExistingProductId('') }} className="bf-btn bf-btn-secondary">Add</button>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Using an existing item moves it to this recipe. Its stock and batch history stay attached.</p>
          </div>

          <label className="block min-w-0 w-full mt-3"><span className="block basis-full text-xs font-medium text-muted-foreground">Description (optional)</span><input type="text" value={description} onChange={(e) => setDescription(e.target.value)}
            placeholder="Short description (optional) — e.g., Standard 14g ground flower bags" disabled={loading}
            className="w-full mt-3 px-4 py-3 min-h-[48px] rounded-xl bg-muted/50 border-2 border-border text-foreground text-sm placeholder:text-muted-foreground/40 focus:outline-none focus:border-emerald-500 transition-all" /></label>
        </div>

        {/* ── Sellable Unit ── */}
        <div className="rounded-xl border border-border bg-card p-5">
          <p className="text-base text-foreground font-semibold block mb-1">What do you sell?</p>
          <p className="text-sm text-muted-foreground mb-3">
            The finished product — what you set a batch target in. For pre-rolls packed in tins, that’s “Tins.” For loose flower, it might be “Bags” or “Jars.”
          </p>
          <label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">Counted unit</span><input type="text" value={baseUnit} onChange={(e) => setBaseUnit(e.target.value)}
            placeholder="e.g., Tins, Bags, Jars, Cartridges" disabled={loading}
            className="w-full px-4 py-3 min-h-[48px] rounded-xl bg-muted/50 border-2 border-border text-foreground text-base placeholder:text-muted-foreground/40 focus:outline-none focus:border-emerald-500 transition-all" /></label>
          {baseUnit && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-2">
              ✓ Batch targets will be set in {baseUnit}
            </p>
          )}
        </div>

        {/* ── Advanced quantities ── */}
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <button type="button" aria-expanded={advancedOpen} aria-controls="recipe-advanced-quantities" onClick={() => setAdvancedOpen(!advancedOpen)} className="flex min-h-[64px] w-full items-center justify-between gap-3 p-5 text-left">
            <span>
              <span className="block text-base font-semibold text-foreground">Advanced quantities</span>
              <span className="block text-sm text-muted-foreground">Optional · materials, inner packs, cases, and conversions</span>
            </span>
            <ChevronDownIcon className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
          </button>
          {advancedOpen && <div id="recipe-advanced-quantities" className="border-t border-border p-5">
          <p className="text-sm text-muted-foreground mb-1">
            Add only the extra things workers count. Fill in a plain conversion sentence; batches will still target {baseUnit || 'the finished product'}.
          </p>
          <p className="text-xs text-muted-foreground mb-4">
            e.g., <span className="font-medium">14 Pre-rolls = 1 {baseUnit || 'Tin'}</span> · <span className="font-medium">1 Case = 20 {baseUnit || 'Tins'}</span>
          </p>

          {units.length === 0 ? (
            <button onClick={addUnit} disabled={loading}
              className="bf-btn bf-btn-secondary bf-btn-full border-dashed">
              <PlusIcon className="w-4 h-4" />Add a relation
            </button>
          ) : (
            <div className="space-y-3">
              {units.map((u, i) => {
                // Which known units can be the 'right side' of this sentence?
                // The sellable unit plus every earlier relation. Excludes this
                // relation’s own name so it can’t reference itself.
                const rhsOptions = basedOnOptions(i)
                return (
                  <div key={i} className="rounded-xl bg-muted/30 border border-border p-4">
                    {/* Sentence template: [count] [new unit] = 1 [known unit]
                        Reads naturally for both directions:
                          14 Pre-rolls = 1 Tin          (input)
                          1 Case       = 20 Tins  ← inverted? No — we still write it
                            as: 1 Case = 20 Tins but to keep the data model identical
                            (the "new" unit is always the left side being defined),
                            users who want to define a bigger unit write it the same
                            way by expressing the count in the smaller direction:
                          'A Case holds 20 Tins' → 'Cases' has count=20 basedOn=Tins.
                        To surface that intuitively, show two layouts based on which
                        direction is more natural: default is 'COUNT NEW-UNIT = 1 KNOWN'
                        (fits Pre-rolls into Tins), and we provide a subtle toggle for
                        the 'BIGGER-UNIT = COUNT KNOWN' direction (fits Cases over Tins).
                    */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {u.direction === 'bigger' ? (
                        <>
                          <span className="text-sm text-muted-foreground shrink-0">1</span>
                          <label className="block min-w-0 flex-1 min-w-[6rem]"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Unit name ${i + 1}`} </span><input
                            type="text"
                            value={u.name}
                            onChange={(e) => updateUnit(i, 'name', e.target.value)}
                            placeholder="Case"
                            disabled={loading}
                            className="flex-1 min-w-[6rem] px-3 py-2.5 min-h-[44px] rounded-lg bg-card border-2 border-border text-foreground text-base placeholder:text-muted-foreground/40 focus:outline-none focus:border-emerald-500 transition-all"
                          /></label>
                          <span className="text-sm text-muted-foreground shrink-0">=</span>
                          <label className="block min-w-0 w-20 shrink-0"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Relation quantity ${i + 1}`} </span><input
                            type="number"
                            inputMode="decimal"
                            step="any"
                            value={u.count}
                            onChange={(e) => updateUnit(i, 'count', parseRelationCount(e.target.value))}
                            min="1"
                            disabled={loading}
                            className="w-20 shrink-0 px-3 py-2.5 min-h-[44px] rounded-lg bg-card border-2 border-border text-foreground text-base font-semibold tabular-nums text-center focus:outline-none focus:border-emerald-500 transition-all"
                          /></label>
                          <label className="block min-w-0 shrink-0"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Related unit ${i + 1}`} </span><select
                            value={u.basedOn || ''}
                            onChange={(e) => updateUnit(i, 'basedOn', e.target.value)}
                            disabled={loading || rhsOptions.length <= 1}
                            className="shrink-0 px-3 py-2.5 min-h-[44px] rounded-lg bg-card border-2 border-border text-foreground text-base focus:outline-none focus:border-emerald-500 transition-all"
                          >
                            {rhsOptions.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select></label>
                        </>
                      ) : (
                        <>
                          <label className="block min-w-0 w-20 shrink-0"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Relation quantity ${i + 1}`} </span><input
                            type="number"
                            inputMode="decimal"
                            step="any"
                            value={u.count}
                            onChange={(e) => updateUnit(i, 'count', parseRelationCount(e.target.value))}
                            min="1"
                            disabled={loading}
                            className="w-20 shrink-0 px-3 py-2.5 min-h-[44px] rounded-lg bg-card border-2 border-border text-foreground text-base font-semibold tabular-nums text-center focus:outline-none focus:border-emerald-500 transition-all"
                          /></label>
                          <label className="block min-w-0 flex-1 min-w-[6rem]"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Unit name ${i + 1}`} </span><input
                            type="text"
                            value={u.name}
                            onChange={(e) => updateUnit(i, 'name', e.target.value)}
                            placeholder="Pre-rolls"
                            disabled={loading}
                            className="flex-1 min-w-[6rem] px-3 py-2.5 min-h-[44px] rounded-lg bg-card border-2 border-border text-foreground text-base placeholder:text-muted-foreground/40 focus:outline-none focus:border-emerald-500 transition-all"
                          /></label>
                          <span className="text-sm text-muted-foreground shrink-0">= 1</span>
                          <label className="block min-w-0 shrink-0"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Related unit ${i + 1}`} </span><select
                            value={u.basedOn || ''}
                            onChange={(e) => updateUnit(i, 'basedOn', e.target.value)}
                            disabled={loading || rhsOptions.length <= 1}
                            className="shrink-0 px-3 py-2.5 min-h-[44px] rounded-lg bg-card border-2 border-border text-foreground text-base focus:outline-none focus:border-emerald-500 transition-all"
                          >
                            {rhsOptions.map((opt) => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select></label>
                        </>
                      )}
                    </div>

                    {/* Flip direction + confirmation line + remove */}
                    <div className="flex items-center justify-between mt-3 pt-3 border-t border-border/60">
                      <button
                        type="button"
                        onClick={() => updateUnit(i, 'direction', u.direction === 'bigger' ? 'smaller' : 'bigger')}
                        disabled={loading}
                        className="bf-btn bf-btn-ghost bf-btn-sm text-xs"
                      >
                        ⇄ Flip — {u.direction === 'bigger' ? `it’s smaller than a ${u.basedOn || baseUnit || 'base unit'}` : `it’s bigger than a ${u.basedOn || baseUnit || 'base unit'}`}
                      </button>
                      <button
                        onClick={() => removeUnit(i)}
                        aria-label="Remove"
                        className="bf-icon-btn bf-icon-btn-danger min-h-[36px] min-w-[36px]"
                      >
                        <XMarkIcon className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Confirmation: walk the chain down to the sellable unit */}
                    {u.name.trim() && u.count > 0 && baseUnit && (() => {
                      const baseRatio = getBaseRatio(u.name)
                      if (!baseRatio || baseRatio === 1) return null
                      const rhsLabel = u.basedOn || baseUnit
                      const showExpansion = u.basedOn && u.basedOn !== baseUnit && baseRatio !== u.count
                      return (
                        <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-2">
                          {u.direction === 'bigger' ? (
                            <>✓ 1 {u.name} = {formatRelationCount(u.count)} {rhsLabel}{showExpansion && <span className="text-muted-foreground"> = {formatRelationCount(baseRatio)} {baseUnit}</span>}</>
                          ) : (
                            <>✓ {formatRelationCount(u.count)} {u.name} = 1 {rhsLabel}{showExpansion && <span className="text-muted-foreground"> · 1 {baseUnit} = {formatRelationCount(baseRatio)} {u.name}</span>}</>
                          )}
                        </p>
                      )
                    })()}
                  </div>
                )
              })}
              <button onClick={addUnit} disabled={loading}
                className="bf-btn bf-btn-secondary bf-btn-full border-dashed">
                <PlusIcon className="w-4 h-4" />Add another relation
              </button>
            </div>
          )}
          </div>}
        </div>

        {/* ── Steps ── */}
        <div className="rounded-xl border border-border bg-card p-5">
          <label className="mb-5 block text-sm font-medium">Which count adds finished stock?
            <select className="catalog-field mt-1" value={steps.findIndex(s => s.isOutput)} onChange={e => setSteps(steps.map((s, i) => ({ ...s, isOutput: i === Number(e.target.value) })))}>
              <option value={-1}>Last count (automatic)</option>
              {steps.map((s, i) => s.type === 'COUNT' && <option key={i} value={i}>{i + 1}. {s.name || 'Unnamed count'}</option>)}
            </select>
          </label>
          <p className="text-base text-foreground font-semibold block mb-1">Production steps</p>
          <p className="text-sm text-muted-foreground mb-1">
            List every step your team follows, in order. Think of it as the checklist someone would follow to make this product from start to finish.
          </p>
          <p className="text-xs text-muted-foreground mb-4">
            Example for pre-rolls: Mix flower → Fill cones → Twist & pack → Label → Case up → QC check
          </p>

          <div className="space-y-3">
            {steps.map((step, i) => (
              <div key={i} draggable={expandedStep !== i} onDragStart={() => { dragged.current = i }} onDragEnd={() => { dragged.current = null }} onDragOver={e => e.preventDefault()} onDrop={() => { if (dragged.current !== null) setSteps(reorderSteps(steps, dragged.current, i)); setExpandedStep(null) }} className={`overflow-hidden rounded-xl border ${expandedStep === i ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-border bg-muted/30'}`}>
                {/* Header with step number and controls */}
                <div className="flex min-h-[58px] items-center gap-2 px-3 py-2">
                  <button type="button" aria-expanded={expandedStep === i} aria-controls={`recipe-step-${i}`} onClick={() => setExpandedStep(expandedStep === i ? null : i)} className="min-w-0 flex-1 text-left">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Step {i + 1}</span>
                    <span className="block truncate text-sm font-semibold text-foreground">{step.name.trim() || 'Name this step'}</span>
                    <span className="block text-xs text-muted-foreground">{step.type === 'CHECK' ? 'Confirm · mark done' : step.type === 'ENTRY' ? `Entry · record ${step.entryUnit || 'g'}` : `Count · ${step.unitName || baseUnit || 'finished units'}`}</span>
                  </button>
                  <div className="flex items-center gap-0.5">
                    <button aria-label={`Move ${step.name || `step ${i + 1}`} up`} onClick={() => moveStep(i, 'up')} disabled={i === 0}
                      className="bf-icon-btn">
                      <ChevronUpIcon className="w-5 h-5" />
                    </button>
                    <button aria-label={`Move ${step.name || `step ${i + 1}`} down`} onClick={() => moveStep(i, 'down')} disabled={i === steps.length - 1}
                      className="bf-icon-btn">
                      <ChevronDownIcon className="w-5 h-5" />
                    </button>
                    <button aria-label={`Remove ${step.name || `step ${i + 1}`}`} onClick={() => removeStep(i)} disabled={steps.length === 1}
                      className="bf-icon-btn bf-icon-btn-danger">
                      <XMarkIcon className="w-5 h-5" />
                    </button>
                    <button type="button" aria-expanded={expandedStep === i} aria-controls={`recipe-step-${i}`} onClick={() => setExpandedStep(expandedStep === i ? null : i)} className="bf-icon-btn" aria-label={expandedStep === i ? 'Collapse step' : 'Edit step'}>
                      <ChevronDownIcon className={`h-5 w-5 transition-transform ${expandedStep === i ? 'rotate-180' : ''}`} />
                    </button>
                  </div>
                </div>

                {expandedStep === i && <div id={`recipe-step-${i}`} className="border-t border-border/70 p-4">
                {/* Step name */}
                <div className="mb-3">
                  <label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Step name ${i + 1}`} </span><input type="text" value={step.name} onChange={(e) => updateStep(i, 'name', e.target.value)}
                    placeholder={i === 0 ? 'e.g., Weigh & Prep Materials' : i === 1 ? 'e.g., Fill Bags' : 'Step name'}
                    disabled={loading}
                    className="w-full px-4 py-3 min-h-[48px] rounded-xl bg-card border-2 border-border text-foreground text-sm placeholder:text-muted-foreground/40 focus:outline-none focus:border-emerald-500 transition-all" /></label>
                </div>

                {/* Type toggle */}
                <div className="mb-3">
                  <p className="text-xs text-muted-foreground font-medium block mb-2">What do workers do at this step?</p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <button type="button" aria-pressed={step.type === 'CHECK'} onClick={() => { haptic('light'); updateStep(i, 'type', 'CHECK') }} disabled={loading}
                      className={`bf-select-btn flex-1 justify-start px-4 py-3 ${
                        step.type === 'CHECK' ? 'border-2 border-blue-500 bg-blue-500/15 text-blue-700 ring-2 ring-blue-500/35 dark:text-blue-300' : ''
                      }`}>
                      <CheckCircleIcon className="w-6 h-6 shrink-0" />
                      <div className="text-left">
                        <div>Confirm</div>
                        <div className="text-xs opacity-70 font-normal">Mark done — no counting</div>
                      </div>
                      {step.type === 'CHECK' && <span className="ml-auto text-lg font-bold" aria-hidden="true">✓</span>}
                    </button>
                    <button type="button" aria-pressed={step.type === 'ENTRY'} onClick={() => { haptic('light'); updateStep(i, 'type', 'ENTRY') }} disabled={loading}
                      className={`bf-select-btn justify-start px-4 py-3 ${
                        step.type === 'ENTRY' ? 'border-2 border-amber-500 bg-amber-500/15 text-amber-800 ring-2 ring-amber-500/35 dark:text-amber-200' : ''
                      }`}>
                      <PencilSquareIcon className="w-6 h-6 shrink-0" />
                      <div className="text-left">
                        <div>Record weight</div>
                        <div className="text-xs opacity-70 font-normal">Record one measured value</div>
                      </div>
                      {step.type === 'ENTRY' && <span className="ml-auto text-lg font-bold" aria-hidden="true">✓</span>}
                    </button>
                    <button type="button" aria-pressed={step.type === 'COUNT'} onClick={() => { haptic('light'); updateStep(i, 'type', 'COUNT') }} disabled={loading}
                      className={`bf-select-btn flex-1 justify-start px-4 py-3 ${
                        step.type === 'COUNT' ? 'bf-select-btn-active border-2 ring-2 ring-emerald-500/35' : ''
                      }`}>
                      <HashtagIcon className="w-6 h-6 shrink-0" />
                      <div className="text-left">
                        <div>Count</div>
                        <div className="text-xs opacity-70 font-normal">Workers log quantities</div>
                      </div>
                      {step.type === 'COUNT' && <span className="ml-auto text-lg font-bold" aria-hidden="true">✓</span>}
                    </button>
                  </div>
                </div>

                {step.type === 'ENTRY' && (
                  <MeasurementUnitPicker className="mb-3" value={step.entryUnit} onChange={(value) => updateStep(i, 'entryUnit', value)} />
                )}

                {(i > 0 || step.dependsOnOrder != null) && <label className="block text-sm">Wait for
                  <select className="catalog-field" value={step.dependsOnOrder ?? ''} onChange={e => setSteps(steps.map((s, j) => j === i ? { ...s, dependsOnOrder: Number(e.target.value) || null } : s))}>
                    <option value="">No dependency</option>
                    {step.dependsOnOrder != null && (step.dependsOnOrder < 1 || step.dependsOnOrder > i) && <option value={step.dependsOnOrder}>Choose an earlier step</option>}
                    {steps.slice(0, i).map((s, j) => <option key={j} value={j + 1}>{j + 1}. {s.name}</option>)}
                  </select>
                  <span className="text-xs text-muted-foreground">Linked counts can only use quantities already recorded. Other links wait for completion or the first count in an open batch.</span>
                </label>}
                {/* Unit selector for COUNT steps */}
                {step.type === 'COUNT' && units.filter(u => u.name.trim()).length > 0 && (
                  <div className="mb-3">
                    <p className="text-xs text-muted-foreground font-medium block mb-1.5">What does the worker count on this step?</p>
                    <p className="text-xs text-muted-foreground mb-2">
                      Pick the thing they physically handle. The batch total still tracks in {baseUnit || 'your sellable unit'}.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        aria-pressed={!step.unitName} onClick={() => { haptic('light'); updateStep(i, 'unitName', '') }}
                        disabled={loading}
                        className={`bf-select-btn ${
                          !step.unitName ? 'bf-select-btn-active' : ''
                        }`}
                      >
                        {baseUnit || 'base unit'}
                      </button>
                      {units.filter(u => u.name.trim()).map((u, idx) => (
                        <button
                          key={idx}
                          aria-pressed={step.unitName === u.name} onClick={() => { haptic('light'); updateStep(i, 'unitName', u.name) }}
                          disabled={loading}
                          className={`bf-select-btn ${
                            step.unitName === u.name ? 'bf-select-btn-active' : ''
                          }`}
                        >
                          {u.name} ({(() => {
                            // Display nicely whether smaller ('14 per base') or bigger ('20 base/ea')
                            const r = getBaseRatio(u.name)
                            if (r >= 1) return `${formatRelationCount(r)} ${baseUnit}/ea`
                            if (r > 0) return `${formatRelationCount(1 / r)} per ${baseUnit}`
                            return ''
                          })()})
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Notes */}
                <label className="block min-w-0 w-full"><span className="block basis-full text-xs font-medium text-muted-foreground">{`Instructions (optional) ${i + 1}`} </span><input type="text" value={step.notes} onChange={(e) => updateStep(i, 'notes', e.target.value)}
                  placeholder="Instructions or notes — e.g., Use 3.5g per jar, keep lids tight" disabled={loading}
                  className="w-full px-4 py-3 min-h-[48px] rounded-xl bg-card border-2 border-border text-foreground text-sm placeholder:text-muted-foreground/40 focus:outline-none focus:border-emerald-500 transition-all" /></label>
                </div>}
              </div>
            ))}
          </div>

          <button onClick={addStep} disabled={loading}
            className="bf-btn bf-btn-secondary bf-btn-full mt-3 border-dashed">
            <PlusIcon className="w-4 h-4" />Add another step
          </button>
        </div>

        {/* ── Recipe Check ── */}
        <div className="rounded-xl border border-border bg-card p-5">
          <p className="text-base text-foreground font-semibold block mb-1">Recipe check</p>
          <p className="text-sm text-muted-foreground mb-4">
            Quick sanity check before this becomes a batch template.
          </p>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-muted/45 px-3 py-3">
              <p className="text-xl font-bold tabular-nums text-foreground">{steps.filter(s => s.name.trim()).length}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Steps</p>
            </div>
            <div className="rounded-xl bg-muted/45 px-3 py-3">
              <p className="text-xl font-bold tabular-nums text-foreground">{countStepCount}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Count</p>
            </div>
            <div className="rounded-xl bg-muted/45 px-3 py-3">
              <p className="text-xl font-bold tabular-nums text-foreground">{checkStepCount}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Checks</p>
            </div>
            <div className="rounded-xl bg-muted/45 px-3 py-3">
              <p className="text-xl font-bold tabular-nums text-foreground">{entryStepCount}</p>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Entries</p>
            </div>
          </div>
          <div className="mt-4 space-y-2">
            {validationError && <p className="text-sm text-amber-600 dark:text-amber-400">{validationError}</p>}
            {!name.trim() && <p className="text-xs text-amber-600 dark:text-amber-400">Add a product name.</p>}
            {!baseUnit.trim() && <p className="text-xs text-amber-600 dark:text-amber-400">Add the thing the batch target counts.</p>}
            {emptyStepCount > 0 && <p className="text-xs text-muted-foreground">Empty step{emptyStepCount === 1 ? '' : 's'} will be ignored when saved.</p>}
            {duplicateUnits.length > 0 && <p className="text-xs text-red-500 dark:text-red-400">Duplicate unit name: {Array.from(new Set(duplicateUnits)).join(', ')}.</p>}
            {duplicateSteps.length > 0 && <p className="text-xs text-red-500 dark:text-red-400">Duplicate step name: {Array.from(new Set(duplicateSteps)).join(', ')}.</p>}
            {missingStepUnits.length > 0 && <p className="text-xs text-red-500 dark:text-red-400">Missing unit on: {missingStepUnits.join(', ')}.</p>}
            {!validationError && (
              <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">Looks ready to create batches.</p>
            )}
          </div>
        </div>

        {/* ── Preview ── */}
        {steps.some(s => s.name.trim()) && (
          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-base text-foreground font-semibold block mb-1">Worker preview</p>
            <p className="text-sm text-muted-foreground mb-4">
              Here&apos;s what your team will see for a 500 {baseUnit || 'unit'} batch:
            </p>
            <div className="space-y-2">
              {steps.filter(s => s.name.trim()).map((s, i) => {
                if (s.type === 'CHECK') return (
                  <div key={i} className="flex items-center gap-3 p-3 rounded-xl bg-blue-500/5 border border-blue-500/20">
                    <CheckCircleIcon className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="text-sm text-foreground font-medium">{s.name}</span>
                    <span className="ml-auto text-xs text-blue-600 dark:text-blue-400 font-medium bg-blue-500/10 px-2 py-1 rounded-lg">Checkpoint</span>
                  </div>
                )
                if (s.type === 'ENTRY') return (
                  <div key={i} className="flex items-center gap-3 p-3 rounded-xl bg-amber-500/5 border border-amber-500/20">
                    <PencilSquareIcon className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="text-sm text-foreground font-medium">{s.name}</span>
                    <span className="ml-auto text-xs text-amber-700 dark:text-amber-300 font-medium bg-amber-500/10 px-2 py-1 rounded-lg">Enter {s.entryUnit || 'g'}</span>
                  </div>
                )
                const ratio = s.unitName ? getBaseRatio(s.unitName) : 1
                const unit = s.unitName ? units.find(u => u.name === s.unitName) : null
                const target = Math.ceil(500 / ratio)
                const label = unit?.name || baseUnit || 'units'
                return (
                  <div key={i} className="flex items-center gap-3 p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20">
                    <HashtagIcon className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="text-sm text-foreground font-medium">{s.name}</span>
                    <span className="ml-auto text-sm text-emerald-600 dark:text-emerald-400 font-bold tabular-nums bg-emerald-500/10 px-2 py-1 rounded-lg">{target} {label}</span>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* ── Error ── */}
        {error && (
          <div data-validation-summary tabIndex={-1} role="alert" className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20">
            <p className="text-red-500 dark:text-red-400 text-sm text-center">{error}</p>
          </div>
        )}

        <button type="button" onClick={handleSubmit} disabled={loading} className="bf-btn bf-btn-success bf-btn-lg bf-btn-full">
          {loading ? (isEdit ? 'Saving…' : 'Creating…') : (isEdit ? 'Save Recipe' : 'Create Recipe')}
        </button>
      </fieldset>
    </div>
  )
}
