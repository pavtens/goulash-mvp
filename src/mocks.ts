import { getResponse, delay, http, HttpResponse } from 'msw'
import { apiUrl, awardedPoints, availableCompensations, canRequestClarificationPhoto, canRequestReviewPhoto, commentReasons, completedCompensations, incompatible, missingComplaintComment, isItemEligible, isGroupReview, isMonetaryChoice, isRevisionRequest, orderCompensationRoom, positionNames, reasonLabel, reasons, redeliveryItems, redeliveryStatuses, reviewLines, reviewRefundAmount, sharedReviewGroups, type CompensationChoice, type CompensationSelections, type Option, type OrderView, type PositionDecision, type Ratings, type RuleTestInput, type RedeliveryStatus, type Report, type Resolution, type ReviewScope, type ReviewStatus } from './api'
import { checkDeliveryTiming, missingItemsPoints, refundForPositions } from './restaurant-rules'
import { reviewPositions, validatePositionDecisions } from './review-decision'
import { callRequired, caseHandle, demoCompletedPilot, demoStatus, demoNetworkScenarios, demoPoints, demoStorageKeys, guestWaitText, importedDemoPoints, needsRestaurantAction, needsRiskReview, pilotPhase, readyPilotGroups, responseMinutes, usableChannels, initialGroups, initialSettings, normalizeSettings, restaurantPhotoInstruction, type RestaurantSettings, type RestaurantState } from './restaurant-settings'
import { createDemoStatistics, demoEvidence, reportDate } from './demo-statistics'

const initial: OrderView = {
  order: {
    number: '1048',
    restaurant: 'Ролл и Вок',
    items: [
      { id: 'roll', name: 'Филадельфия', quantity: 1, price: 490, kind: 'food', servedCold: true },
      { id: 'wok', name: 'Вок с курицей', quantity: 1, price: 390, kind: 'food' },
      { id: 'sauce', name: 'Соевый соус', quantity: 4, price: 35, kind: 'extra', compensationGroup: 'sauce' },
      { id: 'sticks', name: 'Комплект палочек', quantity: 4, price: 0, kind: 'extra', compensationGroup: 'utensils' },
    ],
    deliveryTimeline: {
      readyAt: '2026-12-13T19:14:00+07:00',
      pickedUpAt: '2026-12-13T19:20:00+07:00',
      deliveredAt: '2026-12-13T19:38:00+07:00',
      promisedBy: '2026-12-13T19:45:00+07:00',
    },
  },
}

const storageKey = demoStorageKeys.order
const archiveKey = storageKey + ':archive'
const orderCounterKey = storageKey + ':number-counter'
const orderNumberMigrationKey = storageKey + ':unique-order-numbers'
const sampleEditsKey = demoStorageKeys.sampleEdits
const defaultRestaurant: RestaurantState = {
  settings: initialSettings, connection: 'unconnected', loyalty: true, pilotGroups: initialGroups, pilotActive: false,
  demoPointId: 'central', demoDelayMinutes: 0, smsConnected: false, demoNetworkScenario: 'normal', defaultsVersion: 5,
  pilotStartedAt: demoCompletedPilot, demoStartedAt: Date.now(),
}
function readRestaurant(): RestaurantState {
  const raw = localStorage.getItem(demoStorageKeys.restaurant)
  if (!raw) return defaultRestaurant
  try {
    const stored = JSON.parse(raw) as RestaurantState
    const settings = normalizeSettings(stored.settings ?? initialSettings)
    const previousDefaults = reasons.every(({ id }) => {
      const previous = { ...initialSettings.rules[id], refund: false, callback: id !== 'late', delivery: id === 'other' ? false : initialSettings.rules[id].delivery,
        handling: ['missing-food', 'missing-extra', 'late'].includes(id) ? 'automatic' : 'review' }
      return (Object.keys(previous) as (keyof typeof previous)[]).every(field => settings.rules[id][field] === previous[field])
    })
    if (!stored.defaultsVersion && previousDefaults) {
      settings.rules = initialSettings.rules
      if (settings.minColdDelayMinutes === 15) settings.minColdDelayMinutes = initialSettings.minColdDelayMinutes
    }
    const oldOther = { ...initialSettings.rules.other, delivery: false }
    if ((stored.defaultsVersion ?? 0) < 3 &&
      (Object.keys(oldOther) as (keyof typeof oldOther)[]).every(field => settings.rules.other[field] === oldOther[field])) {
      settings.rules.other = initialSettings.rules.other
    }
    if ((stored.defaultsVersion ?? 0) < 4) {
      for (const { id } of reasons) {
        const rule = settings.rules[id]
        const oldDefault = { ...initialSettings.rules[id], refund: false, callback: id !== 'late' }
        if ((Object.keys(oldDefault) as (keyof typeof oldDefault)[]).every(field => rule[field] === oldDefault[field])) {
          settings.rules[id] = { ...initialSettings.rules[id] }
        }
      }
    }
    const previousCold = { ...initialSettings.rules.cold, handling: 'automatic' }
    if ((stored.defaultsVersion ?? 0) < 5 &&
      (Object.keys(previousCold) as (keyof typeof previousCold)[]).every(field => settings.rules.cold[field] === previousCold[field])) {
      settings.rules.cold = { ...initialSettings.rules.cold }
    }
    return {
      settings, defaultsVersion: 5, demoStartedAt: stored.demoStartedAt ?? defaultRestaurant.demoStartedAt,
      sampleTimersStartedAt: stored.sampleTimersStartedAt,
      connection: stored.connection === 'connected' || stored.connection === 'partial' ? stored.connection : 'unconnected', loyalty: true,
      pilotActive: Boolean(stored.pilotActive && pilotPhase(stored.pilotStartedAt ?? 'legacy') !== 'completed'), pilotStartedAt: stored.pilotStartedAt ?? (stored.pilotActive ? 'legacy' : demoCompletedPilot),
      pilotGroups: { ...initialGroups, ...stored.pilotGroups },
      demoPointId: stored.demoPointId ?? 'central', demoDelayMinutes: stored.demoDelayMinutes ?? 0,
      smsConnected: Boolean(stored.smsConnected),
      demoNetworkScenario: stored.demoNetworkScenario in demoNetworkScenarios ? stored.demoNetworkScenario : 'normal',
    }
  } catch {
    return defaultRestaurant
  }
}
function saveRestaurant(state: RestaurantState) {
  localStorage.setItem(demoStorageKeys.restaurant, JSON.stringify(state))
}
function readArchive(): OrderView[] {
  const views: OrderView[] = JSON.parse(localStorage.getItem(archiveKey) ?? '[]')
  return views.map(view => view.resolution && !view.resolution.policy
    ? { ...view, resolution: { ...view.resolution, policy: snapshotPolicy(view.settings ?? initialSettings) } } : view)
}

function snapshotPolicy({ operatorLimit, replyMinutes, callbackMinutes, offersMinutes, channels }: RestaurantSettings): NonNullable<Resolution['policy']> {
  return { operatorLimit, replyMinutes, callbackMinutes, offersMinutes, channels }
}
function readSampleEdits(): Record<string, Resolution> {
  return JSON.parse(localStorage.getItem(sampleEditsKey) ?? '{}')
}
function overview() {
  const state = readRestaurant()
  const fixtures = createDemoStatistics(initial.order, state.demoStartedAt, state.sampleTimersStartedAt)
  const otherOrders = demoPoints.filter(point => point.id !== state.demoPointId)
    .map(point => read({ ...state, demoPointId: point.id })).filter(view => view.resolution || view.pilotOrder)
  const edited = readSampleEdits()
  const samples = fixtures.archive.map(view => {
    const base = view.resolution!
    const changes = edited[base.number]
    const rule = base.permitted!
    if (!changes || changes.reasons?.join(',') !== base.reasons?.join(',') ||
      changes.lines.some(line => !base.lines.some(original => original.item === line.item && original.reason === line.reason) &&
        !(base.lines.length === 0 && Boolean(changes.clarificationReceivedAt))) ||
      (changes.refundReceived && !rule.refund) || (changes.redeliveryStatus && !rule.delivery) ||
      (awardedPoints(changes) > 0 && !rule.bonus) ||
      (changes.reviewPreferences?.preferred === 'callback' && !rule.callback)) return view

    const offeredCompensations = changes.offeredCompensations?.filter(choice => rule[choice])
    if (changes.reviewOutcome?.status === 'offers-ready' && offeredCompensations?.length === 0) return view
    return { ...view, resolution: { ...changes, permitted: rule, offeredCompensations,
      photos: base.photos ?? (changes.reviewPhotoReceived ? [demoEvidence(base.lines[0]?.item === 'Вок с курицей' ? 17 : 16)] : changes.photos),
    } }
  })
  const current = read(state)
  const manualOrders = [...otherOrders, ...readArchive()]
  const pilot = state.pilotStartedAt !== demoCompletedPilot ? [...new Map([current, ...manualOrders]
    .filter(view => view.pilotOrder?.run === state.pilotStartedAt && view.pointId)
    .map(view => [view.pilotOrder!.id, view] as const)).values()].map(view => {
    const entry = view.pilotOrder!
    const caseData = view.resolution
    return {
      pointId: view.pointId!, pilotGroup: entry.group, date: reportDate(new Date(entry.at)), delivered: 1,
      guestId: caseData ? entry.id : undefined, repeatOrders: [],
      cost: { compensation: (caseData ? awardedPoints(caseData) : 0) + (caseData?.refundReceived ? caseData.refundAmount ?? 0 : 0), redelivery: 0, staffMinutes: 0 },
    }
  }) : fixtures.pilot
  return { state, current, archive: [...manualOrders, ...samples], pilot }
}

function markPilotOrder(view: OrderView, state = readRestaurant()): OrderView {
  if (!state.pilotActive || !state.pilotStartedAt || pilotPhase(state.pilotStartedAt) !== 'collecting' || !view.pointId || view.pilotOrder) return view
  const group = state.pilotGroups[view.pointId]
  if (group === 'excluded') return view
  return { ...view, pilotOrder: { run: state.pilotStartedAt, id: Date.now() + ':' + Math.random(), group, at: new Date().toISOString() } }
}

function nextDemoOrderNumber() {
  const number = Math.max(10000, Number(localStorage.getItem(orderCounterKey)) || 0) + 1
  localStorage.setItem(orderCounterKey, String(number))
  return String(number)
}

function migrateOrderNumbers() {
  const archive = readArchive()
  const reserved = new Set<string>(demoPoints.map(point => point.number))
  let changed = false
  for (const entry of archive) {
    if (reserved.has(entry.order.number)) {
      entry.order = { ...entry.order, number: nextDemoOrderNumber() }
      changed = true
    }
    reserved.add(entry.order.number)
  }
  if (changed) localStorage.setItem(archiveKey, JSON.stringify(archive))
  localStorage.setItem(orderNumberMigrationKey, '1')
}

function archiveOrder(view: OrderView) {
  const run = readRestaurant().pilotStartedAt
  const history = [view, ...readArchive()]
  const keep = (item: OrderView) => (item.pilotOrder && item.pilotOrder.run === run) ||
    (item.resolution && !['Решено', 'Отказ', 'Доставлено', 'Возврат оформлен'].includes(demoStatus(item.resolution)))
  const continuing = history.filter(keep)
  const recent = history.filter(item => !keep(item)).slice(0, 30)
  localStorage.setItem(archiveKey, JSON.stringify([...continuing, ...recent]))
}
function currentOrderKey(point = readRestaurant().demoPointId) {
  return point === 'central' ? storageKey : storageKey + ':' + point
}
const review: Option = {
  id: 'review',
  title: 'Перезвоните мне',
  detail: 'Позвоним на номер, указанный в заказе, в течение 10 минут.',
  result: 'Перезвоним в течение 10 минут для уточнения деталей.',
}
const latenessBonus: Option = {
  id: 'bonus',
  title: '200 баллов за опоздание',
  detail: 'Начислим 200 баллов. Их можно использовать при следующем заказе.',
  result: 'Начислили 200 баллов за опоздание. Их можно использовать при следующем заказе.',
}
const reviewOffers: Option = {
  id: 'review-offers',
  title: 'На проверку',
  detail: 'Вернёмся с компенсацией или попросим уточнить детали.',
  result: 'Проверим обращение. Вернёмся с компенсацией или попросим уточнить детали.',
}

function read(state = readRestaurant()): OrderView {
  const saved = localStorage.getItem(currentOrderKey(state.demoPointId))
  const stored = saved ? JSON.parse(saved) as OrderView : initial
  if (stored.resolution && !stored.resolution.policy) stored.resolution.policy = snapshotPolicy(stored.settings ?? initialSettings)
  const point = demoPoints.find(point => point.id === state.demoPointId) ?? demoPoints[0]
  const timeline = stored.resolution ? stored.order.deliveryTimeline : initial.order.deliveryTimeline
  const deliveryTimeline = timeline?.promisedBy && state.demoDelayMinutes > 0 && !stored.resolution
    ? { ...timeline, deliveredAt: new Date(Date.parse(timeline.promisedBy) + state.demoDelayMinutes * 60000).toISOString() }
    : timeline
  const view = {
    ...stored,
    orderContext: [point.id, localStorage.getItem(demoStorageKeys.reset) ?? '', stored.demoRevision ?? localStorage.getItem(currentOrderKey(point.id) + ':version') ?? ''].join(':'),
    order: { ...stored.order, number: saved ? stored.order.number : point.number, restaurant: state.settings.brand, deliveryTimeline },
    pointId: point.id,
    settings: state.settings,
    delayedOrderCompensation: state.demoDelayMinutes > 0 ? 200 : undefined,
    loyalty: state.loyalty,
    smsReady: state.smsConnected,
    participating: !state.pilotActive || (state.pilotGroups[point.id] === 'pilot' && importedDemoPoints(state.connection).some(imported => imported.id === point.id)),
  }
  if (view.resolution?.option.id === 'review' && !view.resolution.reviewPreferences) view.resolution.option = review
  if (view.resolution?.redeliveryStatus === 'delayed' && !view.resolution.refundReceived && (view.resolution.delayPoints ?? 200) > 0) view.resolution.redeliveryBonus = true
  return view
}

function save(view: OrderView) {
  localStorage.setItem(currentOrderKey(view.pointId), JSON.stringify(view))
}

function resetDemo(current: OrderView) {
  const received = Boolean(current.resolution || current.pilotOrder)
  const key = currentOrderKey(current.pointId)
  const previous = localStorage.getItem(key)
  save({ ...initial, pointId: current.pointId, demoRevision: crypto.randomUUID(),
    order: { ...initial.order, number: received ? nextDemoOrderNumber() : current.order.number } })
  try {
    if (received) archiveOrder(current)
  } catch (issue) {
    if (previous !== null) localStorage.setItem(key, previous)
    else localStorage.removeItem(key)
    throw issue
  }
  return read()
}

export function restoreDemo(view: OrderView, expected: OrderView) {
  const current = read()
  const revision = (view: OrderView) => JSON.stringify([view.orderContext, view.ratings, view.resolution?.acceptedAt, view.resolution?.updatedAt])
  if (revision(current) !== revision(expected)) return false
  save(view)
  return true
}

const reviewMessages = {
  'photo-requested': 'Чтобы разобраться в этой ситуации, нам понадобится фотография. Пожалуйста, прикрепите фото блюда или упаковки. Как только получим его, продолжим проверку и вернёмся с ответом.',
  declined: 'По данным сборки и доставки нам не удалось подтвердить проблему.',
  'offers-ready': 'Подготовили варианты по вашему обращению. Выберите, что вам удобнее.',
  'revision-requested': 'Уточните, пожалуйста, детали проблемы, чтобы мы могли продолжить проверку.',
  'revision-photo-requested': 'Прикрепите, пожалуйста, фото, чтобы мы могли продолжить проверку.',
}

export function updateDemoReview(status: ReviewStatus | 'submitted-photo' | 'delivery', detail?: string, view = read(), publish = save): OrderView {
  const resolution = view.resolution
  if (resolution?.option.id !== 'review') return view
  if (status !== 'submitted-photo' && !isRevisionRequest(status) && callRequired(resolution)) return view
  if (status === 'revision-photo-requested' && !canRequestClarificationPhoto(resolution)) return view
  if (status === 'photo-requested' && !canRequestReviewPhoto(resolution)) return view
  if (status === 'approved' && resolution.permitted?.bonus === false) return view
  const offeredCompensations = status === 'offers-ready'
    ? resolution.offeredCompensations ?? availableCompensations(resolution).filter(choice =>
      choice !== 'refund' || (reviewRefundAmount(resolution) ?? 0) > 0) : resolution.offeredCompensations
  if (status === 'offers-ready' && !offeredCompensations?.length) return view
  if (status === 'delivery' && resolution.permitted?.delivery === false) return view
  if (status === 'delivery') {
    const combined = resolution.combined
    const requested = combined?.deliveryRequest
    const remaining = requested?.remaining
    const updatedAt = new Date().toISOString()
    const settings = { ...(view.settings ?? initialSettings), ...resolution.policy }
    const updated: OrderView = {
      ...view,
      resolution: { ...resolution, option: remaining ? reviewOffers : delivery, reviewOutcome: undefined,
        needsManager: false, redeliveryStatus: 'searching', updatedAt,
        dueAt: undefined, waitText: undefined, requestedDelivery: undefined,
        redeliveryMealPoints: requested?.points ?? resolution.redeliveryMealPoints,
        ...(remaining && {
          option: { ...reviewOffers, id: 'review' as const },
          offeredCompensations: undefined,
          permitted: remaining.permitted,
          reviewPreferences: { photoAttached: Boolean(resolution.photos?.length), points: remaining.points ?? 0, preferred: 'offers' as const },
          dueAt: new Date(Date.parse(updatedAt) + settings.offersMinutes * 60000).toISOString(),
          waitText: guestWaitText(settings, 'offers'),
        }),
        combined: combined && { ...combined, deliveryRequest: undefined, review: remaining ?? combined.review,
          reviewGroups: remaining ? combined.reviewGroups?.filter(group => group.reasons.some(reason => remaining.reasons.includes(reason))) : undefined,
          deliveredLines: resolution.redeliveryStatus === 'delivered'
            ? [...(combined.deliveredLines ?? []), ...combined.deliveryLines] : combined.deliveredLines,
          deliveryLines: [...(resolution.redeliveryStatus && resolution.redeliveryStatus !== 'delivered' ? combined.deliveryLines : []), ...(requested?.lines ?? combined.review?.lines ?? [])], deliveryCanSwitchToBonus: requested?.canSwitchToBonus } },
    }
    publish(updated)
    return updated
  }
  const points = status === 'approved' ? Math.min(resolution.reviewPreferences?.points ?? 200,
    orderCompensationRoom(resolution, view.order, readRestaurant().settings).bonus) : resolution.reviewPreferences?.points ?? 200
  if (status === 'approved' && !points) return view
  const approvedMessage = resolution.reviewPreferences?.preferred === 'delivery'
    ? 'Сейчас довоз недоступен. Начислили ' + points + ' баллов, чтобы компенсировать проблему.'
    : 'Рассмотрели обращение и начислили ' + points + ' баллов. Их можно использовать при следующем заказе.'
  const reviewOutcome = status === 'submitted-photo' ? undefined
    : { status, message: status === 'approved' ? approvedMessage : detail || reviewMessages[status] }
  const combined = resolution.combined
  const reviewed: OrderView = {
    ...view,
    resolution: { ...resolution, offeredCompensations, reviewOutcome,
      reviewPreferences: status === 'approved' && resolution.reviewPreferences ? { ...resolution.reviewPreferences, points } : resolution.reviewPreferences,
      combined: status === 'approved' && combined && resolution.reviewOutcome?.status !== 'approved'
        ? { ...combined, bonusPoints: combined.bonusPoints + points, compensations: [
          ...completedCompensations(resolution), { type: 'bonus', amount: points, positions: positionNames(reviewLines(resolution), resolution.wholeOrder) },
        ] } : combined, updatedAt: new Date().toISOString(), needsManager: false,
      reviewPhotoReceived: status === 'submitted-photo' || resolution.reviewPhotoReceived },
  }
  publish(reviewed)
  return reviewed
}

export function updateDemoRedelivery(redeliveryStatus: RedeliveryStatus, view = read(), publish = save): OrderView {
  if (view.resolution?.option.id !== 'delivery' && !view.resolution?.redeliveryStatus) return view
  const resolution = view.resolution
  const delayPoints = redeliveryStatus === 'delayed' && !resolution.redeliveryBonus
    ? Math.min(resolution.delayPoints ?? 200, orderCompensationRoom(resolution, view.order, readRestaurant().settings).bonus)
    : resolution.delayPoints
  const updated = { ...view, resolution: { ...resolution, redeliveryStatus, updatedAt: new Date().toISOString(), delayPoints,
    redeliveryBonus: (redeliveryStatus === 'delayed' && (delayPoints ?? 0) > 0) || resolution.redeliveryBonus } }
  publish(updated)
  return updated
}

function claimDemoRedeliveryBonus(): Resolution | undefined {
  const view = read()
  const resolution = view.resolution
  if (!resolution || resolution.refundReceived) return
  if (resolution.replacementBonusPaid !== undefined || (resolution.option.id === 'bonus' && resolution.redeliveryBonus)) return resolution
  if ((resolution.combined?.deliveryCanSwitchToBonus ?? resolution.permitted?.bonus) === false || !['waiting', 'delayed'].includes(resolution.redeliveryStatus ?? '')) return
  const delayed = resolution.redeliveryStatus === 'delayed'
  const points = Math.min(delayed ? resolution.redeliveryMealPoints ?? 200 : 200, orderCompensationRoom(resolution, view.order, view.settings ?? initialSettings).bonus)
  if (!points) return
  const combined = resolution.combined
  const updated: Resolution = {
    ...resolution, replacementBonusPaid: points, redeliveryStatus: undefined,
    combined: combined && { ...combined, bonusPoints: combined.bonusPoints + points, deliveryLines: [], compensations: [
      ...completedCompensations(resolution), { type: 'bonus', amount: points, positions: redeliveryItems(resolution), insteadOfDelivery: true },
    ], summary: [
      ...combined.summary.filter(value => !value.endsWith(' — довоз')), 'Вместо довоза — ' + points + ' баллов',
    ] },
    option: {
      id: 'bonus',
      title: points + ' баллов вместо довоза',
      detail: 'Можно использовать при следующем заказе.',
      result: 'Отменили довоз и начислили ' + points + ' баллов вместо него.' +
        (delayed && resolution.redeliveryBonus ? ' Ранее начисленные баллы за ожидание сохранились.' : ''),
    },
  }
  if (resolution.option.id === 'review') updated.option = resolution.option
  if (combined) updated.redeliveryMealPoints = 0
  save({ ...view, resolution: updated })
  return updated
}

const delivery: Option = {
  id: 'delivery',
  title: 'Бесплатный довоз',
  detail: 'За 25–35 минут на адрес заказа.',
  result: 'Привезём выбранные позиции за 25–35 минут на адрес заказа.',
}

function decision(report: Report, view = read(), allowCombined = true) {
  const settings = view.settings ?? initialSettings
  const complaintReasons = report.reasons.filter(id => id !== 'late')
  const applicable = complaintReasons.length ? complaintReasons : report.reasons
  const rules = applicable.map(id => settings.rules[id])
  const affected = report.wholeOrder
    ? view.order.items.map(item => ({ reason: 'wrong' as const, itemId: item.id, quantity: item.quantity }))
    : [...report.lines.reduce((items, line) => {
      const previous = items.get(line.itemId)
      if (!previous || previous.quantity < line.quantity) items.set(line.itemId, line)
      return items
    }, new Map<string, Report['lines'][number]>()).values()]
  const points = !complaintReasons.length ? settings.latenessPoints
    : affected.length ? missingItemsPoints(view.order, affected, settings.bonusMultiplier, settings.bonusPercent, settings.sauceBonusPerPair)
      : settings.reviewPoints
  const refundAmount = refundForPositions(view.order, affected, settings.refundPercent, settings.sauceRefundPerPair)
  const timing = checkDeliveryTiming(view.order.deliveryTimeline)
  const otherOrders = demoPoints.filter(point => point.id !== view.pointId).map(point => read({ ...readRestaurant(), demoPointId: point.id }))
  const recentResolutions = [...readArchive(), ...otherOrders].flatMap(item => {
    const outcome = item.resolution
    return outcome?.acceptedAt && Date.now() - Date.parse(outcome.acceptedAt) <= 30 * 86400000 ? [outcome] : []
  })
  const archiveRefunds = recentResolutions.reduce((sum, outcome) => sum + (outcome.refundReceived ? outcome.refundAmount ?? 0 : 0), 0)
  const archivePoints = recentResolutions.reduce((sum, outcome) => sum + awardedPoints(outcome), 0)
  const latenessPoints = report.reasons.includes('late') && settings.rules.late.bonus && view.loyalty !== false ? settings.latenessPoints : 0
  const withinLimit = points + (complaintReasons.length ? latenessPoints : 0) <= settings.orderLimit &&
    archivePoints + points + (complaintReasons.length ? latenessPoints : 0) <= settings.guestLimit
  const bonusCapacity = Math.min(settings.orderLimit, settings.guestLimit - archivePoints)
  const paidTotal = view.order.items.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const refundCapacity = Math.min(paidTotal, settings.refundOrderLimit, settings.refundGuestLimit - archiveRefunds)
  const timingNeedsReview = complaintReasons.includes('cold') &&
    (timing.lateByMinutes === null || timing.lateByMinutes < settings.minColdDelayMinutes)
  const networkRisk = demoNetworkScenarios[readRestaurant().demoNetworkScenario]
  const riskReview = needsRiskReview(networkRisk)
  const canAutomate = !riskReview && !report.needsReview && !timingNeedsReview && rules.every(rule => rule.handling === 'automatic')
  const permitted = {
    bonus: view.loyalty !== false && rules.every(rule => rule.bonus) && points > 0,
    refund: rules.every(rule => rule.refund),
    delivery: rules.every(rule => rule.delivery),
    callback: rules.every(rule => rule.callback) ||
      (!canAutomate && affected.length > 1 && rules.some(rule => rule.callback)),
    requestPhoto: applicable.some(id => settings.rules[id].photo === 'optional') &&
      !restaurantPhotoInstruction(applicable, settings) && !report.photos.length,
  }
  const callback: Option = { ...review, detail: guestWaitText(settings, 'callback'), result: guestWaitText(settings, 'callback') }
  const pending: Option = { ...reviewOffers, detail: guestWaitText(settings, 'offers'), result: guestWaitText(settings, 'offers') }
  const bonus: Option = !complaintReasons.length ? {
    ...latenessBonus, title: points + ' баллов за опоздание', detail: 'Начислим ' + points + ' баллов на следующий заказ.',
    result: 'Начислили ' + points + ' баллов за опоздание.',
  } : { id: 'bonus', amount: points, title: points + ' баллов', detail: 'Начислим сразу. 1 балл = 1 ₽ при следующем заказе.', result: 'Начислили ' + points + ' баллов на следующий заказ.' }
  const options: Option[] = []
  if (canAutomate && permitted.bonus && withinLimit) options.push(bonus)
  if (canAutomate && permitted.refund && refundAmount > 0 && refundAmount <= refundCapacity) options.push(refundOption(refundAmount))
  if (canAutomate && permitted.delivery && (affected.length || report.wholeOrder)) options.push(applicable.includes('wrong')
    ? { ...delivery, title: report.wholeOrder ? 'Привезти мой заказ' : 'Привезти правильное блюдо' } : delivery)
  const canOfferCompensation = permitted.bonus || permitted.refund || permitted.delivery
  const overAutomaticLimit = (permitted.bonus && !withinLimit) || (permitted.refund && refundAmount > refundCapacity)
  if (riskReview || overAutomaticLimit || (!options.length && !permitted.callback && canOfferCompensation) ||
      (!canAutomate && canOfferCompensation)) options.push(pending)
  if (permitted.callback) options.push(callback)
  const groups = allowCombined && !riskReview && !report.needsReview && !report.wholeOrder
    ? positionCompensationGroups(report, view) : []
  if (groups.length) {
    options.splice(0, options.length, {
      id: 'combined', title: 'Выберите решение',
      detail: 'Доступные решения зависят от причины обращения.', result: 'Решения подтверждены.', groups,
    })
  }
  return { options, points, permitted, timing, networkRisk, refundAmount, bonusCapacity, refundCapacity, latenessPoints: withinLimit && !riskReview ? latenessPoints : 0,
    detail: riskReview ? 'Правило направляет обращение на ручную проверку.' : timingNeedsReview ? 'Нужна ручная проверка. Фактическое опоздание меньше порога или время доставки неизвестно.'
      : !withinLimit ? 'Автоматические баллы недоступны из-за лимита.' : canAutomate ? 'Правило разрешает автоматическое решение.' : 'Для этой причины нужна проверка рестораном.' }
}
function positionCompensationGroups(report: Report, view: OrderView): NonNullable<Option['groups']> {
  const clusters = report.reasons.map(reason => [reason])
  for (const { itemId } of report.lines) {
    const connected = clusters.filter(reasons => report.lines.some(line => line.itemId === itemId && reasons.includes(line.reason)))
    if (connected.length < 2) continue
    connected[0].push(...connected.slice(1).flat())
    for (const cluster of connected.slice(1)) clusters.splice(clusters.indexOf(cluster), 1)
  }
  if (clusters.length < 2) return []

  const groups: NonNullable<Option['groups']> = []
  for (const reasons of clusters) {
    const lines = report.lines.filter(line => reasons.includes(line.reason))
    const { options, permitted } = decision({ ...report, reasons, lines }, view, false)
    const compensation: NonNullable<Option['groups']>[number]['options'] = options.flatMap(({ id, title, detail, amount }) => {
      if (id === 'bonus' || id === 'refund' || id === 'delivery' || id === 'review' || id === 'review-offers' || id === 'review-bonus') {
        return [{ id, title, detail, amount }]
      }
      return []
    })
    if (!compensation.length) {
      compensation.push({ id: 'review-offers', title: reviewOffers.title, detail: reviewOffers.detail })
    }
    const items = [...new Map(lines.map(line => {
      const item = view.order.items.find(item => item.id === line.itemId)
      return [line.itemId, (item?.name ?? line.itemId) + (line.quantity > 1 ? ' × ' + line.quantity : '')]
    })).values()].join(', ')
    groups.push({ reason: reasons[0], reasons, items: items || reasons.map(reasonLabel).join(', '), canRequestDelivery: permitted.delivery && lines.length > 0, options: compensation })
  }
  for (const group of groups) {
    const onlyMoney = group.options.every(option => isMonetaryChoice(option.id) && option.id === group.options[0].id)
    if (onlyMoney && groups.some(other => other !== group && other.options.some(option => isMonetaryChoice(option.id) && option.id !== group.options[0].id))) {
      group.options.push({ id: 'review-offers', title: 'На проверку', detail: guestWaitText(view.settings ?? initialSettings, 'offers') })
    }
  }
  for (const group of sharedReviewGroups(groups)) {
    if (!group.options.some(option => option.id === 'review-offers')) {
      group.options.push({ id: 'review-offers', title: reviewOffers.title, detail: guestWaitText(view.settings ?? initialSettings, 'offers') })
    }
  }
  return groups
}

function resolutionLines(lines: Report['lines'], view: OrderView): Resolution['lines'] {
  return lines.map(line => ({ reason: line.reason, item: view.order.items.find(item => item.id === line.itemId)?.name ?? line.itemId, quantity: line.quantity }))
}

function combineSelections(report: Report, view: OrderView, groups: NonNullable<Option['groups']>, selections: CompensationSelections | undefined, waitForDelivery: boolean) {
  const combined: NonNullable<Resolution['combined']> = { bonusPoints: 0, refundAmount: 0, deliveryLines: [], compensations: [], summary: [] }
  if (sharedReviewGroups(groups).some(group => !isGroupReview(selections?.[group.reason]))) return
  const selectedChoice = (group: (typeof groups)[number]) =>
    selections?.[group.reason] ?? (group.options.length === 1 ? group.options[0].id : undefined)
  const isPendingDelivery = (group: (typeof groups)[number]) => group.canRequestDelivery &&
    !group.options.some(option => option.id === 'delivery') && isGroupReview(selectedChoice(group))
  if (waitForDelivery && (!groups.some(group => selectedChoice(group) === 'delivery') ||
    !groups.some(isPendingDelivery))) return
  const pendingReasons: Report['reasons'] = []
  const requestedDelivery: string[] = []
  const requestedReasons: Report['reasons'] = []
  const eligibleDeliveryReasons: Report['reasons'] = []
  const reviewGroups: NonNullable<typeof combined.reviewGroups> = []
  let callbackRequested = false
  let deliveryPoints = 0
  let canReplaceDelivery = true
  for (const group of groups) {
    const choice = selectedChoice(group)
    if (!group.options.some(option => option.id === choice)) return
    const reasons = group.reasons ?? [group.reason]
    const lines = report.lines.filter(line => reasons.includes(line.reason))
    const amounts = decision({ ...report, reasons, lines }, view, false)
    const wantsDelivery = waitForDelivery && (choice === 'delivery' || isPendingDelivery(group))
    if (wantsDelivery || isGroupReview(choice)) {
      reviewGroups.push({ reasons, lines: resolutionLines(lines, view),
        permitted: { ...amounts.permitted, delivery: group.canRequestDelivery } })
    }
    if (wantsDelivery) {
      requestedDelivery.push(group.items)
      requestedReasons.push(...reasons)
      pendingReasons.push(...reasons)
      callbackRequested ||= choice === 'review'
      continue
    }
    if (choice === 'bonus') combined.bonusPoints += amounts.points
    else if (choice === 'refund') combined.refundAmount += amounts.refundAmount
    else if (choice === 'delivery') {
      deliveryPoints += amounts.points
      canReplaceDelivery &&= amounts.permitted.bonus
      combined.deliveryLines.push(...resolutionLines(lines, view))
    } else {
      pendingReasons.push(...reasons)
      if (group.canRequestDelivery) eligibleDeliveryReasons.push(...reasons)
      callbackRequested ||= choice === 'review'
      continue
    }
    if (choice === 'bonus' || choice === 'refund') {
      combined.compensations!.push({ type: choice, amount: choice === 'bonus' ? amounts.points : amounts.refundAmount, positions: group.items })
    }
    const label = choice === 'delivery' ? 'довоз' : choice === 'refund' ? amounts.refundAmount + ' ₽ к возврату' : 'начислили ' + amounts.points + ' баллов'
    combined.summary.push(group.items + ' — ' + label)
  }
  combined.deliveryCanSwitchToBonus = canReplaceDelivery
  const pendingLines = report.lines.filter(line => pendingReasons.includes(line.reason))
  const review = pendingReasons.length ? decision({ ...report, reasons: pendingReasons, lines: pendingLines }, view, false) : undefined
  if (review) {
    combined.reviewGroups = reviewGroups
    const paidTotal = view.order.items.reduce((sum, item) => sum + item.price * item.quantity, 0)
    combined.review = { reasons: pendingReasons, lines: resolutionLines(pendingLines, view),
      refundAmount: Math.min(review.refundAmount, Math.max(0, paidTotal - combined.refundAmount)) }
  }
  const deliveryReasons = requestedReasons.length ? requestedReasons : eligibleDeliveryReasons
  if (deliveryReasons.length) {
    const requestedLines = report.lines.filter(line => deliveryReasons.includes(line.reason))
    const deferred = decision({ ...report, reasons: deliveryReasons, lines: requestedLines }, view, false)
    const remainingReasons = pendingReasons.filter(reason => !deliveryReasons.includes(reason))
    let remaining: ReviewScope | undefined
    if (remainingReasons.length) {
      const remainingLines = report.lines.filter(line => remainingReasons.includes(line.reason))
      const evaluation = decision({ ...report, reasons: remainingReasons, lines: remainingLines }, view, false)
      remaining = { reasons: remainingReasons, lines: resolutionLines(remainingLines, view),
        refundAmount: Math.min(evaluation.refundAmount, combined.review?.refundAmount ?? evaluation.refundAmount),
        points: evaluation.points, permitted: evaluation.permitted }
    }
    combined.deliveryRequest = { lines: resolutionLines(requestedLines, view), points: deferred.points,
      canSwitchToBonus: deferred.permitted.bonus, remaining }
  }
  return { combined, deliveryPoints, canReplaceDelivery, review, callbackRequested, requestedDelivery }
}

function positionRuleSnapshot(report: Report, view: OrderView) {
  const itemGroups = new Map<string, Report['lines']>()
  for (const line of report.lines) itemGroups.set(line.itemId, [...(itemGroups.get(line.itemId) ?? []), line])
  const entries = [...itemGroups.values()].map(lines => ({ lines, reasons: [...new Set(lines.map(line => line.reason))] }))
  for (const reason of report.reasons) {
    if (!report.lines.some(line => line.reason === reason)) entries.push({ lines: [], reasons: [reason] })
  }
  return entries.map(({ reasons, lines }) => {
    const evaluated = decision({ ...report, reasons, lines }, view, false)
    return { reasons, lines: resolutionLines(lines, view), permitted: evaluated.permitted, points: evaluated.points, refundAmount: evaluated.refundAmount }
  })
}

function applyPositionDecisions(view: OrderView, decisions: PositionDecision[], settings: RestaurantSettings, manager: boolean) {
  const resolution = view.resolution!
  const positions = reviewPositions(resolution, view.order, settings)
  const room = orderCompensationRoom(resolution, view.order, settings, true)
  const error = validatePositionDecisions(decisions, positions, room)
  if (error) return { error }
  const bonus = decisions.reduce((sum, entry) => sum + (entry.choice === 'bonus' ? entry.amount ?? 0 : 0), 0)
  const refund = Math.round(decisions.reduce((sum, entry) => sum + (entry.choice === 'refund' ? entry.amount ?? 0 : 0), 0) * 100) / 100
  if (bonus > (resolution.policy?.operatorLimit ?? settings.operatorLimit) && !manager) {
    return { error: 'Сумма выше лимита администратора. Требуется управляющий.', needsManager: true }
  }

  const applied = positions.map(position => {
    const entry = decisions.find(decision => decision.id === position.id)!
    return { ...entry, note: entry.note?.trim() || undefined, positions: position.positions }
  })
  const deliveryDecisions = applied.filter(entry => entry.choice === 'delivery')
  const deliveryLines = positions.filter(position => deliveryDecisions.some(entry => entry.id === position.id)).flatMap(position => position.lines)
  const previous = resolution.combined
  const completed = completedCompensations(resolution)
  const newCompensations = applied.flatMap(entry => entry.choice === 'bonus' || entry.choice === 'refund'
    ? [{ type: entry.choice, amount: entry.amount!, positions: entry.positions, note: entry.note }] : [])
  const deliveredLines = [...(previous?.deliveredLines ?? []), ...(deliveryDecisions.length && resolution.redeliveryStatus === 'delivered'
    ? previous?.deliveryLines ?? resolution.lines : [])]
  const currentDelivery = deliveryDecisions.length && resolution.redeliveryStatus === 'delivered' ? []
    : previous?.deliveryLines ?? (resolution.redeliveryStatus ? resolution.lines : [])
  const refundTotal = Math.round(((resolution.refundReceived ? resolution.refundAmount ?? 0 : 0) + refund) * 100) / 100
  const next = {
    ...resolution, positionDecisions: [...(resolution.positionDecisions ?? []), ...applied],
    assignee: resolution.assignee ?? settings.operator, updatedAt: new Date().toISOString(),
    dueAt: undefined, waitText: undefined, requestedDelivery: undefined, offeredCompensations: undefined, needsManager: false,
    refundAmount: refundTotal || undefined, refundReceived: refundTotal > 0,
    redeliveryStatus: deliveryDecisions.length ? 'searching' as const : resolution.redeliveryStatus,
    redeliveryMealPoints: deliveryDecisions.length ? positions.filter(position =>
      deliveryDecisions.some(entry => entry.id === position.id)).reduce((sum, position) => sum + position.points, 0) : resolution.redeliveryMealPoints,
    reviewOutcome: {
      status: applied.every(entry => entry.choice === 'decline') ? 'declined' as const : 'approved' as const,
      message: 'Решение по обращению принято.',
    },
    combined: {
      ...previous,
      bonusPoints: (previous?.bonusPoints ?? completed.filter(entry => entry.type === 'bonus').reduce((sum, entry) => sum + entry.amount, 0)) + bonus,
      refundAmount: refundTotal, compensations: [...completed, ...newCompensations],
      deliveryLines: [...currentDelivery, ...deliveryLines], deliveredLines,
      deliveryCanSwitchToBonus: deliveryDecisions.length ? positions.filter(position =>
        deliveryDecisions.some(entry => entry.id === position.id)).every(position => position.canAwardPoints) : previous?.deliveryCanSwitchToBonus,
      deliveryRequest: undefined, review: undefined, reviewGroups: undefined,
      summary: previous?.summary ?? [],
    },
  }
  return { next }
}

function refundOption(amount: number): Option {
  return { id: 'refund', title: 'Вернуть ' + amount + ' ₽', detail: 'Вернём сумму на исходный способ оплаты.', result: 'Оформили возврат ' + amount + ' ₽ на исходный способ оплаты.' }
}

function applyReviewCompensation(view: OrderView, compensation: CompensationChoice, publish = save) {
  if (compensation !== 'refund') return updateDemoReview(compensation === 'bonus' ? 'approved' : 'delivery', undefined, view, publish)
  const resolution = view.resolution!
  const amount = reviewRefundAmount(resolution)!
  const combined = resolution.combined
  const total = (combined?.refundAmount ?? 0) + amount
  const option = refundOption(amount)
  const next: OrderView = { ...view, resolution: { ...resolution, option: resolution.redeliveryStatus ? delivery : option,
    refundAmount: total, refundReceived: true,
    combined: combined && { ...combined, refundAmount: total, deliveryRequest: undefined, summary: [...combined.summary, option.result],
      compensations: [...completedCompensations(resolution), { type: 'refund', amount, positions: positionNames(reviewLines(resolution), resolution.wholeOrder) }] },
    reviewOutcome: undefined, dueAt: undefined, waitText: undefined, requestedDelivery: undefined, needsManager: false, updatedAt: new Date().toISOString() } }
  publish(next)
  return next
}

function reportIssue(report: Report, view = read()) {
  const settings = view.settings ?? initialSettings
  if (report.orderContext && report.orderContext !== view.orderContext) return 'Заказ обновился. Проверьте данные и попробуйте ещё раз.'
  if (view.participating === false) return 'Эта версия заказа не участвует в пилоте.'
  if (settings.windowMinutes < 20) return 'Срок подачи обращения по этому заказу истёк.'
  const selected = report.reasons.map(id => reasons.find(reason => reason.id === id))
  if (!selected.length || selected.some(reason => !reason)) return 'Выберите хотя бы одну причину обращения.'
  if (report.reasons.some(id => id === 'late' || !settings.rules[id].enabled)) return 'Мы обновили список причин. Вернитесь назад и проверьте выбор.'
  if (new Set(report.reasons).size !== report.reasons.length || report.lines.some(line => !report.reasons.includes(line.reason) || report.wholeOrder)) return 'Проверьте причины и позиции обращения.'
  if ([report.comment, ...Object.values(report.reasonComments ?? {})].some(comment => typeof comment !== 'string' || comment.length > 500)) {
    return 'Сократите каждый комментарий до 500 символов.'
  }
  if (report.photos.length > 3) return 'Оставьте до трёх фотографий.'
  const missingComment = missingComplaintComment(report)
  if (missingComment) return missingComment.message
  const photoInstruction = restaurantPhotoInstruction(report.reasons, settings)
  if (photoInstruction && !report.photos.length) return photoInstruction
  if (report.wholeOrder && (!report.reasons.includes('wrong') || report.reasons.some(id => id !== 'wrong' && id !== 'other' && id !== 'late'))) {
    return 'Для перепутанного заказа целиком уберите причины по отдельным позициям.'
  }
  for (const reason of selected) {
    if (!reason) continue
    const lines = report.lines.filter(line => line.reason === reason.id)
    if (reason.id === 'late' || (reason.id === 'wrong' && report.wholeOrder)) continue
    if (!lines.length && reason.id !== 'other') return 'Выберите позицию для причины «' + reason.label + '» или уберите эту причину.'
    const seen = new Set<string>()
    for (const line of lines) {
      const item = view.order.items.find(candidate => candidate.id === line.itemId)
      if (!item || seen.has(item.id) || !isItemEligible(reason.id, item)) return 'Проверьте позиции для причины «' + reason.label + '».'
      if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > item.quantity) return 'Укажите количество не больше, чем было в заказе: ' + item.name + '.'
      seen.add(item.id)
      const conflict = report.lines.find(entry => entry.itemId === line.itemId && incompatible(line.reason, entry.reason))
      if (conflict) return 'Для позиции «' + item.name + '» выберите одну из причин: «' + reasonLabel(line.reason) + '» или «' + reasonLabel(conflict.reason) + '».'
    }
  }
}

function allowed(request: Request) {
  return request.headers.get('Authorization') === 'Bearer demo-order'
}
const expired = () => HttpResponse.json({ error: 'order_link_expired' }, { status: 410 })
const invalid = (detail: string) => HttpResponse.json({ error: 'invalid_report', detail }, { status: 400 })

function guestResolution(resolution?: Resolution) {
  if (!resolution) return
  const { networkRisk, callNote, missedCallCount, ...guestFields } = resolution
  return guestFields
}

export const handlers = [
  http.get(apiUrl + 'order', async ({ request }) => {
    await delay(260)
    if (!allowed(request)) return expired()
    const view = read()
    return HttpResponse.json({ ...view, resolution: guestResolution(view.resolution) })
  }),
  http.put(apiUrl + 'order/restart', async ({ request }) => {
    if (!allowed(request)) return expired()
    const { orderContext } = await request.json() as { orderContext?: string }
    const current = read()
    if (current.orderContext !== orderContext) return invalid('Заказ уже обновился. Попробуйте ещё раз.')
    return HttpResponse.json(resetDemo(current))
  }),
  http.put(apiUrl + 'rating', async ({ request }) => {
    if (!allowed(request)) return expired()
    if (!request.headers.get('Idempotency-Key')) return invalid('Отправьте оценку ещё раз.')
    const { orderContext, ...ratings } = await request.json() as Ratings & { orderContext?: string }
    await delay(260)
    const view = read()
    if (orderContext && orderContext !== view.orderContext) return invalid('Заказ обновился. Проверьте данные перед отправкой оценки.')
    save(markPilotOrder({ ...view, ratings }))
    return HttpResponse.json(ratings)
  }),
  http.post(apiUrl + 'options', async ({ request }) => {
    if (!allowed(request)) return expired()
    const report = await request.json() as Report
    await delay(260)
    const view = read()
    const issue = reportIssue(report, view)
    if (issue) return invalid(issue)
    const options = decision(report, view).options.map(option => ({ ...option, confirmationKey: JSON.stringify(option) }))
    return options.length ? HttpResponse.json(options) : invalid('Для выбранных позиций нет доступной компенсации. Измените выбор или свяжитесь с нами.')
  }),
  http.post(apiUrl + 'resolution', async ({ request }) => {
    if (!allowed(request)) return expired()
    const { report, optionId, selections, confirmationKey, waitForDelivery } = await request.json() as { report: Report; optionId: Option['id']; selections?: CompensationSelections; confirmationKey?: string; waitForDelivery?: boolean }
    await delay(360)
    const view = read()
    if (report.orderContext && report.orderContext !== view.orderContext) return invalid('Заказ обновился. Проверьте данные и попробуйте ещё раз.')
    if (view.resolution) return HttpResponse.json(guestResolution(view.resolution))
    const issue = reportIssue(report, view)
    if (issue) return invalid(issue)
    const evaluated = decision(report, view)
    const option = evaluated.options.find(entry => entry.id === optionId)
    if (!request.headers.get('Idempotency-Key') || !option || (confirmationKey && confirmationKey !== JSON.stringify(option))) {
      return HttpResponse.json({ detail: 'Мы обновили доступные решения. Проверьте детали обращения и продолжите.' }, { status: 409 })
    }
    const selection = option.groups && combineSelections(report, view, option.groups, selections, Boolean(waitForDelivery))
    if (option.groups && !selection) return invalid('Выберите доступное решение для каждой позиции.')
    if (waitForDelivery && !selection?.requestedDelivery.length) return invalid('Выберите позиции, для которых хотите запросить довоз.')
    const combined = selection?.combined
    if (combined?.bonusPoints && combined.refundAmount) return invalid('За один заказ выберите либо баллы, либо деньги.')
    if (combined && (combined.bonusPoints > Math.max(0, evaluated.bonusCapacity) || combined.refundAmount > Math.max(0, evaluated.refundCapacity))) {
      return invalid('Сумма выбранных компенсаций превышает автоматический лимит. Выберите другие варианты или измените обращение.')
    }
    const needsReview = Boolean(selection?.review) || option.id === 'review' || option.id === 'review-bonus' || option.id === 'review-offers'
    const preferred = selection ? selection.callbackRequested ? 'callback' : 'offers'
      : option.id === 'review-bonus' ? 'bonus' : option.id === 'review-offers' ? 'offers' : 'callback'
    const dispatch = option.id === 'delivery' || Boolean(combined?.deliveryLines.length)
    const { points } = evaluated
    const latenessPoints = option.id === 'refund' || combined?.refundAmount ? 0 : evaluated.latenessPoints
    const permitted = selection?.review ? { ...selection.review.permitted, delivery: selection.review.permitted.delivery || Boolean(combined?.deliveryRequest) }
      : selection ? { ...evaluated.permitted, bonus: selection.canReplaceDelivery } : evaluated.permitted
    const refundAmount = combined ? combined.refundAmount : evaluated.refundAmount
    const settings = view.settings ?? initialSettings
    const acceptedAt = new Date().toISOString()
    const resolution: Resolution = {
      number: '127',
      option: needsReview ? { ...option, id: 'review', title: selection?.requestedDelivery.length ? 'Жду решения по довозу' : combined ? 'Решения по позициям' : option.title }
        : dispatch ? { ...option, id: 'delivery' } : option,
      wholeOrder: report.wholeOrder,
      reasons: report.reasons,
      ...(needsReview && { positionRules: positionRuleSnapshot(report, view) }),
      pilotGroup: readRestaurant().pilotGroups[view.pointId ?? 'central'],
      refundAmount: combined ? refundAmount || undefined : permitted.refund ? refundAmount : undefined,
      refundReceived: option.id === 'refund' || Boolean(combined?.refundAmount), combined,
      requestedDelivery: selection?.requestedDelivery.length ? selection.requestedDelivery : undefined,
      originalLatenessBonus: latenessPoints > 0 && report.reasons.length > 1,
      latenessPoints, acceptedAt, updatedAt: acceptedAt, permitted, networkRisk: evaluated.networkRisk, comment: [report.comment, ...commentReasons.flatMap(id => {
        const description = report.reasons.includes(id) && report.reasonComments?.[id]?.trim()
        return description ? [reasonLabel(id) + ' — ' + description] : []
      })].filter(Boolean).join('\n'), photos: report.photos,
      policy: snapshotPolicy(settings),
      delayPoints: view.loyalty !== false ? settings.redeliveryDelayPoints : 0,
      ...(needsReview && {
        dueAt: new Date(Date.parse(acceptedAt) + responseMinutes(settings, preferred) * 60000).toISOString(),
        waitText: guestWaitText(settings, preferred),
      }),
      ...(needsReview && { reviewPreferences: { preferred, photoAttached: report.photos.length > 0, points: selection?.review?.points ?? points } }),
      ...(dispatch && { redeliveryStatus: 'searching' as const }),
      redeliveryMealPoints: selection ? selection.deliveryPoints : points,
      ...(report.reasons.includes('cold') && { deliveryTimingCheck: checkDeliveryTiming(view.order.deliveryTimeline) }),
      lines: resolutionLines(report.lines, view),
    }
    save(markPilotOrder({ ...view, resolution }))
    return HttpResponse.json(guestResolution(resolution))
  }),
  http.put(apiUrl + 'resolution/photo', async ({ request }) => {
    if (!allowed(request)) return expired()
    const { photo, orderContext } = await request.json() as { photo?: Report['photos'][number]; orderContext?: string }
    const view = read()
    if (orderContext && orderContext !== view.orderContext) return invalid('Заказ обновился. Проверьте данные и попробуйте ещё раз.')
    const resolution = view.resolution
    if (!resolution || resolution.option.id !== 'review' || !photo?.data.startsWith('data:image/')) {
      return invalid('Добавьте фото в формате JPEG, PNG или WebP.')
    }
    if (resolution.reviewOutcome?.status !== 'photo-requested') return HttpResponse.json(guestResolution(resolution))
    const withPhoto = { ...view, resolution: { ...resolution, photos: [...(resolution.photos ?? []), photo] } }
    const updated = updateDemoReview('submitted-photo', undefined, withPhoto)
    return HttpResponse.json(guestResolution(updated.resolution))
  }),
  http.put(apiUrl + 'resolution/clarification', async ({ request }) => {
    if (!allowed(request)) return expired()
    const { comment, photos, itemIds, orderContext } = await request.json() as { comment: string; photos: Report['photos']; itemIds: string[]; orderContext?: string }
    const view = read()
    if (orderContext && orderContext !== view.orderContext) return invalid('Заказ обновился. Проверьте данные и попробуйте ещё раз.')
    const current = view.resolution
    if (!current || !isRevisionRequest(current.reviewOutcome?.status)) return invalid('Уточнение уже получено или обращение обновилось.')
    const photoRequired = current.reviewOutcome?.status === 'revision-photo-requested'
    const newComment = comment.trim()
    if (photoRequired && !photos.length) return invalid('Прикрепите новое фото по нашему запросу.')
    if (!newComment && !photos.length && !itemIds.length) return invalid('Добавьте комментарий, фото или позицию заказа.')
    if (newComment.length > 500 || photos.length > 3 || photos.some(photo => !/^data:image\/(jpeg|png|webp);base64,/.test(photo.data))) {
      return invalid('Проверьте длину комментария и формат фото. К уточнению можно приложить до трёх фотографий.')
    }
    const items = view.order.items.filter(item => itemIds.includes(item.id))
    if (items.length !== itemIds.length || (itemIds.length && (current.lines.length || current.wholeOrder || !current.reasons?.includes('other')))) {
      return invalid('Указанные позиции нельзя добавить к этому обращению.')
    }
    const settings = { ...(view.settings ?? initialSettings), ...current.policy }
    const preferred = current.calledAt ? undefined : current.reviewPreferences?.preferred
    const updatedAt = new Date().toISOString()
    const resolution: Resolution = { ...current, updatedAt,
      lines: [...current.lines, ...items.map(item => ({ reason: 'other' as const, item: item.name, quantity: 1 }))],
      clarifications: newComment ? [...(current.clarifications ?? []), newComment] : current.clarifications,
      clarificationPhotos: [...(current.clarificationPhotos ?? []), ...photos].slice(-3),
      clarificationReceivedAt: updatedAt,
      reviewPhotoReceived: current.reviewPhotoReceived || photos.length > 0,
      reviewOutcome: undefined,
      dueAt: new Date(Date.parse(updatedAt) + responseMinutes(settings, preferred) * 60000).toISOString(),
      waitText: guestWaitText(settings, preferred),
    }
    save({ ...view, resolution })
    return HttpResponse.json(guestResolution(resolution))
  }),
  http.put(apiUrl + 'resolution/redelivery-bonus', async ({ request }) => {
    if (!allowed(request)) return expired()
    const { orderContext } = await request.json() as { orderContext?: string }
    const view = read()
    if (orderContext && orderContext !== view.orderContext) return invalid('Заказ обновился. Проверьте данные и попробуйте ещё раз.')
    const resolution = claimDemoRedeliveryBonus()
    return resolution ? HttpResponse.json(guestResolution(resolution)) : invalid('Предложение изменилось. Обновите статус обращения.')
  }),
  http.put(apiUrl + 'resolution/review-offer', async ({ request }) => {
    if (!allowed(request)) return expired()
    const { choice, orderContext } = await request.json() as { choice: 'bonus' | 'callback' | 'delivery' | 'refund'; orderContext?: string }
    if (!['bonus', 'callback', 'delivery', 'refund'].includes(choice)) return invalid('Выберите один из предложенных вариантов.')
    const view = read()
    if (orderContext && orderContext !== view.orderContext) return invalid('Заказ обновился. Проверьте данные и попробуйте ещё раз.')
    const resolution = view.resolution
    if (resolution?.option.id === 'refund' && choice === 'refund') return HttpResponse.json(guestResolution(resolution))
    if (!resolution || resolution.option.id !== 'review') return invalid('Предложение изменилось. Обновите статус обращения.')
    if (resolution.reviewOutcome?.status !== 'offers-ready') return HttpResponse.json(guestResolution(resolution))
    if (resolution.offeredCompensations && (choice === 'callback' || !resolution.offeredCompensations.includes(choice))) {
      return invalid('Этот вариант больше недоступен. Обновите статус обращения.')
    }
    const room = orderCompensationRoom(resolution, view.order, readRestaurant().settings)
    if ((choice === 'refund' && (reviewRefundAmount(resolution) ?? 0) > room.refund) ||
      (choice === 'bonus' && (resolution.reviewPreferences?.points ?? 200) > room.bonus)) {
      const updated = { ...resolution, reviewOutcome: undefined, offeredCompensations: undefined,
        waitText: 'Лимит изменился. Проверим сумму и предложим новое решение.' }
      save({ ...view, resolution: updated })
      return HttpResponse.json(guestResolution(updated))
    }
    if (choice === 'delivery') {
      if (!availableCompensations(resolution).includes('delivery')) return invalid('Довоз недоступен для этого обращения.')
      return HttpResponse.json(guestResolution(applyReviewCompensation(view, 'delivery').resolution))
    }
    if (choice === 'refund') {
      if (!availableCompensations(resolution, room).includes('refund') || !(reviewRefundAmount(resolution) ?? 0)) return invalid('Денежный возврат недоступен.')
      return HttpResponse.json(guestResolution(applyReviewCompensation(view, 'refund').resolution))
    }
    if (choice === 'bonus') {
      if (!availableCompensations(resolution, room).includes('bonus')) return invalid('Баллы недоступны для этого обращения.')
      return HttpResponse.json(guestResolution(applyReviewCompensation(view, 'bonus').resolution))
    }
    if (resolution.permitted?.callback === false) return invalid('Обратный звонок недоступен для этого обращения.')
    const settings = { ...(view.settings ?? initialSettings), ...resolution.policy }
    const currentTime = Date.now()
    const updated: Resolution = {
      ...resolution, option: review, reviewOutcome: undefined, calledAt: undefined, callNote: undefined, missedCallCount: undefined,
      dueAt: new Date(currentTime + settings.callbackMinutes * 60000).toISOString(),
      waitText: guestWaitText(settings, 'callback'), updatedAt: new Date(currentTime).toISOString(),
      reviewPreferences: { photoAttached: false, points: 200, ...resolution.reviewPreferences, preferred: 'callback' },
    }
    save({ ...view, resolution: updated })
    return HttpResponse.json(guestResolution(updated))
  }),
  http.get(apiUrl + 'restaurant', () => HttpResponse.json(overview())),
  http.post(apiUrl + 'restaurant/connect', async ({ request }) => {
    const { key } = await request.json() as { key: string }
    const cleaned = key?.trim().toLowerCase()
    if (cleaned !== 'demo' && cleaned !== 'demo-partial') return invalid('Ключ недействителен. Для демо введите demo.')
    const current = readRestaurant()
    const connection = cleaned === 'demo' ? 'connected' : 'partial'
    if (current.connection === connection) return HttpResponse.json(current)
    const imported = importedDemoPoints(connection)
    const demoPointId = imported.find(point => point.id === current.demoPointId)?.id ?? imported[0].id
    const state: RestaurantState = { ...current, connection, demoPointId, loyalty: true }
    if (state.pilotActive && !readyPilotGroups(state)) state.pilotActive = false
    try { saveRestaurant(state) }
    catch { return invalid('Браузер не смог сохранить подключение. Освободите место в локальных данных демо или проверьте настройки хранения.') }
    return HttpResponse.json(state)
  }),
  http.put(apiUrl + 'restaurant', async ({ request }) => {
    const incoming = await request.json() as RestaurantState
    const stored = readRestaurant()
    if (stored.connection === 'unconnected') return invalid('Сначала подключите точки тестовым API-ключом.')
    const state = { ...incoming, settings: normalizeSettings(incoming.settings), connection: stored.connection, smsConnected: stored.smsConnected,
      loyalty: true, defaultsVersion: 5, demoStartedAt: stored.demoStartedAt, sampleTimersStartedAt: stored.sampleTimersStartedAt,
      pilotStartedAt: incoming.pilotActive && !stored.pilotActive ? new Date().toISOString() : stored.pilotStartedAt }
    const { refundPercent, bonusPercent, orderLimit, guestLimit, refundOrderLimit, refundGuestLimit, sauceBonusPerPair, sauceRefundPerPair } = state.settings
    if ([...Object.values(refundPercent), ...Object.values(bonusPercent)].some(value => !Number.isInteger(value) || value < 0 || value > 100)) {
      return invalid('Для процента компенсации укажите целое число от 0 до 100.')
    }
    if (!Number.isInteger(sauceBonusPerPair) || sauceBonusPerPair < 0 || sauceBonusPerPair > 100000) return invalid('Укажите компенсацию за соусы и приборы от 0 до 100 000 баллов.')
    if (!Number.isInteger(sauceRefundPerPair) || sauceRefundPerPair < 0 || sauceRefundPerPair > 100000) return invalid('Укажите компенсацию за соусы и приборы от 0 до 100 000 ₽.')
    if ([orderLimit, guestLimit].some(value => !Number.isInteger(value) || value < 1 || value > 100000)) {
      return invalid('Укажите лимиты начисления от 1 до 100 000 баллов.')
    }
    if ([refundOrderLimit, refundGuestLimit].some(value => !Number.isInteger(value) || value < 1 || value > 100000)) {
      return invalid('Укажите лимиты возврата от 1 до 100 000 ₽.')
    }
    if (reasons.some(({ id }) => {
      const rule = state.settings.rules[id]
      return rule.enabled && ![rule.bonus, rule.refund, rule.delivery, rule.callback].some(Boolean)
    })) return invalid('Для каждой включённой причины выберите хотя бы одно решение.')
    if (state.pilotActive && !usableChannels(state).length && state.settings.channels.includes('sms')) {
      return invalid('SMS-провайдер не подключён. Подключите его в разделе «Оценка и каналы» или включите другой канал.')
    }
    if (state.pilotActive && (!usableChannels(state).length || !state.settings.operator.trim() ||
      !reasons.some(item => state.settings.rules[item.id].enabled) || !readyPilotGroups(state))) {
      return invalid('Для пилота нужны включённая причина, канал, ответственный и хотя бы по одной импортированной точке в пилоте и контроле.')
    }
    saveRestaurant(state)
    return HttpResponse.json(state)
  }),
  http.put(apiUrl + 'restaurant/sms', async ({ request }) => {
    const { key } = await request.json() as { key: string }
    if (key.trim() && key.trim() !== 'demo-sms') return invalid('SMS-провайдер не подключён. Проверьте ключ. Для демо введите demo-sms.')
    const state = { ...readRestaurant(), smsConnected: Boolean(key.trim()) }
    if (!usableChannels(state).length) state.pilotActive = false
    saveRestaurant(state)
    return HttpResponse.json(state)
  }),
  http.post(apiUrl + 'restaurant/test', async ({ request }) => {
    const { reason, itemId, quantity, delay, photo, wholeOrder, settings } = await request.json() as RuleTestInput
    const entry = reasons.find(item => item.id === reason)
    if (!entry) return invalid('Выберите причину.')
    const view = { ...read(), settings: normalizeSettings(settings) }
    if (reason === 'cold' && view.order.deliveryTimeline?.promisedBy) {
      const timeline = view.order.deliveryTimeline
      view.order = { ...view.order, deliveryTimeline: { ...timeline,
        deliveredAt: new Date(Date.parse(timeline.promisedBy!) + delay * 60000).toISOString(),
      } }
    }
    const report: Report = {
      reasons: [reason], lines: itemId && !wholeOrder ? [{ reason, itemId, quantity }] : [],
      photos: photo ? [{ name: 'Тестовое фото', data: '' }] : [], comment: 'Проверка', wholeOrder, needsReview: false,
    }
    const issue = reportIssue(report, { ...view, participating: true })
    return HttpResponse.json(issue ? { options: [], detail: issue, timing: checkDeliveryTiming(view.order.deliveryTimeline) } : decision(report, view))
  }),
  http.post(apiUrl + 'restaurant/clear-guest-history', () => {
    for (const point of demoPoints) localStorage.removeItem(currentOrderKey(point.id))
    localStorage.removeItem(archiveKey)
    localStorage.setItem(demoStorageKeys.reset, Date.now().toString())
    return HttpResponse.json(overview())
  }),
  http.post(apiUrl + 'restaurant/pilot-control', () => {
    const state = readRestaurant()
    const pointId = state.demoPointId
    if (!state.pilotActive || pilotPhase(state.pilotStartedAt) !== 'collecting' || state.pilotGroups[pointId] !== 'control' || !importedDemoPoints(state.connection).some(point => point.id === pointId)) {
      return invalid('Выберите импортированную контрольную точку в запущенном пилоте.')
    }
    const { order } = read(state)
    archiveOrder(markPilotOrder({ order, pointId }, state))
    return HttpResponse.json(overview())
  }),
  http.post(apiUrl + 'restaurant/reset-sample-cases', () => {
    saveRestaurant({ ...readRestaurant(), sampleTimersStartedAt: Date.now() })
    localStorage.removeItem(sampleEditsKey)
    return HttpResponse.json(overview())
  }),
  http.post(apiUrl + 'restaurant/restore-defaults', () => {
    for (const point of demoPoints) localStorage.removeItem(currentOrderKey(point.id))
    for (const key of [archiveKey, sampleEditsKey]) localStorage.removeItem(key)
    const demoStartedAt = Date.now()
    saveRestaurant({ ...defaultRestaurant, demoStartedAt })
    localStorage.setItem(demoStorageKeys.reset, String(demoStartedAt))
    return HttpResponse.json(overview())
  }),
  http.post(apiUrl + 'restaurant/action', async ({ request }) => {
    const { action, detail, manager, points, caseId, offers, compensation, refund, decisions } = await request.json() as { action: string; detail?: string; manager?: boolean; points?: number; refund?: number; decisions?: PositionDecision[]; caseId?: string; offers?: CompensationChoice[]; compensation?: CompensationChoice }
    const { current, archive, state } = overview()
    const view = !caseId || caseHandle(current) === caseId ? current : archive.find(item => caseHandle(item) === caseId)
    if (!view?.resolution) return invalid('Обращение больше не доступно. Выберите его заново в очереди.')
    if (caseId && !importedDemoPoints(state.connection).some(point => point.id === view.pointId)) return invalid('Точка заказа не подключена.')
    const archived = readArchive()
    const archiveIndex = view.synthetic ? -1 : archived.findIndex(item => caseHandle(item) === caseId)
    function publish(next: OrderView) {
      if (next.synthetic) {
        localStorage.setItem(sampleEditsKey, JSON.stringify({ ...readSampleEdits(), [next.resolution!.number]: next.resolution }))
      } else if (archiveIndex !== -1) {
        archived[archiveIndex] = next
        localStorage.setItem(archiveKey, JSON.stringify(archived))
      } else save(next)
    }
    const resolution = view.resolution
    const settings = { ...readRestaurant().settings, ...resolution.policy }
    if (action === 'resolve-positions') {
      if (!Array.isArray(decisions) || decisions.some(decision => !decision || typeof decision.id !== 'string')) return invalid('Выберите решения по позициям.')
      const mayDeclineWithoutCalling = manager && resolution.networkRisk?.confirmedAbuse && decisions.every(decision => decision.choice === 'decline')
      if (!needsRestaurantAction(resolution) || (resolution.needsManager && !manager) || (callRequired(resolution) && !mayDeclineWithoutCalling)) {
        return invalid('Сначала завершите необходимое действие по обращению.')
      }
      const result = applyPositionDecisions(view, decisions, state.settings, Boolean(manager))
      if (!result.next) {
        if (result.needsManager) publish({ ...view, resolution: { ...resolution, needsManager: true } })
        return invalid(result.error ?? 'Не удалось сохранить решение.')
      }
      publish({ ...view, resolution: result.next })
      return HttpResponse.json(overview())
    }
    const room = orderCompensationRoom(resolution, view.order, state.settings)
    const allowedOffers = availableCompensations(resolution, room)
    const issuesBonus = action === 'approved' || compensation === 'bonus' || (action === 'offers-ready' && (Array.isArray(offers) ? offers : allowedOffers).includes('bonus'))
    const issuesRefund = compensation === 'refund' || (action === 'offers-ready' && (Array.isArray(offers) ? offers : allowedOffers).includes('refund'))
    if (compensation && (!['called', 'compensate'].includes(action) || !allowedOffers.includes(compensation))) {
      return invalid('Выберите доступную компенсацию в пределах лимита на заказ.')
    }
    if (issuesBonus && (!allowedOffers.includes('bonus') || (points !== undefined && (!Number.isInteger(points) || points < 1 || points > room.bonus)))) {
      return invalid('Укажите целое количество баллов в пределах лимита на заказ: до ' + room.bonus + '.')
    }
    if (issuesRefund && (!allowedOffers.includes('refund') || (refund !== undefined && (!Number.isFinite(refund) || refund <= 0 ||
      Math.abs(refund * 100 - Math.round(refund * 100)) > 0.000001 || refund > room.refund)))) {
      return invalid('Укажите сумму возврата в пределах лимита на заказ: до ' + room.refund + ' ₽.')
    }
    const bonusAmount = points ?? Math.min(resolution.reviewPreferences?.points ?? 200, room.bonus)
    const refundAmount = refund ?? Math.min(reviewRefundAmount(resolution) ?? 0, room.refund)
    if (issuesRefund && !refundAmount) return invalid('Укажите сумму возврата в рублях.')
    if (issuesBonus && bonusAmount > settings.operatorLimit && !manager) {
      publish({ ...view, resolution: { ...resolution, needsManager: true } })
      return invalid('Сумма выше лимита администратора. Требуется управляющий.')
    }
    const amounts = {
      reviewPreferences: issuesBonus ? { photoAttached: Boolean(resolution.photos?.length), preferred: 'offers' as const,
        ...resolution.reviewPreferences, points: bonusAmount } : resolution.reviewPreferences,
      refundAmount: issuesRefund && !resolution.combined?.review ? refundAmount : resolution.refundAmount,
      combined: issuesRefund && resolution.combined?.review
        ? { ...resolution.combined, review: { ...resolution.combined.review, refundAmount } } : resolution.combined,
    }
    if (action === 'sample-photo') {
      if (!view.synthetic || resolution.reviewOutcome?.status !== 'photo-requested') return invalid('Добавить тестовое фото можно только в демонстрационное обращение со статусом «Ждём фото».')
      const photo = demoEvidence(resolution.lines[0]?.item === 'Вок с курицей' ? 17 : 16)
      updateDemoReview('submitted-photo', undefined, { ...view, resolution: { ...resolution, photos: [photo] } }, publish)
    } else if (action === 'risk-decline') {
      if (!manager || !needsRestaurantAction(resolution) || !resolution.networkRisk?.confirmedAbuse) return invalid('Отказ без звонка доступен управляющему при подтверждённом нарушении.')
      if (!detail?.trim()) return invalid('Укажите подтверждённую причину отказа.')
      publish({ ...view, resolution: { ...resolution, assignee: resolution.assignee ?? settings.operator,
        updatedAt: new Date().toISOString(), reviewOutcome: { status: 'declined', message: detail.trim() } } })
    } else if (action === 'called' || action === 'call-missed') {
      if (!needsRestaurantAction(resolution) || resolution.calledAt || (resolution.needsManager && !manager)) {
        return invalid('Звонок недоступен для этого обращения.')
      }
      if (action === 'called' && !detail?.trim()) return invalid('Коротко укажите, что удалось уточнить у гостя.')
      if (action === 'called' && detail!.trim().length > 500) return invalid('Сократите итог звонка до 500 символов.')
      const required = callRequired(resolution)
      const currentTime = Date.now()
      const callUpdate = action === 'called' ? { calledAt: new Date(currentTime).toISOString(), callNote: detail!.trim() }
        : { missedCallCount: (resolution.missedCallCount ?? 0) + 1 }
      const afterCall = { ...view, resolution: { ...resolution, ...amounts, ...callUpdate,
        assignee: resolution.assignee ?? settings.operator, updatedAt: new Date(currentTime).toISOString(),
        ...(required && action === 'called' && {
          dueAt: new Date(currentTime + settings.replyMinutes * 60000).toISOString(), waitText: guestWaitText(settings),
          permitted: resolution.permitted && { ...resolution.permitted, callback: false },
        }),
      } }
      if (action === 'called' && compensation) applyReviewCompensation(afterCall, compensation, publish)
      else publish(afterCall)
    } else if (action === 'redelivery') {
      const current = resolution.redeliveryStatus ?? 'searching'
      const allowedStatuses = [redeliveryStatuses[current].next, current === 'searching' ? 'waiting' : undefined, current === 'on-way' ? 'delayed' : undefined]
      if ((!resolution.redeliveryStatus && resolution.option.id !== 'delivery') || !detail || !allowedStatuses.includes(detail as RedeliveryStatus)) return invalid('Такой переход недоступен.')
      updateDemoRedelivery(detail as RedeliveryStatus, view, publish)
    } else {
      if (!needsRestaurantAction(resolution)) return invalid('Обращение не требует решения ресторана.')
      if (!isRevisionRequest(action) && callRequired(resolution)) return invalid('Сначала позвоните гостю и зафиксируйте итог звонка.')
      if (action === 'compensate') {
        if (!resolution.clarificationReceivedAt || !compensation || (resolution.needsManager && !manager)) {
          return invalid('Прямая компенсация доступна после получения уточнения.')
        }
        applyReviewCompensation({ ...view, resolution: { ...resolution, ...amounts, assignee: resolution.assignee ?? settings.operator } }, compensation, publish)
        return HttpResponse.json(overview())
      }
      if (action === 'delivery') {
        if (!allowedOffers.includes('delivery') || (resolution.needsManager && !manager)) return invalid('Довоз недоступен для этого обращения.')
        applyReviewCompensation({ ...view, resolution: { ...resolution, assignee: resolution.assignee ?? settings.operator } }, 'delivery', publish)
        return HttpResponse.json(overview())
      }
      if (action === 'declined' && !detail?.trim()) return invalid('Укажите причину отказа для гостя.')
      if (isRevisionRequest(action) && (!detail?.trim() || detail.trim().length > 500)) return invalid('Укажите, что гостю нужно уточнить (до 500 символов).')
      if (action === 'revision-photo-requested' && !canRequestClarificationPhoto(resolution)) return invalid('Для этой причины нельзя требовать фото.')
      const selectedOffers = action === 'offers-ready' ? offers ?? allowedOffers : undefined
      if (selectedOffers && (!Array.isArray(selectedOffers) || !selectedOffers.length ||
        new Set(selectedOffers).size !== selectedOffers.length || selectedOffers.some(offer => !allowedOffers.includes(offer)))) {
        return invalid('Выберите один или несколько доступных вариантов компенсации.')
      }
      if (!['approved', 'declined', 'photo-requested', 'offers-ready', 'revision-requested', 'revision-photo-requested'].includes(action)) return invalid('Неизвестное действие.')
      const selected = { ...view, resolution: { ...resolution, ...amounts, assignee: resolution.assignee ?? settings.operator, offeredCompensations: selectedOffers } }
      if (updateDemoReview(action as ReviewStatus | 'delivery', detail, selected, publish) === selected) return invalid('Это действие недоступно для выбранного обращения.')
    }
    return HttpResponse.json(overview())
  }),
]

export async function demoFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    const request = new Request(input, init)
    const migrationNeeded = !localStorage.getItem(orderNumberMigrationKey)
    const invoke = () => {
      if (!localStorage.getItem(orderNumberMigrationKey)) migrateOrderNumbers()
      return getResponse(handlers, request)
    }
    const response = (request.method !== 'GET' || migrationNeeded) && navigator.locks
      ? await navigator.locks.request('ispra-vim-demo-write', invoke) : await invoke()
    return response ?? HttpResponse.json({ detail: 'Это действие недоступно в демо.' }, { status: 404 })
  } catch (issue) {
    if (issue && typeof issue === 'object' && 'name' in issue && issue.name === 'QuotaExceededError') {
      return HttpResponse.json({ detail: 'В браузере не хватило места для сохранения. Вернитесь к деталям и оставьте одно фото либо очистите ручные прогоны в кабинете управления.' }, { status: 507 })
    }
    console.error('Ошибка демо-API', issue)
    return HttpResponse.json({ detail: 'Демо не смогло обработать запрос. Измените параметры и повторите проверку.' }, { status: 500 })
  }
}
