import { recipeError } from '@/lib/catalog'
import { checkItems } from '@/lib/recipeSetup'
import { withOperationalLock } from '@/lib/operationalLock'
import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireSession, requireSupervisorOrOwner } from '@/lib/auth'
import { normalizeProcessingCategory } from '@/lib/processingCategories'

const BATCH_OVERRIDE_RECIPE_NAME = '__batchflow_batch_overrides'

function findDuplicate(values: string[]) {
  const seen = new Set<string>()
  for (const value of values) {
    const normalized = value.trim().toLowerCase()
    if (!normalized) continue
    if (seen.has(normalized)) return value.trim()
    seen.add(normalized)
  }
  return null
}

export async function GET() {
  try {
    const session = await requireSession()

    const recipes = await prisma.recipe.findMany({
      where: {
        organizationId: session.user.organizationId,
        archivedAt: null,
        name: { not: BATCH_OVERRIDE_RECIPE_NAME },
      },
      include: {
        units: { orderBy: { order: 'asc' } },
        steps: {
          orderBy: { order: 'asc' },
          include: { unit: true, materials: true },
        },
        products: { where: { archivedAt: null }, orderBy: { name: 'asc' }, include: { variations: { where: { archivedAt: null }, orderBy: { name: 'asc' } } } },
        _count: { select: { batches: true } },
      },
      orderBy: { createdAt: 'desc' },
    })

    return NextResponse.json({ recipes })
  } catch (error) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireSupervisorOrOwner()

    const { name, brand, description, baseUnit, category, units, steps, products, confirmedMoves = [] } = await request.json()
    return await withOperationalLock(session.user.organizationId, async prisma => {

      const invalid = recipeError(steps, units || [])
      if (invalid) return NextResponse.json({ error: invalid }, { status: 400 })
      if (!name?.trim() || !steps || steps.length === 0) {
        return NextResponse.json({ error: 'Name and steps are required' }, { status: 400 })
      }

      const cleanUnits = (units || []).filter((u: { name: string }) => String(u.name || '').trim())
      const cleanSteps = (steps || []).filter((s: { name: string }) => String(s.name || '').trim())
      const normalizedCategory = normalizeProcessingCategory(category)
      if (cleanSteps.length === 0) {
        return NextResponse.json({ error: 'Add at least one named step' }, { status: 400 })
      }
      if (normalizedCategory === 'FLOWER') {
        const first = cleanSteps[0]
        const last = cleanSteps[cleanSteps.length - 1]
        if (first.type !== 'ENTRY' || String(first.entryUnit || 'g').toLowerCase() !== 'g' || /waste|shake/i.test(first.name)) {
          return NextResponse.json({ error: 'Flower workflows must start with an input weight Entry in grams' }, { status: 400 })
        }
        if (last.type !== 'ENTRY' || String(last.entryUnit || 'g').toLowerCase() !== 'g' || !/waste/i.test(last.name)) {
          return NextResponse.json({ error: 'Flower workflows must end with a waste weight Entry in grams' }, { status: 400 })
        }
      }
      const duplicateUnit = findDuplicate(cleanUnits.map((u: { name: string }) => u.name))
      const duplicateStep = findDuplicate(cleanSteps.map((s: { name: string }) => s.name))
      const cleanProducts = (products || []).map((product: string | { id?: string; name?: string; brand?: string; unitsPerCase?: number; materialWeightGrams?: number | string | null; variations?: string[] }) => ({
        id: typeof product === 'string' ? undefined : String(product?.id || '') || undefined,
        name: String(typeof product === 'string' ? product : product?.name || '').trim().slice(0, 120),
        brand: String(typeof product === 'string' ? brand || '' : product?.brand || '').trim().slice(0, 100),
        unitsPerCase: typeof product === 'string' ? null : product.unitsPerCase ?? null,
        materialWeightGrams: typeof product === 'string' || product.materialWeightGrams == null || product.materialWeightGrams === '' ? null : Number(product.materialWeightGrams),
        variations: typeof product === 'string' ? [] : [...new Map((product.variations || []).map(value => String(value).trim().slice(0, 120)).filter(Boolean).map(value => [value.toLowerCase(), value])).values()],
      })).filter((product: { name: string }) => product.name)
      const duplicateProduct = findDuplicate(cleanProducts.map((product: { name: string }) => product.name))
      if (duplicateUnit) {
        return NextResponse.json({ error: `Unit names must be unique: ${duplicateUnit}` }, { status: 400 })
      }
      if (duplicateStep) {
        return NextResponse.json({ error: `Step names must be unique: ${duplicateStep}` }, { status: 400 })
      }
      if (duplicateProduct) {
        return NextResponse.json({ error: `Product names must be unique: ${duplicateProduct}` }, { status: 400 })
      }
      if (cleanProducts.some((product: { brand: string }) => !product.brand)) {
        return NextResponse.json({ error: 'Add a brand for each finished product' }, { status: 400 })
      }
      if (cleanProducts.some((product: { materialWeightGrams: number | null }) => product.materialWeightGrams != null && (!Number.isFinite(product.materialWeightGrams) || product.materialWeightGrams <= 0))) {
        return NextResponse.json({ error: 'Material weight per item must be greater than 0 grams' }, { status: 400 })
      }
      const existingProductIds = cleanProducts.map((product: { id?: string }) => product.id).filter((id): id is string => Boolean(id))
      if (existingProductIds.length) {
        const ownedCount = await prisma.product.count({ where: { id: { in: existingProductIds }, organizationId: session.user.organizationId, archivedAt: null } })
        if (ownedCount !== existingProductIds.length) return NextResponse.json({ error: 'One or more products are unavailable' }, { status: 400 })
      }

      const issue = await checkItems(prisma, session.user.organizationId, cleanProducts, confirmedMoves)
      if (issue) return NextResponse.json({ error: issue }, { status: 409 })

      const productBrands: string[] = [...new Set<string>(cleanProducts.map((product: { brand: string }) => product.brand))]
      await prisma.brand.createMany({
        data: productBrands.map((brandName) => ({
          name: brandName,
          organizationId: session.user.organizationId,
        })),
        skipDuplicates: true,
      })

      const recipe = await prisma.recipe.create({
        data: {
          name,
          brand: null,
          description,
          baseUnit: baseUnit || 'units',
          category: normalizedCategory,
          organizationId: session.user.organizationId,
          units: {
            create: cleanUnits.map((u: { name: string; ratio: number }, i: number) => ({
              name: String(u.name).trim(),
              ratio: u.ratio || 1,
              order: i,
            })),
          },
          products: {
            create: cleanProducts.filter((product: { id?: string }) => !product.id).map((product: { name: string; brand: string; unitsPerCase: number | null; materialWeightGrams: number | null; variations: string[] }) => ({
              name: product.name,
              brand: product.brand,
              unitsPerCase: product.unitsPerCase,
              materialWeightGrams: product.materialWeightGrams,
              organizationId: session.user.organizationId,
              variations: { create: product.variations.map(name => ({ name })) },
            })),
          },
        },
        include: { units: true },
      })

      for (const product of cleanProducts.filter((item: { id?: string }) => item.id)) {
        await prisma.product.update({ where: { id: product.id }, data: { recipeId: recipe.id, brand: product.brand, materialWeightGrams: product.materialWeightGrams, archivedAt: null } })
        for (const variationName of product.variations) {
          const existingVariation = await prisma.productVariation.findFirst({ where: { productId: product.id!, name: { equals: variationName, mode: 'insensitive' } }, select: { id: true } })
          if (existingVariation) await prisma.productVariation.update({ where: { id: existingVariation.id }, data: { name: variationName, archivedAt: null } })
          else await prisma.productVariation.create({ data: { productId: product.id!, name: variationName } })
        }
      }

      // Create steps with unit references and materials
      for (let i = 0; i < cleanSteps.length; i++) {
        const step = cleanSteps[i]
        const unitRef = step.unitName
          ? recipe.units.find((u) => u.name === step.unitName)
          : null

        const createdStep = await prisma.recipeStep.create({
          data: {
            recipeId: recipe.id,
            name: step.name,
            notes: step.notes || null,
            type: step.type === 'CHECK' ? 'CHECK' : step.type === 'ENTRY' ? 'ENTRY' : 'COUNT',
            entryUnit: step.type === 'ENTRY' ? String(step.entryUnit || 'g').trim().slice(0, 30) || 'g' : null,
            order: i + 1,
            isOutput: step.isOutput === true,
            dependsOnOrder: step.dependsOnOrder ?? null,
            unitId: unitRef?.id || null,
          },
        })

        // Create materials for this step
        if (step.materials && step.materials.length > 0) {
          await prisma.stepMaterial.createMany({
            data: step.materials.map((m: { name: string; quantityPerUnit: number; unit: string }) => ({
              recipeStepId: createdStep.id,
              name: m.name,
              quantityPerUnit: m.quantityPerUnit,
              unit: m.unit || 'units',
            })),
          })
        }
      }

      const full = await prisma.recipe.findUnique({
        where: { id: recipe.id },
        include: {
          units: { orderBy: { order: 'asc' } },
          steps: { orderBy: { order: 'asc' }, include: { unit: true, materials: true } },
          products: { where: { archivedAt: null }, orderBy: { name: 'asc' }, include: { variations: { where: { archivedAt: null }, orderBy: { name: 'asc' } } } },
        },
      })

      const changes = ['Created recipe']
      if (changes.length) await prisma.recipeRevision.create({ data: { recipeId: recipe.id, actor: session.user.name, changes } })
      return NextResponse.json({ recipe: full })
    })
  } catch (error) {
    console.error('Create recipe error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
