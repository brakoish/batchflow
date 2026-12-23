import Link from 'next/link'

export default function CatalogTabs({ active }: { active: 'Items' | 'Brands' | 'Recipes' }) {
  return <header className="mb-5">
    <div className="flex items-center justify-between gap-2">
      <h1 className="text-2xl font-semibold tracking-tight">Catalog</h1>
      {active === 'Items' && <Link className="bf-btn bf-btn-primary" href="/batches/new?new=1">+ New item</Link>}
      {active === 'Recipes' && <Link className="bf-btn bf-btn-secondary" href="/recipes/archived">Archived recipes</Link>}
    </div>
    <nav aria-label="Catalog" className="mt-4 flex border-b border-border">
      {Object.entries({ Items: '/products', Brands: '/products?tab=brands', Recipes: '/recipes' }).map(([title, href]) =>
        <Link key={title} href={href} aria-current={active === title ? 'page' : undefined}
          className={'flex-1 border-b-2 py-3 text-center text-sm font-semibold ' + (active === title ? 'border-emerald-500 text-emerald-700 dark:text-emerald-400' : 'border-transparent text-muted-foreground')}>{title}</Link>)}
    </nav>
  </header>
}
