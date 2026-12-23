import { categoryLabel } from './processingCategories'

const normalized = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()
export function sameName(a: string, b: string) {
  return normalized(a) === normalized(b)
}

export function splitNames(text: string) {
  const names = text.split(/[,\n]/).map(name => name.trim().replace(/\s+/g, ' ')).filter(Boolean)
  return names.filter((name, i) => names.findIndex(other => sameName(name, other)) === i)
}

export function matchesItem(item: { name: string; brand?: string | null; materialWeightGrams?: number | null; variations?: {name: string}[] }, category: string, query: string) {
  const words = normalized([item.name, item.brand, categoryLabel(category), item.materialWeightGrams ? item.materialWeightGrams + 'g' : '', ...item.variations?.map(v => v.name) || []].join(' '))
  return normalized(query).split(' ').every(token => words.includes(token))
}

export function caseBreakdown(total: number, size?: number | null) {
  return size ? { cases: Math.floor(total / size), loose: total % size } : null
}

type Step = { name: string; type?: string; unitName?: string; dependsOnOrder?: number | null; isOutput?: boolean }
export function recipeError(steps: Step[], units: {name: string; ratio: number}[]) {
  if (!steps?.length || steps.some(s => !s.name?.trim())) return 'Give each step a name.'
  if (units.some(u => !u.name?.trim() || !Number.isFinite(u.ratio) || u.ratio <= 0)) return 'Each package needs a name and a positive conversion.'
  if (steps.filter(s => s.isOutput).length > 1) return 'Choose only one finished count.'
  for (const [i, s] of steps.entries()) {
    if (s.type && !['CHECK', 'COUNT', 'ENTRY'].includes(s.type)) return 'Choose a valid step type.'
    if (s.isOutput && s.type !== 'COUNT') return 'Only a count can add finished stock.'
    if (s.unitName && !units.some(u => u.name === s.unitName)) return 'Check the packaging for ' + s.name + '.'
    const prior = s.dependsOnOrder
    if (prior != null && (!Number.isInteger(prior) || prior < 1 || prior > i)) return 'Choose an earlier step for ' + s.name + '.'
  }
  return ''
}

type BatchStep = { targetQuantity?: number | null; name: string; type: string; status: string; recipeStepId?: string; dependsOnRecipeStepId?: string | null; completedQuantity: number; unitRatio?: number | null }
export function dependencyLimit(step: BatchStep, steps: BatchStep[]) {
  if (!step.dependsOnRecipeStepId) return null
  const prior = steps.find(s => s.recipeStepId === step.dependsOnRecipeStepId)
  if (!prior) return 0
  if (prior.name.startsWith('[Skipped] ')) return null
  if (step.type !== 'COUNT' || prior.type !== 'COUNT') {
    const openCount = prior.type === 'COUNT' && prior.targetQuantity === null
    return prior.status === 'COMPLETED' || (openCount && prior.completedQuantity > 0) ? null : 0
  }
  const available = prior.completedQuantity * (prior.unitRatio || 1) / (step.unitRatio || 1)
  return Math.max(0, (prior.status === 'COMPLETED' ? Math.ceil(available) : Math.floor(available)) - step.completedQuantity)
}

// Dependencies follow the original step through a reorder. A removed parent
// becomes 0 so validation asks the editor to choose again.
export function reorderSteps<T extends { dependsOnOrder?: number | null }>(steps: T[], from: number, to?: number) {
  const next = [...steps]
  const [moved] = next.splice(from, 1)
  if (to != null) next.splice(to, 0, moved)
  return next.map(s => s.dependsOnOrder ? { ...s, dependsOnOrder: next.indexOf(steps[s.dependsOnOrder - 1]) + 1 } : s)
}

export function violatesLink(steps: BatchStep[], changed: BatchStep, total: number) {
  const next = steps.map(s => s.recipeStepId === changed.recipeStepId
    ? { ...s, completedQuantity: total, status: s.targetQuantity != null && total >= s.targetQuantity ? 'COMPLETED' : 'IN_PROGRESS' }
    : s)
  return next.some(s => {
    if (!s.dependsOnRecipeStepId || !s.completedQuantity || s.name.startsWith('[Skipped] ')) return false
    if (s.recipeStepId !== changed.recipeStepId && s.dependsOnRecipeStepId !== changed.recipeStepId) return false
    const allowed = dependencyLimit({ ...s, completedQuantity: 0 }, next)
    return allowed != null && s.completedQuantity > allowed
  })
}
