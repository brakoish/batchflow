import type { Prisma } from '@prisma/client'
import { sameName } from './catalog'

type Item = { id?: string; name: string; brand: string; unitsPerCase?: number | null }
export async function checkItems(tx: Prisma.TransactionClient, organizationId: string, items: Item[], moves: string[], recipeId?: string) {
  const [brands, existing] = await Promise.all([
    tx.brand.findMany({ where: { organizationId } }),
    tx.product.findMany({ where: { organizationId }, select: { id: true, name: true, brand: true, recipeId: true, archivedAt: true } }),
  ])
  for (const item of items) {
    if (item.unitsPerCase != null && (!Number.isSafeInteger(item.unitsPerCase) || item.unitsPerCase <= 0 || item.unitsPerCase > 2147483647)) return 'Use a positive whole number for items per case.'
    const brand = brands.find(b => sameName(b.name, item.brand))
    if (brand?.archivedAt) return 'Restore the archived brand in Catalog first.'
    if (brand) item.brand = brand.name
    const current = existing.find(p => p.id === item.id)
    if (current && current.recipeId !== recipeId && !moves.includes(current.id)) return 'Confirm moving ' + current.name + ' from its current recipe.'
    if (!current && existing.some(p => sameName(p.brand || '', item.brand) && sameName(p.name, item.name))) return 'This item already exists for this brand. Check archived items too.'
    if (recipeId && existing.some(p => p.id !== item.id && p.recipeId === recipeId && sameName(p.name, item.name))) return 'This recipe already contains an item with that name.'
  }
  return ''
}

type Snapshot = {
  name: string; description: string | null; baseUnit: string; category: string
  units: {name: string; ratio: number}[]
  steps: {name: string; notes: string | null; type: string; entryUnit: string | null; unit: {name: string} | null; isOutput: boolean; dependsOnOrder: number | null}[]
  products: {name: string; brand: string | null; materialWeightGrams: number | null; variations: {name: string}[]}[]
}

export function recipeChanges(before: Snapshot, after: Snapshot) {
  const summarize = (r: Snapshot) => ({
    Recipe: [r.name, r.category, r.baseUnit, r.description].filter(Boolean).join(' · '),
    Packaging: r.units.map(u => u.name + ' × ' + u.ratio).join(', '),
    Steps: r.steps.map(s => [s.name, s.type, s.entryUnit || s.unit?.name, s.isOutput && 'finished stock', s.dependsOnOrder && 'after #' + s.dependsOnOrder, s.notes].filter(Boolean).join(' ')).join(' → '),
    Items: r.products.map(p => [p.brand, p.name, p.materialWeightGrams, ...p.variations.map(v => v.name)].filter(Boolean).join(' ')).join(', '),
  })
  const a = summarize(before)
  const b = summarize(after)
  return (Object.keys(a) as (keyof typeof a)[]).filter(k => a[k] !== b[k]).map(k => k + ' changed from ' + (a[k] || 'none') + ' to ' + (b[k] || 'none'))
}
