import { reasons, type Item, type Order, type OrderView, type PilotObservation, type Report, type Resolution } from './api'
import { missingItemsPoints, refundForPositions } from './restaurant-rules'
import { demoNetworkScenarios, demoPoints, initialGroups, initialSettings } from './restaurant-settings'

export const demoGroupVolume = { pilot: 8099, control: 8101 }
export const demoAverageCheck = 1954
const casesPerGroup = 243

export function reportDate(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Novosibirsk' }).format(date)
}

export function demoEvidence(photoIndex: number) {
  return { name: 'Фото из обращения', data: import.meta.env.BASE_URL + 'demo-photos/order-' + photoIndex + '.jpg' }
}

const photoCases: { ordered: string; received?: string; price: number }[] = [
  { ordered: 'Вок с курицей', price: 520 },
  { ordered: 'Ролл «Филадельфия»', price: 650 },
  { ordered: 'Маки с острым тунцом', price: 490 },
  { ordered: 'Темпура-ролл с креветкой', price: 570 },
  { ordered: 'Вок удон с говядиной и брокколи', price: 620 },
  { ordered: 'Том-ям с креветками', price: 690 },
  { ordered: 'Вок соба с овощами и эдамаме', price: 490 },
  { ordered: 'Запечённый ролл с лососем', price: 620 },
  { ordered: 'Маки с авокадо', received: 'Маки с огурцом', price: 290 },
  { ordered: 'Вок удон с курицей', received: 'Вок удон с говядиной и брокколи', price: 550 },
  { ordered: 'Маки с тунцом', received: 'Маки с лососем и авокадо', price: 430 },
  { ordered: 'Ролл «Филадельфия»', received: 'Ролл «Калифорния» с кунжутом', price: 650 },
  { ordered: 'Рамен с курицей', received: 'Сёю-рамен со свининой и яйцом', price: 490 },
  { ordered: 'Вок соба с овощами', received: 'Жареный рис с овощами', price: 460 },
  { ordered: 'Вок удон с курицей', received: 'Вок якисоба с курицей', price: 520 },
  { ordered: 'Вок с говядиной', received: 'Пад-тай с креветками', price: 580 },
  { ordered: 'Вок с курицей терияки и брокколи', price: 590 },
]

const caseStates = ['approved', 'approved', 'approved', 'offers', 'courier', 'en-route', 'delivered', 'approved', 'refund', 'declined'] as const
const historyReasons = reasons.filter(reason => reason.id !== 'wrong' && reason.id !== 'damaged' && reason.id !== 'late')
const demoStartedAt = Date.now()

export function createDemoStatistics(order: Order, now = demoStartedAt, sampleTimersStartedAt = now) {
  const firstDay = new Date(reportDate(new Date(now)) + 'T09:00:00+07:00').getTime()
  const at = (daysAgo: number) => firstDay - daysAgo * 86400000
  const pilot: PilotObservation[] = []
  const activePhotoOrderIndex = casesPerGroup * 2 + 18
  const presetAt = (index: number) => index === activePhotoOrderIndex || index === 0 || index === 1 ? 'review' : index === 12 ? 'photo'
    : index < 18 ? caseStates[index % caseStates.length]
      : index % 17 === 0 ? 'declined' : index % 7 === 0 ? 'delivered' : index % 5 === 0 ? 'refund' : 'approved'
  const isDelivery = (state: string) => ['courier', 'en-route', 'delivered'].includes(state)
  const manualStates = new Set(['review', 'offers', 'photo', 'declined'])
  const examples = Array.from({ length: activePhotoOrderIndex + 1 }, (_, index) => {
    const activePhotoOrder = index === activePhotoOrderIndex
    const liveExample = index < 18 || activePhotoOrder
    const evidenceIndex = index >= 20 && index < 36 ? index - 20 : -1
    const photoCase = evidenceIndex >= 0 ? photoCases[evidenceIndex] : undefined
    const networkRisk = demoNetworkScenarios[index === 0 ? 'confirmed' : !liveExample && index % 23 === 0 ? 'frequent' : 'normal']
    const preset = presetAt(index)
    return { index, activePhotoOrder, liveExample, evidenceIndex, photoCase, networkRisk, preset }
  })
  const manualIndexes = new Set(examples.filter(({ index, preset, networkRisk }) =>
    manualStates.has(preset) || index === 2 || networkRisk === demoNetworkScenarios.frequent).map(({ index }) => index))
  const targetManual = Math.round(examples.length * 0.21)
  for (const { index, preset } of examples) {
    if (manualIndexes.size >= targetManual) break
    if (index >= 18 && preset === 'approved') manualIndexes.add(index)
  }
  const eligibleReasons = (predicate: (rule: typeof initialSettings.rules['cold']) => boolean) =>
    historyReasons.filter(({ id }) => initialSettings.rules[id].enabled && predicate(initialSettings.rules[id]))
  const automaticReasons = eligibleReasons(rule => rule.handling === 'automatic' && rule.bonus)
  const reviewReasons = eligibleReasons(rule => rule.handling === 'review')
  const refundReasons = eligibleReasons(rule => rule.refund)
  const chooseReason = (pool: typeof historyReasons, index: number) => pool[(index + Math.floor(index / 10)) % pool.length].id
  const archive: OrderView[] = examples.map(({ index, activePhotoOrder, liveExample, evidenceIndex, photoCase, networkRisk, preset }) => {
    const groupIndex = Math.floor(Math.max(0, index - 18) / 2)
    const point = demoPoints[(index % 2) * 2 + groupIndex % 2]
    const pilotGroup = initialGroups[point.id] === 'pilot' ? 'pilot' : 'control'
    const manual = manualIndexes.has(index)
    const reason = activePhotoOrder ? 'other' : index === 1 ? 'quality'
      : photoCase ? (evidenceIndex < 8 ? 'damaged' : 'wrong')
      : index === 2 || preset === 'photo' ? 'quality'
      : preset === 'refund' ? chooseReason(refundReasons, index)
      : isDelivery(preset) ? 'missing-food'
      : manual && index !== 0 ? chooseReason(reviewReasons, index) : chooseReason(automaticReasons, index)
    const rule = initialSettings.rules[reason]
    const state = (preset === 'refund' && !rule.refund) || (isDelivery(preset) && !rule.delivery) ? 'approved' : preset
    const item: Item = photoCase
      ? { id: 'dish-' + index, name: photoCase.ordered, kind: 'food', quantity: 1, price: photoCase.price }
      : order.items.find(item => reason === 'missing-extra' ? item.kind === 'extra' : item.id ===
        ((index % 2 || index === 12 || reason === 'cold' || activePhotoOrder) ? 'wok' : 'roll'))!
    const complaintDay = 31 + groupIndex % 30
    const acceptedAt = liveExample ? sampleTimersStartedAt - (activePhotoOrder ? 7 : index % 2 ? 8 : index === 0 ? 17 : 13) * 60000 : at(complaintDay)
    const repeatCount = groupIndex % 10 < (pilotGroup === 'pilot' ? 6 : 4) ? 1 + groupIndex % 3 : 0
    const volume = demoGroupVolume[pilotGroup]
    const basket = photoCase ? [item, ...order.items.filter(entry => entry.kind === 'extra')] : order.items
    const items = [...basket, { id: 'set', name: 'Запечённый сет', quantity: 1, price: demoAverageCheck - basket.reduce((sum, item) => sum + item.price * item.quantity, 0), kind: 'food' as const }]
    const pricedOrder = { ...order, items }
    const affected: Report['lines'] = reason === 'other' && !activePhotoOrder ? [] : [{ reason, itemId: item.id, quantity: 1 }]
    const points = affected.length ? missingItemsPoints(pricedOrder, affected, initialSettings.bonusMultiplier, initialSettings.bonusPercent, initialSettings.sauceBonusPerPair)
      : initialSettings.reviewPoints
    const refundAmount = rule.refund ? refundForPositions(pricedOrder, affected, initialSettings.refundPercent, initialSettings.sauceRefundPerPair) : undefined
    const compensation = state === 'refund' ? refundAmount ?? 0 : state === 'approved' ? points : 0
    const redelivery = state === 'delivered' ? 220 : 0
    if (!liveExample) {
      pilot.push({ pointId: point.id, pilotGroup, date: reportDate(new Date(at(complaintDay))), delivered: Math.floor((groupIndex + 1) * volume / casesPerGroup) - Math.floor(groupIndex * volume / casesPerGroup),
        guestId: 'pilot-guest-' + index,
        repeatOrders: Array.from({ length: repeatCount }, (_, count) => ({
          id: 'repeat-' + index + '-' + count,
          date: reportDate(new Date(at(complaintDay - 3 - count * 8 - index % 5))),
          pointId: demoPoints[(index + count + index % 3) % demoPoints.length].id,
          revenue: demoAverageCheck,
          variableCost: 1235 + (index * 19 + count * 31) % 230,
        })),
        cost: { compensation, redelivery,
          staffMinutes: pilotGroup === 'pilot' ? 2 + index % 6 : 8 + index % 8 },
      })
    }
    const photos = activePhotoOrder ? [demoEvidence(19)] : photoCase ? [demoEvidence(evidenceIndex)] : index === 2 ? [demoEvidence(16)] : undefined
    const delivery = state === 'courier' || state === 'en-route' || state === 'delivered'
    const refund = state === 'refund'
    const bonus = state === 'approved' && !manual
    const preferred = index === 1 && rule.callback ? 'callback' : 'offers'
    const outcome: Resolution['reviewOutcome'] = state === 'offers' ? { status: 'offers-ready', message: 'Подготовили варианты компенсации.' }
      : state === 'photo' ? { status: 'photo-requested', message: 'Попросили гостя приложить фото.' }
      : state === 'approved' && !bonus ? { status: 'approved', message: 'Компенсация начислена.' }
      : state === 'declined' ? { status: 'declined', message: 'Проблему не удалось подтвердить.' } : undefined
    const permitted = {
      bonus: rule.bonus, refund: rule.refund, delivery: rule.delivery, callback: rule.callback,
      requestPhoto: !photos && rule.photo === 'optional',
    }
    const offeredCompensations = state === 'offers' ? [
      ...(permitted.bonus ? ['bonus' as const] : []),
      ...(permitted.refund && refundAmount ? ['refund' as const] : []),
      ...(permitted.delivery && affected.length ? ['delivery' as const] : []),
    ] : undefined
    const resolution: Resolution = {
      number: String(4100 + index),
      option: { id: refund ? 'refund' : bonus ? 'bonus' : delivery ? 'delivery' : 'review',
        title: refund ? 'Денежный возврат' : bonus ? 'Баллы' : delivery ? 'Довезти блюдо' : preferred === 'callback' ? 'Перезвоните мне' : 'Обращение на проверке',
        detail: '', result: 'Обращение принято' },
      reasons: [reason], lines: reason === 'other' && !activePhotoOrder ? [] : [{ reason, item: activePhotoOrder ? 'Вок с курицей' : item.name, quantity: 1, receivedItem: photoCase?.received }],
      comment: activePhotoOrder ? 'В воке с курицей нашёл волос. Прикладываю фото. Подскажите, что можно сделать.'
        : index === 1 ? 'Вок пересолен. Баллов за блюдо мне недостаточно. Пожалуйста, перезвоните, чтобы обсудить решение.'
        : reason === 'other' ? 'В пакете не было чека. Подскажите, как получить его копию.'
        : reason === 'quality' ? item.id === 'wok' ? 'В воке слишком много соуса, вкус очень солёный.' : 'У роллов подгорел рис с одной стороны, чувствуется горечь.' : undefined,
      wholeOrder: false, acceptedAt: new Date(acceptedAt).toISOString(),
      updatedAt: new Date(acceptedAt + (liveExample ? 1 : 5 + index % 16) * 60000).toISOString(),
      dueAt: new Date(acceptedAt + 10 * 60000).toISOString(),
      pilotGroup, photos, redeliveryMealPoints: refund ? 0 : points,
      policy: { operatorLimit: initialSettings.operatorLimit, replyMinutes: initialSettings.replyMinutes, callbackMinutes: initialSettings.callbackMinutes,
        offersMinutes: initialSettings.offersMinutes, channels: initialSettings.channels },
      networkRisk, refundAmount, refundReceived: refund || undefined,
      redeliveryStatus: delivery ? (state === 'courier' ? 'searching' : state === 'en-route' ? 'on-way' : 'delivered') : undefined,
      assignee: index === 1 ? 'Администратор смены' : undefined,
      reviewOutcome: outcome,
      permitted, offeredCompensations,
      reviewPreferences: manual ? { photoAttached: Boolean(photos), points, preferred } : undefined,
    }
    return { order: { ...pricedOrder, number: String(5100 + index) }, pointId: point.id, synthetic: true, resolution }
  })
  return { archive, pilot }
}
