const PHILIPPINE_TIME_ZONE = 'Asia/Manila'
const dayPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: PHILIPPINE_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function partsInPhilippineTime(date: Date | string) {
  const values: Record<string, string> = {}
  for (const part of dayPartsFormatter.formatToParts(new Date(date))) {
    if (part.type !== 'literal') values[part.type] = part.value
  }
  return values
}

/** The Philippine calendar day, as YYYY-MM-DD (the format of a date input). */
export function localDay(date: Date | string): string {
  const parts = partsInPhilippineTime(date)
  return `${parts.year}-${parts.month}-${parts.day}`
}

/** The day `count` days before today, as YYYY-MM-DD. */
export function daysAgo(count: number): string {
  const d = new Date()
  d.setDate(d.getDate() - count)
  return localDay(d)
}

const thisYear = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  timeZone: PHILIPPINE_TIME_ZONE,
})
const otherYear = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: PHILIPPINE_TIME_ZONE,
})
const time = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: PHILIPPINE_TIME_ZONE,
})

/** "Today", "Yesterday", "Saturday, December 5", or "December 5, 2025". */
export function dayLabel(iso: string): string {
  const day = localDay(iso)
  if (day === daysAgo(0)) return 'Today'
  if (day === daysAgo(1)) return 'Yesterday'
  const date = new Date(iso)
  const isoYear = partsInPhilippineTime(date).year
  const currentYear = partsInPhilippineTime(new Date()).year
  return (isoYear === currentYear ? thisYear : otherYear).format(date)
}

export function formatTime(iso: string): string {
  return time.format(new Date(iso))
}
