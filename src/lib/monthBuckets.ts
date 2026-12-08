export interface MonthBucket {
  /** `YYYY-MM`, comparable against the first 7 characters of an ISO timestamp. */
  key: string
  /** Short month name; January also carries the year so the axis reads across a year change. */
  label: string
}

/** The last `count` Philippine calendar months, oldest first, ending with the current month. */
export function lastMonths(count: number, now: Date = new Date()): MonthBucket[] {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now)
  const values: Record<string, string> = {}
  for (const part of parts) {
    if (part.type !== 'literal') values[part.type] = part.value
  }
  const year = Number(values.year)
  const month = Number(values.month) - 1

  return Array.from({ length: count }, (_, i) => {
    const date = new Date(Date.UTC(year, month - (count - 1 - i), 1, 12))
    const monthName = date.toLocaleString('en', { month: 'short', timeZone: 'Asia/Manila' })
    const resultYear = date.getUTCFullYear()
    return {
      key: `${resultYear}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`,
      label: date.getUTCMonth() === 0 ? `${monthName} '${String(resultYear).slice(2)}` : monthName,
    }
  })
}
