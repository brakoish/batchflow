'use client'

import MoreMenu from './MoreMenu'
import { translateUi } from '@/lib/uiLocale'
import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  ArrowRightOnRectangleIcon,
  StopIcon,
  PlayIcon,
} from '@heroicons/react/24/outline'
import ThemeToggle from './ThemeToggle'
import { signOut } from '@/lib/logout'
import type { Session } from '@/lib/session'

type HeaderProps = {
  session: Session
  organizationName?: string
}

export default function Header({ session, organizationName }: HeaderProps) {
  const [onShift, setOnShift] = useState(false)
  const [checking, setChecking] = useState(true)
  const [clockBusy, setClockBusy] = useState(false)
  const [clockError, setClockError] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const pathname = usePathname()
  const router = useRouter()
  const isOwner = session.role === 'OWNER'
  const isSupervisor = session.role === 'SUPERVISOR'

  useEffect(() => {
    const recheck = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload() }
    window.addEventListener('pageshow', recheck)
    return () => window.removeEventListener('pageshow', recheck)
  }, [])

  useEffect(() => {
    if (isOwner) return
    const checkShift = () => {
      setChecking(true)
      setClockError('')
      fetch('/api/shifts', { cache: 'no-store' })
        .then(r => {
          if (!r.ok) throw new Error()
          return r.json()
        })
        .then(data => {
          setOnShift(!!data.activeShift)
          setChecking(false)
        })
        .catch(() => setClockError('Unable to check shift. Reload to retry.'))
    }
    checkShift()
    // Listen for clock-in/out events from other components
    window.addEventListener('shift-changed', checkShift)
    return () => window.removeEventListener('shift-changed', checkShift)
  }, [isOwner, pathname])

  const clock = async (method: 'POST' | 'PATCH') => {
    if (clockBusy) return
    if (method === 'PATCH' && !confirm(translateUi('End your shift?', session.preferredLanguage))) return
    setClockBusy(true)
    setClockError('')
    try {
      const res = await fetch('/api/shifts', { method })
      if (!res.ok) throw new Error((await res.json()).error || 'Shift change failed')
      setOnShift(method === 'POST')
      window.dispatchEvent(new Event('shift-changed'))
    } catch (e) { setClockError(e instanceof Error ? e.message : 'Connection error. Try again.') }
    finally { setClockBusy(false) }
  }
  const handleClockOut = () => clock('PATCH')
  const handleClockIn = () => clock('POST')

  const ownerNavItems = [
    { href: '/batches', label: 'Work' },
    { href: '/products', label: 'Catalog' },
    { href: '/analytics', label: 'Reports' },
    { href: '/org', label: 'Manage' },
  ]

  const supervisorNavItems = [
    { href: '/batches', label: 'Batches' },
    { href: '/stock', label: 'Stock' },
    { href: '/products', label: 'Catalog' },
    { href: '/tools', label: 'Tools' },
  ]

  const workerNavItems = [
    { href: '/batches', label: 'Batches' },
    { href: '/stock', label: 'Stock' },
    { href: '/tools', label: 'Tools' },
  ]

  const desktopLinks = isOwner
    ? [{ href: '/dashboard', label: 'Overview' }, { href: '/stock', label: 'Stock' }, { href: '/history', label: 'History' }]
    : [{ href: '/shift', label: 'Shift' }, { href: '/workers/me', label: 'My Day' }]

  const navItems = isOwner ? ownerNavItems : isSupervisor ? supervisorNavItems : workerNavItems

  const ownerRouteGroups: Record<string, string[]> = {
    '/batches': ['/batches', '/stock', '/history'],
    '/products': ['/recipes', '/products'],
    '/analytics': ['/analytics'],
    '/org': ['/org', '/workers', '/teams', '/timesheet', '/reminders', '/announcements', '/tools'],
  }
  const isActive = (href: string) => {
    const routes = isOwner ? ownerRouteGroups[href] || [href] : [href]
    return routes.some((route) => pathname === route || pathname.startsWith(route + '/'))
  }

  return (
    <header className="bg-background border-b border-border">
      {clockError && <p role="alert" className="text-destructive text-center">{clockError}</p>}
      <div className="max-w-5xl lg:max-w-[1440px] mx-auto px-4 lg:px-8 h-14 flex items-center justify-between">
        {/* Logo */}
        <Link href="/batches" className="flex items-center gap-2">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" className="w-7 h-7 text-foreground" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="12" y="12" width="32" height="32" rx="6" fill="currentColor" stroke="none"/>
            <rect x="56" y="12" width="32" height="32" rx="6"/>
            <rect x="12" y="56" width="32" height="32" rx="6"/>
            <path d="M64 56h16a6 6 0 0 1 6 6v16a6 6 0 0 1-6 6H64a6 6 0 0 1-6-6V62a6 6 0 0 1 6-6z"/>
          </svg>
          <div className="flex flex-col">
            <span className="text-base font-semibold text-foreground leading-none">BatchFlow</span>
            {organizationName && (
              <span className="text-[10px] text-muted-foreground leading-none mt-0.5">{organizationName}</span>
            )}
          </div>
        </Link>

        {/* Desktop Nav */}
        <nav aria-label="Primary navigation" className="hidden sm:flex items-center gap-1">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive(item.href) ? 'page' : undefined}
              className={`px-3 py-1.5 text-sm font-medium rounded-md transition-all duration-150 ${
                isActive(item.href)
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted'
              }`}
            >
              {translateUi(item.label, session.preferredLanguage)}
            </Link>
          ))}
        </nav>

        <button type="button" aria-haspopup="dialog" aria-expanded={moreOpen} className="hidden sm:block bf-btn bf-btn-ghost" onClick={() => setMoreOpen(true)}>{translateUi('More', session.preferredLanguage)}</button>
        <MoreMenu session={session} open={moreOpen} onClose={() => setMoreOpen(false)} />
        {/* Right side */}
        <div className="flex items-center gap-2">
          <ThemeToggle />

          {!isOwner && (
            onShift ? (
              <button
                disabled={clockBusy || checking} onClick={handleClockOut}
                className="hidden sm:inline-flex min-h-[40px] items-center justify-center gap-2 rounded-[10px] border border-destructive/25 bg-destructive-subtle px-3 text-sm font-semibold text-destructive transition-all hover:bg-destructive hover:text-destructive-foreground active:scale-[0.975]"
              >
                <StopIcon className="w-4 h-4" /> {translateUi('Clock Out', session.preferredLanguage)}
              </button>
            ) : (
              <button
                disabled={clockBusy || checking} onClick={handleClockIn}
                className="hidden sm:inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 active:bg-emerald-800"
              >
                <PlayIcon className="w-4 h-4" /> {translateUi('Clock In', session.preferredLanguage)}
              </button>
            )
          )}

          <span className="hidden sm:block text-sm text-muted-foreground">{session.name}</span>
          
          <button
            aria-label={translateUi('Sign Out', session.preferredLanguage)} onClick={() => signOut(setClockError)}
            className="hidden sm:inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-[10px] text-muted-foreground transition-all hover:bg-muted hover:text-foreground active:scale-[0.96]"
          >
            <ArrowRightOnRectangleIcon className="w-5 h-5" />
          </button>

          {/* Mobile: no hamburger here — the BottomNav "More" button owns secondary actions. */}
        </div>
      </div>
      <nav aria-label="Desktop workspace" className="hidden lg:flex max-w-[1440px] mx-auto items-center gap-2 px-8 pb-2">
        {desktopLinks.map(item => (
          <Link key={item.href} href={item.href} aria-current={pathname === item.href ? 'page' : undefined}
            className={`inline-flex min-h-[44px] items-center rounded-lg px-4 text-sm font-medium ${pathname === item.href ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>
            {translateUi(item.label, session.preferredLanguage)}
          </Link>
        ))}
      </nav>
    </header>
  )
}
