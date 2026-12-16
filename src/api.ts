export const reasons = [
  { id: 'missing-food', label: 'Не привезли блюдо или напиток', kind: 'food' },
  { id: 'missing-extra', label: 'Не хватает соуса, добавки или приборов', kind: 'extra' },
  { id: 'wrong', label: 'Привезли не то', kind: 'any' },
  { id: 'damaged', label: 'Блюдо или упаковка повреждены', kind: 'any' },
  { id: 'cold', label: 'Блюдо остыло', kind: 'food' },
  { id: 'quality', label: 'Проблема со вкусом или качеством', kind: 'food' },
  { id: 'other', label: 'Другая проблема', kind: 'any' },
  { id: 'late', label: 'Опоздали', kind: 'any' },
] as const

export type Reason = typeof reasons[number]['id']
export const commentReasons = ['quality', 'other'] as const
export type CommentReason = typeof commentReasons[number]
export const isCommentReason = (reason: Reason): reason is CommentReason => reason === 'quality' || reason === 'other'
const commentInstructions: Record<CommentReason, string> = {
  quality: 'Опишите, что именно было не так со вкусом или качеством блюда.',
  other: 'Опишите, что случилось, или уберите пункт «Другая проблема».',
}

export function missingComplaintComment(report: Pick<Report, 'reasons' | 'reasonComments' | 'comment'>) {
  const required = report.reasons.filter(isCommentReason)
  if (required.length === 1 && !report.reasonComments && report.comment.trim()) return
  const reason = required.find(id => !report.reasonComments?.[id]?.trim())
  if (reason) return { reason, message: commentInstructions[reason] }
}
export type Item = {
  id: string
  name: string
  quantity: number
  price: number
  kind: 'food' | 'extra'
  compensationGroup?: 'sauce' | 'utensils'
  servedCold?: boolean
}
export const reasonLabel = (id: Reason) => reasons.find(reason => reason.id === id)?.label ?? id
export function isItemEligible(reasonId: Reason, item: Item) {
  const reason = reasons.find(entry => entry.id === reasonId)
  return Boolean(reason && (reason.kind === 'any' || item.kind === reason.kind) &&
    (reasonId !== 'wrong' || item.compensationGroup !== 'utensils') && (reasonId !== 'cold' || !item.servedCold))
}
export function requiredPhotoInstruction(ids: Reason[]) {
  const wrong = ids.includes('wrong')
  const damaged = ids.includes('damaged')
  if (wrong && damaged) return 'Добавьте фото того, что привезли вместо заказа, и фото повреждения.'
  if (wrong) return 'Добавьте фото того, что привезли вместо заказа, чтобы мы могли проверить ошибку.'
  if (damaged) return 'Добавьте фото повреждённого блюда или упаковки, чтобы мы могли проверить повреждение.'
}

export function incompatible(left: Reason, right: Reason) {
  if (left === right || left === 'late' || right === 'late') return false
  if (left === 'other' || right === 'other') return true
  const unavailable = (id: Reason) => id === 'missing-food' || id === 'missing-extra' || id === 'wrong'
  return unavailable(left) || unavailable(right)
}
export type DeliveryTimeline = {
  readyAt?: string
  pickedUpAt?: string
  deliveredAt?: string
  promisedBy?: string
}
export type DeliveryTimingCheck = {
  waitForCourierMinutes: number | null
  inTransitMinutes: number | null
  readyToDeliveredMinutes: number | null
  lateByMinutes: number | null
}
export type Order = { number: string; restaurant: string; items: Item[]; deliveryTimeline?: DeliveryTimeline; mapReviewUrl?: string }
export type Ratings = { order?: number; delivery?: number; items: Record<string, number> }
export type Report = {
  reasons: Reason[]
  lines: { reason: Reason; itemId: string; quantity: number }[]
  wholeOrder: boolean
  comment: string
  reasonComments?: Partial<Record<CommentReason, string>>
  photos: { name: string; data: string }[]
  needsReview: boolean
  orderContext?: string
}
export type Option = {
  id: 'bonus' | 'refund' | 'delivery' | 'review' | 'feedback' | 'review-delivery' | 'review-bonus' | 'review-offers' | 'combined'
  title: string
  detail: string
  result: string
  groups?: CompensationGroup[]
  confirmationKey?: string
  amount?: number
}
export type CompensationGroup = {
  reason: Reason
  items: string
  reasons?: Reason[]
  canRequestDelivery: boolean
  options: { id: GroupChoice; title: string; detail: string; amount?: number }[]
}
export type GroupChoice = CompensationChoice | 'review-offers' | 'review' | 'review-bonus'
export type CompensationSelections = Partial<Record<Reason, GroupChoice>>
export const isMonetaryChoice = (choice?: GroupChoice): choice is 'bonus' | 'refund' => choice === 'bonus' || choice === 'refund'
export const isGroupReview = (choice?: GroupChoice) => choice === 'review' || choice === 'review-offers' || choice === 'review-bonus'
export function sharedReviewGroups<T extends CompensationGroup>(groups: T[]) {
  const manual = groups.filter(group => group.options.length && group.options.every(option => isGroupReview(option.id)))
  const hasCallback = (group: T) => group.options.some(option => option.id === 'review')
  return manual.length > 1 && manual.some(hasCallback) && manual.some(group => !hasCallback(group)) ? manual : []
}
export type RedeliveryStatus = 'created' | 'searching' | 'waiting' | 'assigned' | 'on-way' | 'delayed' | 'delivered'
export type ReviewStatus = 'approved' | 'photo-requested' | 'declined' | 'offers-ready' | 'revision-requested' | 'revision-photo-requested'
export const isRevisionRequest = (status?: string) => status === 'revision-requested' || status === 'revision-photo-requested'
export const compensationChoices = ['bonus', 'delivery', 'refund'] as const
export type CompensationChoice = typeof compensationChoices[number]
export type NetworkRisk = { ownCompensations: number; partnerCompensations: number; confirmedAbuse: number }
export const redeliveryStatuses: Record<RedeliveryStatus, { title: string; message: string; next?: RedeliveryStatus }> = {
  created: { title: 'Довоз оформлен', message: 'Привезём выбранные позиции за 25–35 минут на адрес заказа.', next: 'assigned' },
  searching: { title: 'Подбираем курьера', message: 'Довоз оформлен. Привезём выбранные позиции в течение 25–35 минут.', next: 'assigned' },
  waiting: { title: 'Курьер пока не назначен', message: 'Можно подождать курьера или выбрать баллы вместо довоза.', next: 'assigned' },
  assigned: { title: 'Курьер назначен', message: 'Курьер Алексей заберёт заказ. Привезём на адрес заказа в течение 20–25 минут.', next: 'on-way' },
  'on-way': { title: 'Курьер в пути', message: 'Курьер Алексей забрал заказ. Ожидайте его в течение 10–15 минут.', next: 'delivered' },
  delayed: { title: 'Довоз задерживается', message: 'Курьер Алексей в пути. Ожидайте его в течение 15–20 минут.', next: 'delivered' },
  delivered: { title: 'Довоз доставлен', message: 'Курьер доставил выбранные позиции на адрес заказа.' },
}
export type CompletedCompensation = {
  type: 'bonus' | 'refund'
  amount: number
  positions: string
  insteadOfDelivery?: boolean
  note?: string
}

export type PositionDecision = { id: string; choice: CompensationChoice | 'decline'; amount?: number; note?: string }
export type AppliedPositionDecision = PositionDecision & { positions: string }
export type Resolution = {
  positionRules?: ReviewGroup[]
  positionDecisions?: AppliedPositionDecision[]
  number: string
  option: Option
  lines: { reason: Reason; item: string; quantity: number; receivedItem?: string }[]
  wholeOrder: boolean
  deliveryTimingCheck?: DeliveryTimingCheck
  reasons?: Reason[]
  reviewOutcome?: { status?: ReviewStatus; message: string }
  reviewPreferences?: { photoAttached: boolean; points: number; preferred: 'delivery' | 'bonus' | 'callback' | 'offers' }
  reviewPhotoReceived?: boolean
  offeredCompensations?: CompensationChoice[]
  requestedDelivery?: string[]
  clarifications?: string[]
  clarificationPhotos?: Report['photos']
  clarificationReceivedAt?: string
  combined?: {
    bonusPoints: number
    refundAmount: number
    deliveryLines: Resolution['lines']
    deliveredLines?: Resolution['lines']
    compensations?: CompletedCompensation[]
    deliveryCanSwitchToBonus?: boolean
    summary: string[]
    review?: ReviewScope
    reviewGroups?: ReviewGroup[]
    deliveryRequest?: { lines: Resolution['lines']; points: number; canSwitchToBonus: boolean; remaining?: ReviewScope }
  }
  redeliveryStatus?: RedeliveryStatus
  redeliveryBonus?: boolean
  replacementBonusPaid?: number
  redeliveryMealPoints?: number
  originalLatenessBonus?: boolean
  acceptedAt?: string
  updatedAt?: string
  dueAt?: string
  calledAt?: string
  callNote?: string
  missedCallCount?: number
  waitText?: string
  policy?: Pick<RestaurantSettings, 'operatorLimit' | 'replyMinutes' | 'callbackMinutes' | 'offersMinutes' | 'channels'>
  networkRisk?: NetworkRisk
  assignee?: string
  comment?: string
  photos?: Report['photos']
  permitted?: { bonus: boolean; refund?: boolean; delivery: boolean; callback: boolean; requestPhoto: boolean }
  delayPoints?: number
  latenessPoints?: number
  needsManager?: boolean
  refundAmount?: number
  refundReceived?: boolean
  pilotGroup?: PilotGroup
}
export type ReviewGroup = { reasons: Reason[]; lines: Resolution['lines']; permitted: NonNullable<Resolution['permitted']>; points?: number; refundAmount?: number }
export type ReviewScope = {
  reasons: Reason[]
  lines: Resolution['lines']
  refundAmount: number
  points?: number
  permitted?: Resolution['permitted']
}
export function awardedPoints(resolution: Resolution): number {
  const compensation = resolution.combined?.bonusPoints ?? (resolution.replacementBonusPaid ??
    (resolution.option.id === 'bonus' || resolution.reviewOutcome?.status === 'approved'
      ? resolution.reviewPreferences?.points ?? resolution.redeliveryMealPoints ?? 0 : 0))
  const originalDelay = resolution.originalLatenessBonus ? resolution.latenessPoints ?? 200 : 0
  const redeliveryDelay = resolution.redeliveryBonus ? resolution.delayPoints ?? 200 : 0
  return compensation + originalDelay + redeliveryDelay
}

export const reviewRefundAmount = (resolution: Resolution) => resolution.combined?.review?.refundAmount ?? resolution.refundAmount
export const reviewLines = (resolution: Resolution) => resolution.combined?.review?.lines ?? resolution.lines
export const reviewReasons = (resolution: Resolution) => resolution.combined?.review?.reasons ?? resolution.reasons
export function orderCompensationRoom(resolution: Resolution, order: Order, settings: RestaurantSettings, manual = false) {
  const paidTotal = order.items.reduce((sum, item) => sum + item.price * item.quantity, 0)
  return {
    bonus: !manual && resolution.refundReceived ? 0 : Math.max(0, settings.orderLimit - awardedPoints(resolution)),
    refund: !manual && awardedPoints(resolution) > 0 ? 0 : Math.max(0, Math.round((Math.min(settings.refundOrderLimit, paidTotal)
      - (resolution.refundReceived ? resolution.refundAmount ?? 0 : 0)) * 100) / 100),
  }
}

export function availableCompensations(resolution: Resolution, room?: ReturnType<typeof orderCompensationRoom>): CompensationChoice[] {
  return compensationChoices.filter(choice => choice === 'bonus'
    ? resolution.permitted?.bonus !== false && !resolution.refundReceived && (!room || room.bonus > 0)
    : choice === 'refund' ? Boolean(resolution.permitted?.refund && !awardedPoints(resolution) && (!room || room.refund > 0))
    : Boolean(resolution.permitted?.delivery && (resolution.wholeOrder || resolution.combined?.deliveryRequest?.lines.length || reviewLines(resolution).length)))
}
export function canRequestClarificationPhoto(resolution: Resolution) {
  const excluded: Reason[] = ['cold', 'missing-extra', 'missing-food', 'late']
  const applicable = reviewReasons(resolution)
  return Boolean(applicable?.length && applicable.every(reason => !excluded.includes(reason)))
}
export function positionNames(lines: Resolution['lines'], wholeOrder = false) {
  const items = new Map<string, number>()
  for (const { item, quantity } of lines) items.set(item, Math.max(items.get(item) ?? 0, quantity))
  return wholeOrder ? 'Весь заказ' : [...items].map(([name, quantity]) => quantity > 1 ? name + ' × ' + quantity : name).join(', ')
}

export function redeliveryItems(resolution: Resolution, forReview = false) {
  return positionNames(forReview ? resolution.combined?.deliveryRequest?.lines ?? reviewLines(resolution)
    : resolution.combined?.deliveryLines ?? resolution.lines, resolution.wholeOrder)
}

export function completedCompensations(resolution: Resolution): CompletedCompensation[] {
  const combined = resolution.combined
  if (combined?.compensations) return combined.compensations
  const lines = positionNames(reviewLines(resolution), resolution.wholeOrder)
  const entries: CompletedCompensation[] = []
  for (const summary of combined?.summary ?? []) {
    const [positions, outcome] = summary.split(' — ')
    const points = outcome?.match(/^начислили (\d+) баллов$/)?.[1]
    const refund = outcome?.match(/^([\d.]+) ₽ к возврату$/)?.[1]
    if (points) entries.push({ type: 'bonus', amount: Number(points), positions })
    if (refund) entries.push({ type: 'refund', amount: Number(refund), positions })
  }
  const replacement = resolution.replacementBonusPaid ?? 0
  if (replacement) entries.push({ type: 'bonus', amount: replacement, positions: combined ? '' : lines, insteadOfDelivery: true })
  const alreadyShown = (type: CompletedCompensation['type']) => entries.reduce((sum, entry) => sum + (entry.type === type ? entry.amount : 0), 0)
  const paidPoints = (combined?.bonusPoints ?? (resolution.option.id === 'bonus' || resolution.reviewOutcome?.status === 'approved'
    ? replacement || resolution.reviewPreferences?.points || resolution.redeliveryMealPoints || 0 : 0)) - alreadyShown('bonus')
  const paidRefund = Math.round(((resolution.refundReceived ? resolution.refundAmount ?? 0 : 0) - alreadyShown('refund')) * 100) / 100
  if (paidPoints > 0) entries.push({ type: 'bonus', amount: paidPoints, positions: lines })
  if (paidRefund > 0) entries.push({ type: 'refund', amount: paidRefund, positions: lines })
  return entries
}
export function canRequestReviewPhoto(resolution: Resolution) {
  if (resolution.permitted) return resolution.permitted.requestPhoto && !resolution.reviewPhotoReceived
  return (resolution.reasons ?? []).some(id => id === 'quality' || id === 'other') &&
    !requiredPhotoInstruction(resolution.reasons ?? []) &&
    !resolution.reviewPreferences?.photoAttached && !resolution.reviewPhotoReceived
}
export type OrderView = { order: Order; orderContext?: string; demoRevision?: string; ratings?: Ratings; resolution?: Resolution; settings?: RestaurantSettings; delayedOrderCompensation?: number; participating?: boolean; loyalty?: boolean; smsReady?: boolean; pointId?: PointId; synthetic?: boolean; restaurantContactPhone?: string; pilotOrder?: { run: string; id: string; group: PilotGroup; at: string } }
export type PilotObservation = {
  pointId: PointId
  pilotGroup: PilotGroup
  date: string
  delivered: number
  guestId?: string
  repeatOrders: { id: string; date: string; pointId: PointId; revenue: number; variableCost: number }[]
  cost: { compensation: number; redelivery: number; staffMinutes: number }
}
export type RestaurantOverview = { state: RestaurantState; current: OrderView; archive: OrderView[]; pilot: PilotObservation[] }
export type RuleTestInput = { reason: Reason; itemId?: string; quantity: number; delay: number; photo: boolean; wholeOrder: boolean; settings: RestaurantSettings }

const base = new URL(import.meta.env.BASE_URL, document.baseURI)
base.hash = ''
base.search = ''
const endpoint = import.meta.env.VITE_API_BASE_URL ?? 'api/demo/'
export const apiUrl = new URL(endpoint.replace(/\/?$/, '/'), base).href
const token = new URLSearchParams(location.search).get('token') ?? (import.meta.env.VITE_API_BASE_URL ? '' : 'demo-order')

export class ApiError extends Error {
  constructor(public status: number, public detail?: string) { super('Запрос не выполнен') }
}

let transport: typeof fetch = (input, init) => fetch(input, init)

export function setDemoTransport(demoFetch: typeof fetch) {
  transport = demoFetch
}

async function request<T>(path: string, method = 'GET', body?: unknown, key?: string): Promise<T> {
  const response = await transport(apiUrl + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(key && { 'Idempotency-Key': key }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    const problem = await response.json().catch(() => null) as { detail?: unknown } | null
    throw new ApiError(response.status, typeof problem?.detail === 'string' ? problem.detail : undefined)
  }
  return response.json()
}

export const api = {
  order: () => request<OrderView>('order'),
  restartDemoOrder: (orderContext?: string) => request<OrderView>('order/restart', 'PUT', { orderContext }),
  rate: (ratings: Ratings, key: string, orderContext?: string) => request<Ratings>('rating', 'PUT', { ...ratings, orderContext }, key),
  options: (report: Report) => request<Option[]>('options', 'POST', report),
  resolve: (report: Report, optionId: Option['id'], key: string, selections?: CompensationSelections, confirmationKey?: string, waitForDelivery = false) =>
    request<Resolution>('resolution', 'POST', { report, optionId, selections, confirmationKey, waitForDelivery }, key),
  uploadReviewPhoto: (photo: Report['photos'][number], orderContext?: string) =>
    request<Resolution>('resolution/photo', 'PUT', { photo, orderContext }),
  submitClarification: (comment: string, photos: Report['photos'], itemIds: string[], orderContext?: string) =>
    request<Resolution>('resolution/clarification', 'PUT', { comment, photos, itemIds, orderContext }),
  claimRedeliveryBonus: (orderContext?: string) => request<Resolution>('resolution/redelivery-bonus', 'PUT', { orderContext }),
  chooseReviewOffer: (choice: 'bonus' | 'callback' | 'delivery' | 'refund', orderContext?: string) =>
    request<Resolution>('resolution/review-offer', 'PUT', { choice, orderContext }),
  restaurant: () => request<RestaurantOverview>('restaurant'),
  connectRestaurant: (key: string) => request<RestaurantState>('restaurant/connect', 'POST', { key }),
  connectSms: (key: string) => request<RestaurantState>('restaurant/sms', 'PUT', { key }),
  saveRestaurant: (state: RestaurantState) => request<RestaurantState>('restaurant', 'PUT', state),
  testRestaurantRule: (sample: RuleTestInput) =>
    request<{ options: Option[]; detail: string; timing: DeliveryTimingCheck }>('restaurant/test', 'POST', sample),
  clearGuestHistory: () => request<RestaurantOverview>('restaurant/clear-guest-history', 'POST', {}),
  recordPilotControl: () => request<RestaurantOverview>('restaurant/pilot-control', 'POST', {}),
  resetSampleCases: () => request<RestaurantOverview>('restaurant/reset-sample-cases', 'POST', {}),
  restoreDemoDefaults: () => request<RestaurantOverview>('restaurant/restore-defaults', 'POST', {}),
  resolveRestaurantPositions: (caseId: string, manager: boolean, decisions: PositionDecision[]) =>
    request<RestaurantOverview>('restaurant/action', 'POST', { action: 'resolve-positions', caseId, manager, decisions }),
  restaurantAction: (action: 'called' | 'call-missed' | 'compensate' | ReviewStatus | 'delivery' | 'redelivery' | 'sample-photo' | 'risk-decline', detail?: string, manager = false, points?: number, caseId?: string, offers?: CompensationChoice[], compensation?: CompensationChoice, refund?: number) =>
    request<RestaurantOverview>('restaurant/action', 'POST', { action, detail, manager, points, caseId, offers, compensation, refund }),
}
import type { PilotGroup, PointId, RestaurantSettings, RestaurantState } from './restaurant-settings'
