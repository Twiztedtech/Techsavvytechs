/**
 * Hour / minute / AM-PM dropdowns that read and write "HH:MM" (24-hour), like <input type="time">.
 * Android's clock-face picker can lose its Set button (e.g. with large or custom system fonts),
 * leaving no way to confirm a time; a dropdown applies the choice as soon as it is tapped.
 */
const HOURS = Array.from({length: 12}, (_, i) => i + 1)
const MINUTES = Array.from({length: 12}, (_, i) => i * 5)
const pad = (n: number) => String(n).padStart(2, '0')

function parse(value: string) {
  const match = /^(\d{1,2}):(\d{2})/.exec(value || '')
  if (!match) return null
  const h24 = Number(match[1])
  return {hour: h24 % 12 || 12, minute: Number(match[2]), pm: h24 >= 12}
}

// With no time yet, guess the half of the day a work shift usually falls in.
const guessPm = (hour: number) => hour === 12 || hour <= 5

export function TimeSelect({value, onChange, disabled, className = '', label}: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  className?: string
  label: string
}) {
  const current = parse(value)
  const emit = (hour: number, minute: number, pm: boolean) => onChange(`${pad((hour % 12) + (pm ? 12 : 0))}:${pad(minute)}`)
  const minutes = current && !MINUTES.includes(current.minute) ? [...MINUTES, current.minute].sort((a, b) => a - b) : MINUTES

  return (
    <div role="group" aria-label={label} className="grid grid-cols-[1fr_1fr_auto] gap-1">
      <select
        aria-label={`${label} hour`}
        disabled={disabled}
        value={current ? current.hour : ''}
        onChange={(event) => {
          if (!event.target.value) { onChange(''); return }
          const hour = Number(event.target.value)
          emit(hour, current?.minute ?? 0, current ? current.pm : guessPm(hour))
        }}
        className={className}
      >
        <option value="">--</option>
        {HOURS.map((hour) => <option key={hour} value={hour}>{hour}</option>)}
      </select>
      <select
        aria-label={`${label} minute`}
        disabled={disabled || !current}
        value={current ? current.minute : ''}
        onChange={(event) => current && emit(current.hour, Number(event.target.value), current.pm)}
        className={className}
      >
        {!current && <option value="">--</option>}
        {minutes.map((minute) => <option key={minute} value={minute}>{pad(minute)}</option>)}
      </select>
      <select
        aria-label={`${label} AM or PM`}
        disabled={disabled || !current}
        value={current ? (current.pm ? 'PM' : 'AM') : ''}
        onChange={(event) => current && emit(current.hour, current.minute, event.target.value === 'PM')}
        className={className}
      >
        {!current && <option value="">--</option>}
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </div>
  )
}
