import { haptic } from './haptic'

export async function signOut(onError: (message: string) => void) {
  haptic('light')
  try {
    const response = await fetch('/api/auth/logout', { method: 'POST', cache: 'no-store' })
    if (!response.ok) throw new Error()
    window.location.replace('/')
  } catch {
    onError('Sign-out failed. Check your connection and try again before leaving this device.')
  }
}
