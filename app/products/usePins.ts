import { useEffect, useState } from 'react'

export default function usePins(userKey: string) {
  const key = 'catalog-pins-' + userKey
  const [pins, setPins] = useState<string[]>([])
  useEffect(() => {
    try { setPins(JSON.parse(localStorage.getItem(key) || '[]')) } catch { setPins([]) }
  }, [key])
  function toggle(id: string) {
    const next = pins.includes(id) ? pins.filter(p => p !== id) : [...pins, id]
    setPins(next)
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* Keep pins for this visit. */ }
  }
  return { pins, toggle }
}
