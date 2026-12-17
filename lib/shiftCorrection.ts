// A missing proposed end means "keep the existing end", never "reopen".
export function effectiveCorrectionEnd<T>(requestedEnd: T | null | undefined, existingEnd: T | null): T | null {
  return requestedEnd ?? existingEnd
}

export function validateShiftCorrection(start: Date, requestedEnd: Date | null, existingEnd: Date | null) {
  const end = effectiveCorrectionEnd(requestedEnd, existingEnd)
  if (!Number.isFinite(start.getTime())) return { error: 'Invalid start time' } as const
  if (!end) return { error: 'An end time is required because this shift has no recorded end' } as const
  if (!Number.isFinite(end.getTime())) return { error: 'Invalid end time' } as const
  if (end <= start) return { error: 'End time must be after start time' } as const
  return { end } as const
}
