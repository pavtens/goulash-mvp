import { reasons, type Item, type Order, type OrderView, type PilotObservation, type Resolution } from './api'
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
  const stateAt = (index: number) => index === activePhotoOrderIndex || index === 0 || index === 1 ? 'review' : index === 12 ? 'photo'
    : index < 18 ? caseStates[index % caseStates.length]
      : index % 17 === 0 ? 'declined' : index % 7 === 0 ? 'delivered' : index % 5 === 0 ? 'refund' : 'approved'
  const manualStates = new Set(['review', 'offers', 'photo', 'declined'])
  const manualIndexes = new Set(Array.from({ length: activePhotoOrderIndex + 1 }, (_, index) => index).filter(index => manualStates.has(stateAt(index))))
  manualIndexes.add(2)
  const targetManual = Math.round((activePhotoOrderIndex + 1) * 0.21)
  for (let index = 18; index < activePhotoOrderIndex && manualIndexes.size < targetManual; index++) {
    if (stateAt(index) === 'approved') manualIndexes.add(index)
  }
  const archive: OrderView[] = Array.from({ length: activePhotoOrderIndex + 1 }, (_, index) => {
    const activePhotoOrder = index === activePhotoOrderIndex
    const groupIndex = Math.floor(Math.max(0, index - 18) / 2)
    const point = demoPoints[(index % 2) * 2 + groupIndex % 2]
    const pilotGroup = initialGroups[point.id] === 'pilot' ? 'pilot' : 'control'
    const state = stateAt(index)
    const evidenceIndex = index >= 20 && index < 36 ? index - 20 : -1
    const photoCase = photoCases[evidenceIndex]
    const candidate = historyReasons[(index + Math.floor(index / 10)) % historyReasons.length].id
    const reason = activePhotoOrder ? 'other' : index === 1 ? 'missing-food'
      : evidenceIndex >= 0 ? (evidenceIndex < 8 ? 'damaged' : 'wrong')
      : index === 2 || state === 'photo' ? 'quality'
      : ['courier', 'en-route', 'delivered'].includes(state) ? 'missing-food' : candidate
    const item: Item = photoCase
      ? { id: 'dish-' + index, name: photoCase.ordered, kind: 'food', quantity: 1, price: photoCase.price }
      : order.items.find(item => reason === 'missing-extra' ? item.kind === 'extra' : item.id ===
        ((index % 2 || index === 12 || reason === 'cold') ? 'wok' : 'roll'))!
    const liveExample = index < 18 || activePhotoOrder
    const complaintDay = 31 + groupIndex % 30
    const acceptedAt = liveExample ? sampleTimersStartedAt - (activePhotoOrder ? 7 : index % 2 ? 8 : index === 0 ? 17 : 13) * 60000 : at(complaintDay)
    const repeatCount = groupIndex % 10 < (pilotGroup === 'pilot' ? 6 : 4) ? 1 + groupIndex % 3 : 0
    const volume = demoGroupVolume[pilotGroup]
    const compensation = reason === 'missing-extra' ? 200 : 75 + groupIndex % 7 * 36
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
        cost: { compensation: state === 'declined' || state === 'delivered' ? 0 : compensation, redelivery,
          staffMinutes: pilotGroup === 'pilot' ? 2 + index % 6 : 8 + index % 8 },
      })
    }
    const points = reason === 'missing-extra' ? 200 : liveExample ? item.price || 200 : compensation
    const photos = activePhotoOrder ? [demoEvidence(19)] : photoCase ? [demoEvidence(evidenceIndex)] : index === 2 ? [demoEvidence(16)] : undefined
    const delivery = state === 'courier' || state === 'en-route' || state === 'delivered'
    const refund = state === 'refund'
    const bonus = state === 'approved' && !manualIndexes.has(index)
    const preferred = index === 1 ? 'callback' : 'offers'
    const outcome: Resolution['reviewOutcome'] = state === 'offers' ? { status: 'offers-ready', message: 'Подготовили варианты компенсации.' }
      : state === 'photo' ? { status: 'photo-requested', message: 'Попросили гостя приложить фото.' }
      : state === 'approved' && !bonus ? { status: 'approved', message: 'Компенсация начислена.' }
      : state === 'declined' ? { status: 'declined', message: 'Проблему не удалось подтвердить.' } : undefined
    const resolution: Resolution = {
      number: String(4100 + index),
      option: { id: refund ? 'refund' : bonus ? 'bonus' : delivery ? 'delivery' : 'review',
        title: refund ? 'Денежный возврат' : bonus ? 'Баллы' : delivery ? 'Довезти блюдо' : preferred === 'callback' ? 'Перезвоните мне' : 'Обращение на проверке',
        detail: '', result: 'Обращение принято' },
      reasons: [reason], lines: reason === 'other' && !activePhotoOrder ? [] : [{ reason, item: activePhotoOrder ? 'Вок с курицей' : item.name, quantity: 1, receivedItem: photoCase?.received }],
      comment: activePhotoOrder ? 'В воке с курицей нашёл волос. Прикладываю фото. Подскажите, что можно сделать.'
        : index === 1 ? 'Баллов за блюдо мне недостаточно. Пожалуйста, перезвоните, чтобы обсудить решение.' :
        reason === 'quality' ? item.id === 'wok' ? 'В воке слишком много соуса, вкус очень солёный.' : 'У роллов подгорел рис с одной стороны, чувствуется горечь.' : undefined,
      wholeOrder: false, acceptedAt: new Date(acceptedAt).toISOString(),
      updatedAt: new Date(acceptedAt + (liveExample ? 1 : 5 + index % 16) * 60000).toISOString(),
      dueAt: new Date(acceptedAt + 10 * 60000).toISOString(),
      pilotGroup, photos, redeliveryMealPoints: refund ? 0 : points,
      policy: { operatorLimit: initialSettings.operatorLimit, replyMinutes: initialSettings.replyMinutes, callbackMinutes: initialSettings.callbackMinutes,
        offersMinutes: initialSettings.offersMinutes, channels: initialSettings.channels },
      networkRisk: demoNetworkScenarios[index === 0 ? 'confirmed' : !liveExample && index % 23 === 0 ? 'frequent' : 'normal'],
      refundAmount: refund || reason === 'quality' ? points : undefined, refundReceived: refund || undefined,
      redeliveryStatus: delivery ? (state === 'courier' ? 'searching' : state === 'en-route' ? 'on-way' : 'delivered') : undefined,
      assignee: index === 1 ? 'Администратор смены' : undefined,
      reviewOutcome: outcome,
      permitted: { bonus: true, refund: reason === 'quality', callback: index === 1 || initialSettings.rules[reason].callback, delivery: ['wrong','missing-food','missing-extra','other'].includes(reason), requestPhoto: !photos && (reason === 'quality' || reason === 'other') },
      reviewPreferences: refund || bonus || delivery ? undefined : { photoAttached: Boolean(photos), points, preferred },
    }
    const basket = photoCase ? [item, ...order.items.filter(entry => entry.kind === 'extra')] : order.items
    const items = [...basket, { id: 'set', name: 'Запечённый сет', quantity: 1, price: demoAverageCheck - basket.reduce((sum, item) => sum + item.price * item.quantity, 0), kind: 'food' as const }]
    return { order: { ...order, items, number: String(5100 + index) }, pointId: point.id, synthetic: true, resolution }
  })
  return { archive, pilot }
}
