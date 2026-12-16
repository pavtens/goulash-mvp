import { reasons, type NetworkRisk, type OrderView, type Reason, type Resolution } from './api'

export type Channel = 'sms' | 'push' | 'tracking'
export type ComplaintRule = {
  enabled: boolean
  handling: 'automatic' | 'review'
  bonus: boolean
  refund: boolean
  delivery: boolean
  callback: boolean
  photo: 'none' | 'optional' | 'required'
}
export const percentageReasons = ['damaged', 'cold', 'quality'] as const
export type PercentageReason = typeof percentageReasons[number]
const percentageDefaults = { cold: 100, quality: 100, damaged: 100 }

export type RestaurantSettings = {
  brand: string
  accent: string
  orderQuestion: string
  deliveryQuestion: string
  orderRating: boolean
  deliveryRating: boolean
  itemRating: boolean
  ratingThreshold: number
  channels: Channel[]
  delayMinutes: number
  replyMinutes: number
  callbackMinutes: number
  offersMinutes: number
  sauceBonusPerPair: number
  sauceRefundPerPair: number
  latenessPoints: number
  redeliveryDelayPoints: number
  reviewPoints: number
  bonusMultiplier: number
  orderLimit: number
  guestLimit: number
  refundOrderLimit: number
  refundGuestLimit: number
  refundPercent: Record<PercentageReason, number>
  bonusPercent: Record<PercentageReason, number>
  windowMinutes: number
  minColdDelayMinutes: number
  operator: string
  shiftStart: string
  shiftEnd: string
  operatorLimit: number
  rules: Record<Reason, ComplaintRule>
}

export const initialSettings: RestaurantSettings = {
  brand: 'Ролл и Вок',
  accent: '#a53125',
  orderQuestion: 'Заказ',
  deliveryQuestion: 'Доставка',
  orderRating: true,
  deliveryRating: true,
  itemRating: true,
  ratingThreshold: 3,
  channels: ['sms', 'push', 'tracking'],
  delayMinutes: 5,
  replyMinutes: 10,
  callbackMinutes: 10,
  offersMinutes: 10,
  sauceBonusPerPair: 200,
  sauceRefundPerPair: 200,
  latenessPoints: 200,
  redeliveryDelayPoints: 200,
  reviewPoints: 200,
  bonusMultiplier: 1,
  orderLimit: 2000,
  guestLimit: 5000,
  refundOrderLimit: 2000,
  refundGuestLimit: 5000,
  refundPercent: { ...percentageDefaults },
  bonusPercent: { ...percentageDefaults },
  windowMinutes: 240,
  minColdDelayMinutes: 0,
  operator: 'Администратор смены',
  shiftStart: '09:00',
  shiftEnd: '23:00',
  operatorLimit: 1000,
  rules: Object.fromEntries(reasons.map(({ id }) => [id, {
    enabled: id !== 'late',
    handling: id === 'other' || id === 'cold' ? 'review' : 'automatic',
    bonus: true,
    refund: id === 'missing-food' || id === 'missing-extra',
    delivery: ['missing-food', 'missing-extra', 'wrong', 'other'].includes(id),
    callback: id === 'quality' || id === 'other',
    photo: ['wrong', 'damaged'].includes(id) ? 'required' : ['quality', 'other'].includes(id) ? 'optional' : 'none',
  }])) as RestaurantSettings['rules'],
}

export const demoStorageKeys = {
  order: 'roll-and-wok:guest-demo:v2',
  restaurant: 'roll-and-wok:restaurant-demo:v1',
  reset: 'roll-and-wok:guest-demo:v2:reset',
  sampleEdits: 'roll-and-wok:guest-demo:v2:sample-edits:v2',
}
export const demoCompletedPilot = 'baseline'
export const pilotEnrollmentDays = 30
export const pilotFollowUpDays = 30
export const pilotDurationDays = pilotEnrollmentDays + pilotFollowUpDays

export function pilotPhase(startedAt?: string, now = Date.now()) {
  const started = Date.parse(startedAt ?? '')
  if (!Number.isFinite(started)) return startedAt === 'legacy' ? 'collecting' : 'completed'
  const elapsedDays = (now - started) / 86400000
  return elapsedDays < pilotEnrollmentDays ? 'collecting' : elapsedDays < pilotDurationDays ? 'follow-up' : 'completed'
}
export const demoPoints = [
  { id: 'central', label: 'Центр', number: '1048' },
  { id: 'north', label: 'Север', number: '2092' },
  { id: 'south', label: 'Юг', number: '3157' },
  { id: 'east', label: 'Восток', number: '4264' },
] as const
export type PointId = typeof demoPoints[number]['id']
export type PilotGroup = 'pilot' | 'control' | 'excluded'
export const demoNetworkScenarios = {
  normal: { ownCompensations: 0, partnerCompensations: 0, confirmedAbuse: 0 },
  frequent: { ownCompensations: 2, partnerCompensations: 3, confirmedAbuse: 0 },
  confirmed: { ownCompensations: 3, partnerCompensations: 4, confirmedAbuse: 1 },
} satisfies Record<string, NetworkRisk>
export type NetworkScenario = keyof typeof demoNetworkScenarios

export function needsRiskReview(risk?: NetworkRisk) {
  return Boolean(risk && (risk.confirmedAbuse > 0 || risk.ownCompensations + risk.partnerCompensations >= 3))
}
export const groupLabels: Record<PilotGroup, string> = { pilot: 'Пилот', control: 'Контроль', excluded: 'Вне эксперимента' }
export const initialGroups: Record<PointId, PilotGroup> = { central: 'pilot', north: 'pilot', south: 'control', east: 'control' }

export type RestaurantState = {
  settings: RestaurantSettings
  connection: 'unconnected' | 'connected' | 'partial'
  loyalty: boolean
  pilotActive: boolean
  pilotStartedAt?: string
  demoStartedAt?: number
  sampleTimersStartedAt?: number
  defaultsVersion?: number
  pilotGroups: Record<PointId, PilotGroup>
  demoPointId: PointId
  demoDelayMinutes: number
  smsConnected: boolean
  demoNetworkScenario: NetworkScenario
}

export function usableChannels(state: RestaurantState) {
  return state.settings.channels.filter(channel => channel !== 'sms' || state.smsConnected)
}

export function caseHandle(view: OrderView) {
  const resolution = view.resolution
  if (!resolution) return ''
  return view.synthetic ? 'sample:' + resolution.number
    : [view.pointId ?? 'central', resolution.number, resolution.acceptedAt ?? 'legacy'].join(':')
}

export const partialImportPoints: readonly PointId[] = ['central', 'north']

export function importedDemoPoints(connection: RestaurantState['connection']) {
  return demoPoints.filter(point => connection === 'connected' || (connection === 'partial' && partialImportPoints.includes(point.id)))
}

export function readyPilotGroups(state: RestaurantState) {
  const groups = importedDemoPoints(state.connection).map(point => state.pilotGroups[point.id])
  return groups.includes('pilot') && groups.includes('control')
}

export function normalizeSettings(settings: RestaurantSettings): RestaurantSettings {
  const rules = Object.fromEntries(reasons.map(({ id }) => [id, { ...initialSettings.rules[id], ...settings.rules?.[id] }])) as RestaurantSettings['rules']
  rules.late = { ...rules.late, enabled: false, bonus: true, refund: false, delivery: false, callback: false, photo: 'none', handling: 'automatic' }
  return {
    ...initialSettings, ...settings, rules,
    sauceBonusPerPair: settings.sauceBonusPerPair ?? initialSettings.sauceBonusPerPair,
    sauceRefundPerPair: settings.sauceRefundPerPair ?? initialSettings.sauceRefundPerPair,
    refundPercent: { ...percentageDefaults, ...settings.refundPercent },
    bonusPercent: { ...percentageDefaults, ...settings.bonusPercent },
    callbackMinutes: settings.callbackMinutes ?? settings.replyMinutes ?? initialSettings.callbackMinutes,
    offersMinutes: settings.offersMinutes ?? settings.replyMinutes ?? initialSettings.offersMinutes,
    windowMinutes: settings.windowMinutes === 1440 && settings.minColdDelayMinutes === undefined ? 240 : settings.windowMinutes,
  }
}

export function responseMinutes(settings: RestaurantSettings, preferred?: NonNullable<Resolution['reviewPreferences']>['preferred']) {
  if (preferred === 'callback') return settings.callbackMinutes
  if (preferred === 'offers') return settings.offersMinutes
  return settings.replyMinutes
}

export function needsRestaurantAction(resolution: Resolution) {
  return resolution.option.id === 'review' && !resolution.reviewOutcome && resolution.reviewPreferences?.preferred !== 'delivery'
}

export function callRequired(resolution: Resolution) {
  return resolution.reviewPreferences?.preferred === 'callback' && !resolution.calledAt
}

export function guestWaitText(settings: RestaurantSettings, preferred?: NonNullable<Resolution['reviewPreferences']>['preferred']) {
  const minutes = responseMinutes(settings, preferred) + ' мин.'
  if (preferred === 'callback') return 'Перезвоним для уточнения деталей в течение ' + minutes
  if (preferred === 'offers') return 'Вернёмся с компенсацией или попросим уточнить детали в течение ' + minutes
  return 'Проверим обращение и ответим в течение ' + minutes
}

export function restaurantPhotoInstruction(ids: Reason[], settings: RestaurantSettings) {
  const required = ids.filter(id => settings.rules[id].photo === 'required')
  if (!required.length) return
  if (required.includes('wrong') && required.includes('damaged')) return 'Добавьте фото того, что привезли вместо заказа, и фото повреждения.'
  if (required.includes('wrong')) return 'Добавьте фото того, что привезли вместо заказа.'
  if (required.includes('damaged')) return 'Добавьте фото повреждённого блюда или упаковки.'
  return 'Прикрепите фото для проверки обращения.'
}

export function demoStatus(resolution: Resolution) {
  if (resolution.option.id === 'delivery') return resolution.redeliveryStatus === 'delivered' ? 'Доставлено' : 'Довоз'
  if (resolution.option.id !== 'review') return resolution.refundReceived ? 'Возврат оформлен' : 'Решено'
  if (resolution.redeliveryStatus && ['approved', 'declined'].includes(resolution.reviewOutcome?.status ?? '')) {
    return resolution.redeliveryStatus === 'delivered' ? 'Доставлено' : 'Довоз'
  }
  switch (resolution.reviewOutcome?.status) {
    case 'declined': return resolution.refundReceived || (resolution.combined?.bonusPoints ?? 0) > 0 ? 'Решено' : 'Отказ'
    case 'approved': return 'Решено'
    case 'photo-requested': return 'Ждём фото'
    case 'revision-requested':
    case 'revision-photo-requested': return 'Ждём уточнений'
    case 'offers-ready': return 'Ждём выбор гостя'
    default: return resolution.assignee ? 'В работе' : 'На проверке'
  }
}
