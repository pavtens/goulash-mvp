import { orderCompensationRoom, positionNames, reasonLabel, reviewLines, reviewReasons, type Order, type PositionDecision, type Reason, type Resolution } from './api'
import { missingItemsPoints, refundForPositions } from './restaurant-rules'
import type { RestaurantSettings } from './restaurant-settings'

export function reviewPositions(resolution: Resolution, order: Order, settings: RestaurantSettings) {
  const lines = reviewLines(resolution)
  const reasons = reviewReasons(resolution) ?? []
  const byItem = new Map<string, Resolution['lines']>()
  for (const line of lines) {
    const key = resolution.wholeOrder ? 'Весь заказ' : line.item
    byItem.set(key, [...(byItem.get(key) ?? []), line])
  }
  const withoutPosition = reasons.filter(reason => !lines.some(line => line.reason === reason))
  const groups = [...byItem].map(([title, lines]) => ({ title, lines, reasons: [...new Set(lines.map(line => line.reason))] }))
  if (resolution.wholeOrder) groups.splice(0, groups.length, { title: 'Весь заказ', lines, reasons })
  else if (withoutPosition.length || !groups.length) groups.push({
    title: resolution.wholeOrder ? 'Весь заказ' : withoutPosition.map(reasonLabel).join(', ') || 'Обращение',
    lines: [], reasons: withoutPosition,
  })

  const rules = resolution.positionRules ?? resolution.combined?.reviewGroups ?? []
  return groups.map(group => {
    const scoped = rules.filter(rule => rule.reasons.some(reason => group.reasons.includes(reason)) &&
      (!rule.lines.length || group.lines.some(line => rule.lines.some(entry => line.item === entry.item && line.reason === entry.reason))))
    const permissions = scoped.length ? scoped.map(rule => rule.permitted) : resolution.permitted ? [resolution.permitted] : []
    const item = order.items.find(item => item.name === group.title)
    const amountLines = item ? [{
      itemId: item.id, reason: group.reasons[0], quantity: Math.max(...group.lines.map(line => line.quantity)),
    }] : []
    const refund = scoped.length === 1 ? scoped[0].refundAmount : undefined
    const points = scoped.length === 1 ? scoped[0].points : undefined
    return {
      ...group,
      id: JSON.stringify([group.title, ...group.reasons]),
      positions: positionNames(group.lines, resolution.wholeOrder) || group.title,
      unitPrice: item?.kind === 'food' ? item.price : undefined,
      canDeliver: Boolean(group.lines.length || resolution.wholeOrder) && permissions.length > 0 && permissions.every(permission => permission.delivery),
      canAwardPoints: permissions.every(permission => permission.bonus),
      canRefund: permissions.length > 0 && permissions.every(permission => permission.refund),
      points: points ?? (amountLines.length ? missingItemsPoints(order, amountLines, settings.bonusMultiplier, settings.bonusPercent, settings.sauceBonusPerPair)
        : resolution.reviewPreferences?.points ?? settings.reviewPoints),
      refund: refund ?? (amountLines.length ? refundForPositions(order, amountLines, settings.refundPercent, settings.sauceRefundPerPair)
        : resolution.wholeOrder ? resolution.refundAmount ?? 0 : 0),
    }
  })
}

export function validatePositionDecisions(decisions: PositionDecision[], positions: ReturnType<typeof reviewPositions>,
  room: ReturnType<typeof orderCompensationRoom>) {
  if (decisions.length !== positions.length || new Set(decisions.map(decision => decision.id)).size !== decisions.length) {
    return 'Выберите решение для каждой позиции.'
  }
  let bonus = 0
  let refund = 0
  for (const decision of decisions) {
    const position = positions.find(position => position.id === decision.id)
    if (!position || (decision.choice === 'delivery' && !position.canDeliver) ||
      (decision.choice === 'bonus' && !position.canAwardPoints) || (decision.choice === 'refund' && !position.canRefund) ||
      !['bonus', 'refund', 'delivery', 'decline'].includes(decision.choice)) return 'Выберите доступное решение для каждой позиции.'
    if (decision.note !== undefined && (typeof decision.note !== 'string' || decision.note.length > 500)) return 'Сократите комментарий до 500 символов.'
    if (decision.choice === 'bonus') {
      if (!decision.amount || !Number.isInteger(decision.amount) || decision.amount < 1) return 'Укажите целое количество баллов.'
      bonus += decision.amount
    }
    if (decision.choice === 'refund') {
      if (!decision.amount || !Number.isFinite(decision.amount) || decision.amount < 0.01 ||
        Math.abs(decision.amount * 100 - Math.round(decision.amount * 100)) > 0.000001) return 'Укажите сумму возврата в рублях.'
      refund += Math.round(decision.amount * 100)
    }
  }
  if (bonus > room.bonus) return 'Лимит на заказ позволяет начислить ещё до ' + room.bonus + ' баллов.'
  if (refund > Math.round(room.refund * 100)) return 'Лимит на заказ позволяет вернуть ещё до ' + room.refund + ' ₽.'
}
