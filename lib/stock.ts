import { prisma } from '@/lib/prisma'
import { getProducedBaseUnits, getRemovedQuantity } from '@/lib/inventory'
import { stockAfterAdjustments } from '@/lib/operationalView'

type StockBatch = {
  id: string
  name: string
  baseUnit: string
  status: string
  recipe: { id: string; name: string; brand: string | null }
  product: { id: string; name: string; brand: string | null } | null
  steps: { name: string; order: number; type: string; completedQuantity: number; unitRatio: number }[]
  removals: { quantity: number }[]
}

export type ProductStock = {
  key: string
  recipeId: string
  productId: string | null
  product: string
  brand: string
  baseUnit: string
  produced: number
  removed: number
  onHand: number
  adjusted: boolean
  batches: { id: string; name: string; onHand: number; status: string }[]
}

export async function getProductStock(organizationId: string) {
  const [batches, adjustments] = await Promise.all([
    prisma.batch.findMany({
      where: { organizationId },
      select: {
        id: true,
        name: true,
        baseUnit: true,
        status: true,
        recipe: { select: { id: true, name: true, brand: true } },
        product: { select: { id: true, name: true, brand: true } },
        steps: {
          orderBy: { order: 'asc' },
          select: { name: true, order: true, type: true, isOutput: true, completedQuantity: true, unitRatio: true },
        },
        removals: { select: { quantity: true } },
      },
      orderBy: { startDate: 'desc' },
    }),
    prisma.stockAdjustment.findMany({
      where: { organizationId },
      select: { recipeId: true, productId: true, quantityDelta: true },
    }),
  ])

  return summarizeStock(batches, adjustments)
}

export function summarizeStock(batches: StockBatch[], adjustments: { recipeId: string; productId: string | null; quantityDelta: number }[]) {
  const products = new Map<string, ProductStock>()
  for (const batch of batches) {
    const produced = getProducedBaseUnits(batch.steps)
    const removed = getRemovedQuantity(batch.removals)

    const brand = batch.product?.brand?.trim() || batch.recipe.brand?.trim() || 'Unassigned'
    const productKey = batch.product?.id || `recipe:${batch.recipe.id}`
    const current = products.get(productKey) || {
      key: productKey,
      recipeId: batch.recipe.id,
      productId: batch.product?.id || null,
      product: batch.product?.name || batch.recipe.name,
      brand,
      baseUnit: batch.baseUnit,
      produced: 0,
      removed: 0,
      onHand: 0,
      adjusted: false,
      batches: [],
    }
    const batchOnHand = Math.max(0, produced - removed)
    current.produced += produced
    current.removed += removed
    current.onHand += batchOnHand
    current.batches.push({ id: batch.id, name: batch.name, onHand: batchOnHand, status: batch.status })
    products.set(productKey, current)
  }

  for (const product of products.values()) {
    const deltas = adjustments.filter(adjustment => (adjustment.productId || `recipe:${adjustment.recipeId}`) === product.key).map(adjustment => adjustment.quantityDelta)
    product.onHand = stockAfterAdjustments(product.onHand, deltas)
    product.adjusted = deltas.length > 0
  }

  return [...products.values()]
}

export async function productBalance(
  prisma: import('@prisma/client').Prisma.TransactionClient,
  organizationId: string, recipeId: string, productId: string | null,
) {
  const [batches, adjustments] = await Promise.all([
    prisma.batch.findMany({
      where: {
        organizationId,
        ...(productId ? { productId } : { recipeId, productId: null }),
      },
      select: {
        steps: { select: { name: true, order: true, type: true, isOutput: true, completedQuantity: true, unitRatio: true } },
        removals: { select: { quantity: true } },
      },
    }),
    prisma.stockAdjustment.findMany({
      where: {
        organizationId,
        ...(productId ? { productId } : { recipeId, productId: null }),
      },
      select: { quantityDelta: true },
    }),
  ])

  const recordedQuantity = batches.reduce((sum, batch) => (
    sum + Math.max(0, getProducedBaseUnits(batch.steps) - getRemovedQuantity(batch.removals))
  ), 0)
  const adjustmentTotal = adjustments.reduce((sum, adjustment) => sum + adjustment.quantityDelta, 0)
  return recordedQuantity + adjustmentTotal
}
