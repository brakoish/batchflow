'use client'

import { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { CheckCircleIcon, DocumentDuplicateIcon, HashtagIcon, PencilIcon, PencilSquareIcon, TrashIcon } from '@heroicons/react/24/solid'
import { matchesItem } from '@/lib/catalog'
import RecipeBuilder from './RecipeBuilder'
import EmptyState from '@/app/components/EmptyState'
import ConfirmModal from '@/app/components/ConfirmModal'
import { categoryLabel } from '@/lib/processingCategories'

type Recipe = {
  id: string; name: string; brand: string | null; description: string | null; baseUnit: string; category?: string
  units: { name: string; ratio: number }[]
  products: { id: string; name: string; brand: string | null; unitsPerCase: number | null; materialWeightGrams?: number | null; variations?: { name: string }[] }[]
  steps: { id: string; name: string; notes: string | null; type: string; unit: { name: string } | null; entryUnit?: string | null; materials: { name: string; quantityPerUnit: number; unit: string }[] }[]
  revisions?: { id: string; createdAt: string; actor: string; changes: string[] }[]
  _count: { batches: number }
}
type AvailableProduct = { id: string; name: string; brand: string | null; recipeId: string; unitsPerCase: number | null; materialWeightGrams?: number | null; variations?: { name: string }[] }
type ConfirmAction = {
  title: string
  message?: string
  confirmLabel: string
  confirmStyle?: 'danger' | 'primary'
  onConfirm: () => void
}

export default function RecipesClient({ initialRecipes, availableProducts }: { initialRecipes: Recipe[]; availableProducts: AvailableProduct[] }) {
  const [recipes, setRecipes] = useState(initialRecipes)
  useEffect(() => setRecipes(initialRecipes), [initialRecipes])
  const params = useSearchParams()
  const [query, setQuery] = useState('')
  const [editId, setEditId] = useState<string | null>(params.get('edit'))
  const filtered = recipes.filter(r => matchesItem({ name: r.name }, r.category || '', query) || r.products.some(p => matchesItem(p, r.category || '', query)))
  const [deleting, setDeleting] = useState<string | null>(null)
  const [duplicating, setDuplicating] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const router = useRouter()

  const editRecipe = editId ? recipes.find(r => r.id === editId) || null : null

  const handleDuplicate = async (recipe: Recipe) => {
    setDuplicating(recipe.id)
    setError('')
    setSuccess('')
    try {
      const response = await fetch(`/api/recipes/${recipe.id}/duplicate`, { method: 'POST' })
      const result = await response.json()
      if (!response.ok || !result.recipe) {
        setError(result.error || 'Failed to duplicate recipe')
        return
      }
      setRecipes((current) => [result.recipe, ...current])
      setEditId(result.recipe.id)
      setSuccess(`${recipe.name} recipe duplicated. Items stay with the original recipe.`)
      window.setTimeout(() => setSuccess(''), 4000)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch {
      setError('Connection error')
    } finally {
      setDuplicating(null)
    }
  }

  const handleDelete = async (id: string) => {
    const recipe = recipes.find(r => r.id === id)
    setConfirmAction({
      title: recipe?.products.length ? 'Archive recipe and hide its items from new batches?' : 'Remove recipe?',
      message: recipe?._count.batches
        ? `Remove ${recipe.name} from your recipe list? Existing batch history will be kept.`
        : `Delete ${recipe?.name || 'this recipe'} from your recipe list.`,
      confirmLabel: recipe?.products.length || recipe?._count.batches ? 'Archive recipe' : 'Delete recipe',
      confirmStyle: 'danger',
      onConfirm: () => performDelete(id),
    })
  }

  const performDelete = async (id: string) => {
    setConfirmAction(null)
    setDeleting(id)
    setError('')
    setSuccess('')
    try {
      const res = await fetch(`/api/recipes/${id}`, { method: 'DELETE' })
      if (res.ok) {
        const result = await res.json()
        const recipe = recipes.find(r => r.id === id)
        setRecipes(current => current.filter(r => r.id !== id))
        setSuccess(result.archived
          ? `${recipe?.name || 'Recipe'} removed — batch history preserved.`
          : `${recipe?.name || 'Recipe'} deleted.`)
        window.setTimeout(() => setSuccess(''), 4000)
      } else {
        setError((await res.json()).error || 'Failed to delete')
      }
    } catch { setError('Connection error') }
    finally { setDeleting(null) }
  }

  return (
    <div className="max-w-2xl mx-auto space-y-10">
      {editId ? <>
        <button className="bf-btn bf-btn-secondary mb-3" onClick={() => { setEditId(null); router.replace('/recipes') }}>← Back to recipes</button>
        <RecipeBuilder key={editId} editRecipe={editRecipe} library={recipes}
          availableProducts={availableProducts}
          onDone={() => { setEditId(null); router.replace('/recipes'); router.refresh() }} />
      </> : <div className="flex gap-2">
        <input type="search" aria-label="Search recipes" className="catalog-field" placeholder="Search recipes or items" value={query} onChange={e => setQuery(e.target.value)} />
        <button className="bf-btn bf-btn-primary shrink-0" onClick={() => setEditId('new')}>+ Recipe</button>
      </div>}

      {error && (
        <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3">
          <p className="text-sm font-medium text-red-500 dark:text-red-400">{error}</p>
        </div>
      )}

      {success && (
        <div role="status" className="fixed inset-x-4 bottom-24 z-40 mx-auto max-w-md rounded-xl border border-emerald-500/30 bg-emerald-600 px-4 py-3 shadow-lg">
          <p className="text-sm font-semibold text-white">{success}</p>
        </div>
      )}

      {/* Existing Recipes */}
      {!editId && filtered.length === 0 && <p>No matching recipes.</p>}
      {!editId && filtered.length > 0 && (
        <div>
          <div className="flex items-center gap-3 mb-4">
            <div className="flex-1 h-px bg-border" />
            <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider shrink-0">Your Recipes</h2>
            <div className="flex-1 h-px bg-border" />
          </div>

          <div className="space-y-3">
            {filtered.map((recipe) => {
              const isEditing = editId === recipe.id
              return (
                <div
                  key={recipe.id}
                  className={`rounded-xl border bg-card p-4 transition-all ${
                    isEditing ? 'border-emerald-500 bg-emerald-500/5' : 'border-border'
                  }`}
                >
                  <div className="flex items-start justify-between mb-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-foreground">{recipe.name}</h3>
                        {isEditing && (
                          <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full">
                            Editing ↑
                          </span>
                        )}
                      </div>
                      {recipe.description && <p className="text-xs text-muted-foreground mt-0.5">{recipe.description}</p>}
                      <div className="flex items-center gap-2 mt-1 flex-wrap">
                        <span className="rounded-full bg-blue-500/10 px-2 py-0.5 text-[10px] font-semibold text-blue-600 dark:text-blue-400">{categoryLabel(recipe.category || 'OTHER')}</span>
                        <span className="text-xs text-muted-foreground">Base: {recipe.baseUnit}</span>
                        {recipe.units.map((u, i) => (
                          <span key={i} className="text-xs text-muted-foreground">· {u.name} = {u.ratio} {recipe.baseUnit}</span>
                        ))}
                        <span className="text-xs text-muted-foreground">· {recipe._count.batches} batch{recipe._count.batches !== 1 ? 'es' : ''}</span>
                      </div>
                      {recipe.products.length > 0 && (
                        <p className="mt-1 text-xs text-muted-foreground">Items · {recipe.products.map(product => `${product.brand || 'Unassigned'} · ${product.name}${product.variations?.length ? ` (${product.variations.length} variations)` : ''}`).join(', ')}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0 ml-2">
                      <button
                        onClick={() => handleDuplicate(recipe)}
                        disabled={duplicating === recipe.id}
                        className="bf-icon-btn"
                        aria-label={`Duplicate ${recipe.name}`}
                        title="Duplicate recipe"
                      >
                        {duplicating === recipe.id
                          ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
                          : <DocumentDuplicateIcon className="h-4 w-4" />}
                      </button>
                      <button aria-label={'Edit ' + recipe.name}
                        onClick={() => {
                          setEditId(isEditing ? null : recipe.id)
                          if (!isEditing) window.scrollTo({ top: 0, behavior: 'smooth' })
                        }}
                        className={`bf-icon-btn ${
                          isEditing ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10' : ''
                        }`}
                      >
                        <PencilIcon className="w-4 h-4" />
                      </button>
                      <button aria-label={'Remove ' + recipe.name} onClick={() => handleDelete(recipe.id)} disabled={deleting === recipe.id}
                        className="bf-icon-btn bf-icon-btn-danger">
                        <TrashIcon className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Steps list */}
                  <div className="space-y-0.5">
                    {recipe.steps.map((step, i) => (
                      <div key={i} className="flex items-center gap-2 text-xs">
                        <span className="text-muted-foreground/50 tabular-nums w-4">{i + 1}.</span>
                        <span className="text-foreground/80">{step.name}</span>
                        <span className={`inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full border ${
                          step.type === 'CHECK' ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20' : step.type === 'ENTRY' ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20' : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                        }`}>
                          {step.type === 'CHECK' ? <><CheckCircleIcon className="w-2.5 h-2.5" />Check</> : step.type === 'ENTRY' ? <><PencilSquareIcon className="w-2.5 h-2.5" />Enter {step.entryUnit || 'g'}</> : <><HashtagIcon className="w-2.5 h-2.5" />{step.unit?.name || recipe.baseUnit}</>}
                        </span>
                      </div>
                    ))}
                  </div>
                  {!!recipe.revisions?.length && <details className="mt-3 text-xs">
                    <summary className="cursor-pointer font-medium">Recent changes</summary>
                    {recipe.revisions.map(r => <div key={r.id} className="mt-2 border-t border-border pt-2 break-words">
                      <strong>{r.actor} · {new Date(r.createdAt).toLocaleString()}</strong>
                      {r.changes.map((c, i) => <p key={i}>{c}</p>)}
                    </div>)}
                  </details>}
                </div>
              )
            })}
          </div>
        </div>
      )}

      <ConfirmModal
        open={!!confirmAction}
        title={confirmAction?.title || ''}
        message={confirmAction?.message}
        confirmLabel={confirmAction?.confirmLabel}
        confirmStyle={confirmAction?.confirmStyle}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => confirmAction?.onConfirm()}
      />
    </div>
  )
}
