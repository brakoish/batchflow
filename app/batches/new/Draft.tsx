import { useEffect, useState } from 'react'

export function clearDraft(storageKey: string) {
  try { localStorage.removeItem(storageKey) } catch { /* Storage may be unavailable. */ }
}

export default function Draft<T>({ storageKey, value, resume, onSave }: { onSave?: () => void; storageKey: string; value?: T; resume: (data: T) => void }) {
  const [saved, setSaved] = useState('')
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    try { setSaved(localStorage.getItem(storageKey) || '') } catch { setFeedback('Draft storage unavailable.') }
  }, [storageKey])
  if (!saved && !value) return null
  return <div className="flex flex-wrap items-center gap-2 text-xs">
    {value && <button type="button" className="bf-btn bf-btn-secondary bf-btn-sm" onClick={() => {
      if (saved && !confirm('Replace the previous draft on this device?')) return
      try {
        const data = JSON.stringify(value)
        localStorage.setItem(storageKey, data)
        setSaved(data)
        onSave?.()
        setFeedback('Draft saved on this device.')
      } catch { setFeedback('Unable to save draft on this device.') }
    }}>Save draft</button>}
    {saved && <>
      <button className="bf-btn bf-btn-secondary bf-btn-sm" type="button" onClick={() => {
        if (value && !confirm('Replace these fields with the saved draft?')) return
        try { resume(JSON.parse(saved)); setFeedback('Draft loaded.') } catch { setFeedback('Cannot read this draft.') }
      }}>Resume draft</button>
      <button type="button" className="bf-btn bf-btn-ghost bf-btn-sm" onClick={() => {
        if (confirm('Discard the saved draft?')) { clearDraft(storageKey); setSaved(''); setFeedback('') }
      }}>Discard</button>
    </>}
    <span role="status">{feedback}</span>
  </div>
}
