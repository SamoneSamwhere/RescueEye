/** The reader's own calendar day, as YYYY-MM-DD (the format of a date input). */
export function localDay(date: Date | string): string {
  const d = new Date(date)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The day `count` days before today, as YYYY-MM-DD. */
export function daysAgo(count: number): string {
  const d = new Date()
  d.setDate(d.getDate() - count)
  return localDay(d)
}

const thisYear = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
const otherYear = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })

/** "Today", "Yesterday", "Saturday, December 5", or "December 5, 2025". */
export function dayLabel(iso: string): string {
  const day = localDay(iso)
  if (day === daysAgo(0)) return 'Today'
  if (day === daysAgo(1)) return 'Yesterday'
  const date = new Date(iso)
  return (date.getFullYear() === new Date().getFullYear() ? thisYear : otherYear).format(date)
}

export function formatTime(iso: string): string {
  return time.format(new Date(iso))
}
