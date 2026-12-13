import type { DeliveryTimeline, DeliveryTimingCheck, Item, Order, Report } from './api'

const pointsPerPair = 200

export function missingItemsPoints(order: Order, lines: Report['lines'], pairPoints = pointsPerPair, multiplier = 1) {
  const quantities: Record<NonNullable<Item['compensationGroup']>, number> = { sauce: 0, utensils: 0 }
  let otherItemsPrice = 0

  for (const line of lines) {
    const item = order.items.find(entry => entry.id === line.itemId)
    if (!item) continue
    if (item.compensationGroup) quantities[item.compensationGroup] += line.quantity
    else otherItemsPrice += item.price * line.quantity
  }

  const pairs = Math.ceil(quantities.sauce / 2) + Math.ceil(quantities.utensils / 2)
  return Math.round(pairs * pairPoints + otherItemsPrice * multiplier)
}

function minutesBetween(start?: string, end?: string, allowNegative = false): number | null {
  if (!start || !end) return null
  const minutes = (Date.parse(end) - Date.parse(start)) / 60_000
  if (!Number.isFinite(minutes) || (!allowNegative && minutes < 0)) return null
  return Math.round(Math.max(0, minutes))
}

export function checkDeliveryTiming(timeline: DeliveryTimeline = {}): DeliveryTimingCheck {
  return {
    waitForCourierMinutes: minutesBetween(timeline.readyAt, timeline.pickedUpAt),
    inTransitMinutes: minutesBetween(timeline.pickedUpAt, timeline.deliveredAt),
    readyToDeliveredMinutes: minutesBetween(timeline.readyAt, timeline.deliveredAt),
    lateByMinutes: minutesBetween(timeline.promisedBy, timeline.deliveredAt, true),
  }
}
