'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { categoryLabel, PROCESSING_CATEGORIES } from '@/lib/processingCategories'
import { matchesItem, sameName, splitNames } from '@/lib/catalog'
import type { ProductStock } from '@/lib/stock'
import CatalogTabs from './CatalogTabs'
import usePins from './usePins'

type Row = { id: string; name: string; archivedAt: string | null }
type Item = Row & {
  brand: string | null; unitsPerCase: number | null; materialWeightGrams: number | null
  variations: Row[]
  recipe: Row & { category: string; baseUnit: string; units: { name: string; ratio: number }[]; steps: { name: string; type: string; isOutput: boolean }[] }
}
const panel = 'rounded-xl border border-border bg-card p-4 space-y-3'
const secondary = 'bf-btn bf-btn-secondary bf-btn-sm'
const muted = 'text-xs text-muted-foreground'

function warning(item: Item) {
  if (item.recipe.archivedAt) return 'Restore the recipe'
  if (!item.recipe.steps.length) return 'Add recipe steps'
  if (!item.variations.some(v => !v.archivedAt)) return 'Add a variation'
  if (!item.recipe.steps.some(s => s.type === 'COUNT')) return 'No finished count'
  if (!item.unitsPerCase && !item.recipe.units.length) return 'No packaging set'
  return ''
}

export default function ProductsManager({ products, brands, stock, userKey, recent, recentBatchIds }: {
  products: Item[]; brands: Row[]; stock: ProductStock[]; userKey: string; recent: string[]; recentBatchIds: string[]
}) {
  const router = useRouter()
  const params = useSearchParams()
  const brand = brands.find(b => b.id === params.get('brand'))
  const item = products.find(p => p.id === params.get('item'))
  const brandTab = params.get('tab') === 'brands' || !!brand
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [archived, setArchived] = useState(false)
  const [sort, setSort] = useState('all')
  const [names, setNames] = useState('')
  const [newBrand, setNewBrand] = useState('')
  const [target, setTarget] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const { pins, toggle } = usePins(userKey)
  const balances = new Map(stock.map(s => [s.productId, s]))
  const active = products.filter(p => !p.archivedAt)
  const forBrand = (b: Row) => active.filter(p => p.brand === b.name)
  const visible = products.filter(p => Boolean(p.archivedAt) === archived && (!brand || p.brand === brand.name)
    && (!category || p.recipe.category === category) && matchesItem(p, p.recipe.category, query)
    && (sort !== 'pins' || pins.includes(p.id)) && (sort !== 'issues' || warning(p))
    && (!['popular', 'recent'].includes(sort) || recent.includes(p.id)))
  const frequency = (id: string) => recent.filter(p => p === id).length
  if (sort === 'popular') visible.sort((a, b) => frequency(b.id) - frequency(a.id))
  if (sort === 'recent') visible.sort((a, b) => recent.indexOf(a.id) - recent.indexOf(b.id))
  if (sort === 'all') visible.sort((a, b) => Number(pins.includes(b.id)) - Number(pins.includes(a.id)))
  const matches = brands.filter(b => Boolean(b.archivedAt) === archived && (b.name.toLowerCase().includes(query.trim().toLowerCase()) || forBrand(b).some(p => matchesItem(p, p.recipe.category, query))))
  const related = item ? [item] : brand ? forBrand(brand) : []
  const history = stock.flatMap(s => related.some(p => p.id === s.productId) ? s.batches : [])
  const latest = recentBatchIds.map(id => history.find(b => b.id === id)).filter(b => !!b)
  const orderedHistory = [...latest, ...history.filter(b => !recentBatchIds.includes(b.id))]
  const duplicateBrand = brands.find(b => sameName(b.name, newBrand))
  const duplicates = splitNames(names).filter(n => item?.variations.some(v => sameName(v.name, n)))

  async function save(url: string, body: object, method = 'PATCH') {
    if (busy) return
    setMessage(''); setBusy(true)
    try {
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const result = await res.json()
      if (!res.ok) { setMessage(result.error || 'Could not save.'); return }
      setNames(''); setNewBrand(''); setTarget('')
      setMessage(result.count == null ? 'Saved.' : result.count + ' added. Existing names were skipped.')
      router.refresh()
    } catch { setMessage('Could not confirm the change. Refresh to check.') }
    finally { setBusy(false) }
  }

  function actions(row: Row, parent?: string) {
    const url = '/api/products/' + (parent ? parent + '/variations/' : '') + row.id
    return <div className="flex flex-wrap gap-2">
      <button className={secondary} onClick={() => {
        const name = window.prompt('Rename ' + row.name, row.name)?.trim()
        if (name && name !== row.name) save(url, { name })
      }}>Rename</button>
      <button className={secondary} onClick={() => {
        if (row.archivedAt || confirm('Archive ' + row.name + '? Existing history stays intact.')) save(url, { archived: !row.archivedAt })
      }}>{row.archivedAt ? 'Restore' : 'Archive'}</button>
    </div>
  }

  return <>
    <CatalogTabs active={brandTab ? 'Brands' : 'Items'} />
    <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm [overflow-wrap:anywhere]">
      {message && <p role="status" className="rounded-lg bg-muted p-3">{message}</p>}
      {(brand || item) && <Link className="inline-block font-medium" href={brand ? '/products?tab=brands' : '/products'}>← All {brand ? 'brands' : 'items'}</Link>}
      {brand && <section className={panel}>
        <h2 className="text-xl font-semibold">{brand.name} {brand.archivedAt && '· Archived'}</h2>
        <p>{related.length} active items · {related.reduce((n, p) => n + p.variations.filter(v => !v.archivedAt).length, 0)} variations</p>
        <div className="flex gap-2 flex-wrap">
          {!brand.archivedAt && <button className={secondary} onClick={() => {
            const name = prompt('New brand name', brand.name)
            if (name && confirm('Rename this brand on all its items and recipes?')) save('/api/brands', { id: brand.id, action: 'rename', name })
          }}>Rename</button>}
          <button className={secondary} onClick={() => save('/api/brands', { id: brand.id, action: brand.archivedAt ? 'restore' : 'archive' })}>{brand.archivedAt ? 'Restore' : 'Archive'}</button>
          {!brand.archivedAt && <Link className={secondary} href={'/batches/new?new=1&brand=' + encodeURIComponent(brand.name)}>+ New item</Link>}
        </div>
        {!brand.archivedAt && <details><summary className="cursor-pointer">Merge into another brand</summary>
          <select className="catalog-field my-2" aria-label="Brand to keep" value={target} onChange={e => setTarget(e.target.value)}>
            <option value="">Choose brand to keep</option>
            {brands.filter(b => b.id !== brand.id && !b.archivedAt).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <button className={secondary} disabled={!target} onClick={() => {
            if (confirm('Move all items (including archived items) and recipes to ' + brands.find(b => b.id === target)?.name + ' and archive ' + brand.name + '? Restoring the name will not reverse this move.')) save('/api/brands', { id: brand.id, action: 'merge', targetId: target })
          }}>Merge brands</button>
        </details>}
      </section>}
      {item && <>
        <section className={panel}>
          <p className={muted}>{item.brand} · {categoryLabel(item.recipe.category)} {item.archivedAt && '· Archived'}</p>
          <h2 className="text-xl font-semibold">{item.name}</h2>
          <p>{balances.get(item.id)?.onHand ?? 0} {item.recipe.baseUnit} on hand {item.materialWeightGrams && '· ' + item.materialWeightGrams + 'g each'}</p>
          {warning(item) && <p className="text-amber-700 dark:text-amber-300">{warning(item)}</p>}
          <div className="flex flex-wrap gap-2">
            {!item.archivedAt && !item.recipe.archivedAt && <>
              <Link className="bf-btn bf-btn-primary bf-btn-sm" href={'/batches/new?item=' + item.id}>New batch</Link>
              <Link className={secondary} href={'/batches/new?copy=' + item.id}>Copy item</Link>
            </>}
            {actions(item)}
          </div>
        </section>
        <section className={panel}>
          <h3 className="font-semibold">Variations</h3>
          {item.variations.map(v => <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
            {v.name} {v.archivedAt && '· Archived'}{actions(v, item.id)}
          </div>)}
          {!item.archivedAt && <>
            <label className="block">Add strain or flavor<textarea className="catalog-field mt-1" placeholder="Separate variations with commas or new lines" value={names} onChange={e => setNames(e.target.value)} /></label>
            {!!duplicates.length && <p>Already listed or archived · {duplicates.join(', ')}</p>}
            <button className={secondary} disabled={splitNames(names).length <= duplicates.length} onClick={() => save('/api/products/' + item.id + '/variations', { names }, 'POST')}>Add variations</button>
          </>}
        </section>
        <section className={panel}>
          <h3 className="font-semibold">Recipe · {item.recipe.name}</h3>
          <ol>{item.recipe.steps.map((s, i) => <li key={i}>{i + 1}. {s.name} {s.isOutput && '· Finished stock'}</li>)}</ol>
          <p>{item.unitsPerCase ? item.unitsPerCase + ' per case' : 'No case override'}</p>
          {item.recipe.units.map(u => <p key={u.name}>1 {u.name} = {u.ratio} {item.recipe.baseUnit}</p>)}
          <div className="flex flex-wrap gap-2">
            <button className={secondary} onClick={() => {
              const size = prompt('Items per case for future batches. Leave blank to use the recipe.', String(item.unitsPerCase || ''))
              if (size !== null) save('/api/products/' + item.id, { unitsPerCase: size.trim() ? Number(size) || 0 : null })
            }}>Set case size</button>
            <Link className={secondary} href={item.recipe.archivedAt ? '/recipes/archived' : '/recipes?edit=' + item.recipe.id}>{item.recipe.archivedAt ? 'Archived recipes' : 'Edit recipe'}</Link>
          </div>
        </section>
      </>}
      {!item && <>
        {brandTab && !brand && <details className={panel}><summary className="cursor-pointer font-semibold">+ New brand</summary>
          <input className="catalog-field" aria-label="Brand name" placeholder="Brand name" value={newBrand} onChange={e => setNewBrand(e.target.value)} />
          {duplicateBrand && <p>{duplicateBrand.archivedAt ? 'Restore this brand from Archived.' : 'Brand already exists.'}</p>}
          <button className={secondary} disabled={!!duplicateBrand || !newBrand.trim()} onClick={() => save('/api/brands', { name: newBrand }, 'POST')}>Add brand</button>
        </details>}
        <input type="search" className="catalog-field" placeholder="Search brand, item, variation, weight or category" aria-label="Search catalog" value={query} onChange={e => setQuery(e.target.value)} />
        <div className="flex items-center gap-2">
          {(!brandTab || brand) && <>
            <select className="catalog-field" aria-label="Category" value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {PROCESSING_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
            <select className="catalog-field" aria-label="Show items" value={sort} onChange={e => setSort(e.target.value)}>
              <option value="all">All items</option><option value="pins">Pinned</option><option value="recent">Recent</option><option value="popular">Popular</option><option value="issues">Setup checks</option>
            </select>
          </>}
          <label className="flex gap-1"><input type="checkbox" checked={archived} onChange={e => setArchived(e.target.checked)} />Archived</label>
        </div>
        {brandTab && !brand ? <>
          <p className={muted}>{matches.length} {matches.length === 1 ? 'brand' : 'brands'}</p>
          {matches.map(b => <Link key={b.id} href={'/products?brand=' + b.id} className={panel + ' flex items-center justify-between !space-y-0'}><strong>{b.name}</strong><span>{forBrand(b).length} {forBrand(b).length === 1 ? 'item' : 'items'} ›</span></Link>)}
        </> : <>
          <p className={muted}>{visible.length} {visible.length === 1 ? 'item' : 'items'} {['recent','popular'].includes(sort) && '· Based on the last 50 batches'}</p>
          {visible.map(p => <div key={p.id} className="flex items-center rounded-xl border border-border bg-card">
            <button className="p-3 text-xl" aria-pressed={pins.includes(p.id)} aria-label={'Pin ' + p.name} onClick={() => toggle(p.id)}>{pins.includes(p.id) ? '★' : '☆'}</button>
            <Link href={'/products?item=' + p.id} className="min-w-0 flex-1 py-3 pr-2">
              <div className={muted}>{p.brand || 'No brand'} · {categoryLabel(p.recipe.category)}</div>
              <strong>{p.name}</strong>
              <div className={muted}>{p.variations.filter(v => !v.archivedAt).length} variations · {balances.get(p.id)?.onHand ?? 0} on hand</div>
              {warning(p) && <div className="text-xs text-amber-700 dark:text-amber-300">{warning(p)}</div>}
            </Link>
            {!p.archivedAt && !p.recipe.archivedAt && <Link className={secondary + ' mr-2'} href={'/batches/new?item=' + p.id}>+ Batch</Link>}
          </div>)}
        </>}
      </>}
      {!!related.length && <section className={panel}><h3 className="font-semibold">Batch history</h3>
        {!history.length && <p>No batches yet.</p>}
        {orderedHistory.map(b => <Link className="block" key={b.id} href={'/batches/' + b.id}>{b.name} · {b.status.toLowerCase()} ›</Link>)}
      </section>}
    </fieldset>
  </>
}
