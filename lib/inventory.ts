type InventoryStep = {
  name: string
  order: number
  type?: string
  isOutput?: boolean
  completedQuantity: number
  unitRatio?: number | null
}

const SKIPPED_PREFIX = '[Skipped] '

export function getFinishedOutputStep<T extends Pick<InventoryStep, 'name' | 'order' | 'type' | 'isOutput'>>(steps: T[]) {
  return [...steps]
    .filter((step) => step.type === 'COUNT' && !step.name.startsWith(SKIPPED_PREFIX))
    .sort((a, b) => Number(!!b.isOutput) - Number(!!a.isOutput) || b.order - a.order)[0] || null
}

export function getProducedBaseUnits(steps: InventoryStep[]) {
  const output = getFinishedOutputStep(steps)
  if (!output) return 0
  return Math.max(0, Math.floor(output.completedQuantity * (output.unitRatio || 1)))
}

export function getRemovedQuantity(removals: { quantity: number }[] = []) {
  return removals.reduce((sum, removal) => sum + removal.quantity, 0)
}

export const outputSteps = {
  where: { type: 'COUNT' as const, NOT: { name: { startsWith: SKIPPED_PREFIX } } },
  orderBy: [{ isOutput: 'desc' as const }, { order: 'desc' as const }],
  take: 1,
  select: { id: true, name: true, order: true, type: true, isOutput: true },
}

export function finishedLogUnits(log: {
  quantity: number
  batchStepId: string
  batchStep: { unitRatio: number; batch: { steps: (Pick<InventoryStep, 'name' | 'order' | 'type' | 'isOutput'> & { id: string })[] } }
}) {
  const output = getFinishedOutputStep(log.batchStep.batch.steps)
  return output?.id === log.batchStepId ? log.quantity * log.batchStep.unitRatio : 0
}

export function productionRate(units: number, completedHours: number) {
  return completedHours > 0 ? Math.round(units / completedHours * 10) / 10 : null
}

export function quantityPresets(remaining: number | null, last?: number | null) {
  return [25, 50, 100].filter(n => n !== last && (remaining === null || n < remaining))
}
