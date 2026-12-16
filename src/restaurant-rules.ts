import type { DeliveryTimeline, DeliveryTimingCheck, Item, Order, Reason, Report } from './api'

function compensationAmounts(order: Order, lines: Report['lines'], percentages: Partial<Record<Reason, number>>,
  perPair: number, multiplier = 1) {
  const extras = { sauce: 0, utensils: 0 }
  const amount = lines.reduce((total, line) => {
    const item = order.items.find(entry => entry.id === line.itemId)
    if (!item) return total
    if (line.reason === 'missing-extra' && item.compensationGroup) {
      extras[item.compensationGroup] += line.quantity
      return total
    }
    const percent = percentages[line.reason]
    const rate = percent === undefined ? multiplier : percent / 100
    return total + item.price * line.quantity * rate
  }, 0)
  return amount + (Math.ceil(extras.sauce / 2) + Math.ceil(extras.utensils / 2)) * perPair
}

export function missingItemsPoints(order: Order, lines: Report['lines'], multiplier: number,
  percentages: Partial<Record<Reason, number>>, sauceBonusPerPair: number) {
  return Math.round(compensationAmounts(order, lines, percentages, sauceBonusPerPair, multiplier))
}

export function refundForPositions(order: Order, lines: Report['lines'],
  percentages: Partial<Record<Reason, number>>, sauceRefundPerPair: number) {
  const amount = compensationAmounts(order, lines, percentages, sauceRefundPerPair)
  const paidTotal = order.items.reduce((total, item) => total + item.price * item.quantity, 0)
  return Math.min(paidTotal, Math.round(amount * 100) / 100)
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
