# Schedules

A script, agent or git job's `schedule:` holds **one shape** plus optional modifiers. Everything is
on the Mac's local clock. Times are `H:MM` or `HH:MM`, 24-hour; dates are `YYYY-MM-DD`. There is no
cron syntax.

## Shapes

| Shape | Example | Notes |
|---|---|---|
| `once` | `once: 2026-11-20 23:00` | a date **and** a time; a bare date is refused |
| `every` | `every: { minutes: 30 }` · `every: { hours: 2, from: 9:00, to: 19:00 }` | `minutes` 1–1440 or `hours` 1–24, not both; `from`/`to` keep it inside a window of one day, `from` before `to` |
| `daily` | `daily: { at: 7:00 }` · `daily: { at: [13:00, 20:00] }` · `daily: { every: 2, at: 7:00 }` | `every: N` — every N days (1–1000) |
| `weekly` | `weekly: { days: [mon, fri], at: 7:00 }` · `weekly: { every: 2, days: [mon], at: 9:00 }` | `every: N` — every N weeks; days as `mon`…`sun` or full names (`Friday`) |
| `monthly` | `monthly: { days: [1, 15, last], at: 9:00 }` · `monthly: { days: [first mon, last fri], months: [jan, jul], at: 9:00 }` | see below |

`at` takes one time or a list, in every shape that has it.

**Monthly days:** a day `1`–`31` (29–31 fall on the last day of a shorter month), `last`, or the
nth weekday: `first`…`fifth` or `1st`…`5th`, or `last`, followed by a weekday — `first mon`,
`2nd wed`, `last fri`. **`months`** limits it to some months: `jan`…`dec` or `1`–`12`.

## Modifiers

| Modifier | With | Value |
|---|---|---|
| `only` | `every` and `daily` only | `weekdays` (Mon–Fri) or `weekends` (Sat–Sun); `weekly` picks its days itself |
| `start` | every shape but `once` | first date it may run; **required** with `daily: { every: N }` or `weekly: { every: N }` for N > 1 — the date the days or weeks count from |
| `end` | every shape but `once` | last date it may run; not before `start` |

```yaml
schedule:
  weekly: { every: 2, days: [mon], at: 9:00 }
  start: 2027-01-04        # every other Monday, counted from this one
  end: 2027-06-30
```

A service has no schedule: it runs all the time its `start` says (`schedule: { always: true }` is
refused). Planner's `after-completion` is refused too.

## Missed runs

A scheduled run the Mac slept through, was off for, or that the user's pause held is **missed**;
the job's `missed` field says what it becomes:

- `run-on-wake` — one catch-up run after wake, however many were missed; it is skipped once
  `worth-until` passes (`next-run`: once the next run is due; or a time, `12:00`).
- `wait-for-me` — the user picks Run now, Run at…, Skip, or Run all (every missed run, one after
  another). From the command line: `pomade-runner missed <job> run-once|run-all|run-at <time>|skip`.
- `skip` — recorded as missed, not run.

A catch-up run's `POMADE_TRIGGER` is `caught-up`. Hook, chain and manual jobs never miss a run, so
`missed` and `worth-until` are refused on them.
