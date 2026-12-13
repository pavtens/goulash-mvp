import { getResponse, delay, http, HttpResponse } from 'msw'
import { apiUrl, canRequestReviewPhoto, complaintCommentRequired, incompatible, reasonLabel, reasons, redeliveryStatuses, type Option, type OrderView, type Ratings, type RuleTestInput, type RedeliveryStatus, type Report, type Resolution, type ReviewStatus } from './api'
import { checkDeliveryTiming, missingItemsPoints } from './restaurant-rules'
import { callRequired, caseHandle, demoNetworkScenarios, demoPoints, demoStorageKeys, guestWaitText, importedDemoPoints, needsRestaurantAction, needsRiskReview, readyPilotGroups, responseMinutes, usableChannels, initialGroups, initialSettings, normalizeSettings, restaurantPhotoInstruction, type RestaurantSettings, type RestaurantState } from './restaurant-settings'
import { createDemoStatistics, demoEvidence } from './demo-statistics'

const initial: OrderView = {
  order: {
    number: '1048',
    restaurant: 'Ролл и Вок',
    items: [
      { id: 'roll', name: 'Филадельфия', quantity: 1, price: 490, kind: 'food' },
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
const sampleEditsKey = demoStorageKeys.sampleEdits
const defaultRestaurant: RestaurantState = {
  settings: initialSettings, connection: 'unconnected', loyalty: true, pilotGroups: initialGroups, pilotActive: false,
  demoPointId: 'central', demoDelayMinutes: 0, smsConnected: false, demoNetworkScenario: 'normal',
}
function readRestaurant(): RestaurantState {
  const raw = localStorage.getItem(demoStorageKeys.restaurant)
  if (!raw) return defaultRestaurant
  try {
    const stored = JSON.parse(raw) as RestaurantState
    return {
      settings: normalizeSettings(stored.settings ?? initialSettings),
      connection: stored.connection === 'connected' || stored.connection === 'partial' ? stored.connection : 'unconnected', loyalty: true,
      pilotActive: Boolean(stored.pilotActive), pilotGroups: { ...initialGroups, ...stored.pilotGroups },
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
  return JSON.parse(localStorage.getItem(archiveKey) ?? '[]')
}
function readSampleEdits(): Record<string, Resolution> {
  return JSON.parse(localStorage.getItem(sampleEditsKey) ?? '{}')
}
function overview() {
  const state = readRestaurant()
  const fixtures = createDemoStatistics(initial.order)
  const otherOrders = demoPoints.filter(point => point.id !== state.demoPointId)
    .map(point => read({ ...state, demoPointId: point.id })).filter(view => view.resolution)
  const edited = readSampleEdits()
  const samples = fixtures.archive.map(view => {
    const base = view.resolution!
    const changes = edited[base.number]
    return changes ? { ...view, resolution: { ...changes, lines: base.lines, comment: base.comment,
      photos: base.photos ?? (changes.reviewPhotoReceived ? [demoEvidence(base.lines[0]?.item === 'Вок с курицей' ? 17 : 16)] : changes.photos),
    } } : view
  })
  return { state, current: read(state), archive: [...otherOrders, ...readArchive(), ...samples], pilot: fixtures.pilot }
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
  title: 'Посмотреть варианты компенсации',
  detail: 'Покажем доступные варианты в статусе заказа в течение 10 минут.',
  result: 'Проверим обращение. В течение 10 минут здесь появятся варианты компенсации.',
}

function read(state = readRestaurant()): OrderView {
  const saved = localStorage.getItem(currentOrderKey(state.demoPointId))
  const stored = saved ? JSON.parse(saved) as OrderView : initial
  const point = demoPoints.find(point => point.id === state.demoPointId) ?? demoPoints[0]
  const timeline = stored.resolution ? stored.order.deliveryTimeline : initial.order.deliveryTimeline
  const deliveryTimeline = timeline?.promisedBy && state.demoDelayMinutes > 0 && !stored.resolution
    ? { ...timeline, deliveredAt: new Date(Date.parse(timeline.promisedBy) + state.demoDelayMinutes * 60000).toISOString() }
    : timeline
  const view = {
    ...stored,
    order: { ...stored.order, number: point.number, restaurant: state.settings.brand, deliveryTimeline },
    pointId: point.id,
    settings: state.settings,
    loyalty: state.loyalty,
    smsReady: state.smsConnected,
    participating: !state.pilotActive || (state.pilotGroups[point.id] === 'pilot' && importedDemoPoints(state.connection).some(imported => imported.id === point.id)),
  }
  if (view.resolution?.option.id === 'review' && !view.resolution.reviewPreferences) view.resolution.option = review
  if (view.resolution?.redeliveryStatus === 'delayed') view.resolution.redeliveryBonus = true
  return view
}

function save(view: OrderView) {
  localStorage.setItem(currentOrderKey(view.pointId), JSON.stringify(view))
}

export function resetDemo() {
  const current = read()
  if (current.resolution) {
    localStorage.setItem(archiveKey, JSON.stringify([{ ...current, resolution: { ...current.resolution, photos: undefined } }, ...readArchive()].slice(0, 30)))
  }
  localStorage.removeItem(currentOrderKey())
}

export function restoreDemo(view: OrderView) {
  const previous = read().resolution
  const resolution = view.resolution
  save({ ...view, resolution: resolution && { ...resolution,
    networkRisk: resolution.acceptedAt === previous?.acceptedAt ? previous?.networkRisk : resolution.networkRisk,
    callNote: resolution.acceptedAt === previous?.acceptedAt ? previous?.callNote : resolution.callNote,
    missedCallCount: resolution.acceptedAt === previous?.acceptedAt ? previous?.missedCallCount : resolution.missedCallCount,
  } })
}

const reviewMessages = {
  'photo-requested': 'Чтобы разобраться в этой ситуации, нам понадобится фотография. Пожалуйста, прикрепите фото блюда или упаковки. Как только получим его, продолжим проверку и вернёмся с ответом.',
  declined: 'По данным сборки и доставки нам не удалось подтвердить проблему.',
  'offers-ready': 'Подготовили варианты по вашему обращению. Выберите, что вам удобнее.',
}

export function updateDemoReview(status: ReviewStatus | 'submitted-photo' | 'delivery', detail?: string, view = read(), publish = save): OrderView {
  const resolution = view.resolution
  if (resolution?.option.id !== 'review') return view
  if (status !== 'submitted-photo' && callRequired(resolution)) return view
  if (status === 'photo-requested' && !canRequestReviewPhoto(resolution)) return view
  if (status === 'approved' && resolution.permitted?.bonus === false) return view
  if (status === 'offers-ready' && resolution.permitted?.bonus === false && !resolution.permitted.callback && !resolution.permitted.delivery && !resolution.permitted.refund) return view
  if (status === 'delivery' && resolution.permitted?.delivery === false) return view
  if (status === 'delivery') {
    const updated: OrderView = {
      ...view,
      resolution: { ...resolution, option: delivery, reviewOutcome: undefined, redeliveryStatus: 'searching', updatedAt: new Date().toISOString() },
    }
    publish(updated)
    return updated
  }
  const points = resolution.reviewPreferences?.points ?? 200
  const approvedMessage = resolution.reviewPreferences?.preferred === 'delivery'
    ? 'Сейчас довоз недоступен. Начислили ' + points + ' баллов, чтобы компенсировать проблему.'
    : 'Рассмотрели обращение и начислили ' + points + ' баллов. Их можно использовать при следующем заказе.'
  const reviewOutcome = status === 'submitted-photo' ? undefined
    : { status, message: status === 'approved' ? approvedMessage : detail || reviewMessages[status] }
  const reviewed: OrderView = {
    ...view,
    resolution: { ...resolution, reviewOutcome, updatedAt: new Date().toISOString(), needsManager: false, reviewPhotoReceived: status === 'submitted-photo' || resolution.reviewPhotoReceived },
  }
  publish(reviewed)
  return reviewed
}

export function updateDemoRedelivery(redeliveryStatus: RedeliveryStatus, view = read(), publish = save): OrderView {
  if (view.resolution?.option.id !== 'delivery') return view
  const updated = { ...view, resolution: { ...view.resolution, redeliveryStatus, updatedAt: new Date().toISOString(), redeliveryBonus: (redeliveryStatus === 'delayed' && (view.resolution.delayPoints ?? 200) > 0) || view.resolution.redeliveryBonus } }
  publish(updated)
  return updated
}

function claimDemoRedeliveryBonus(): Resolution | undefined {
  const view = read()
  const resolution = view.resolution
  if (!resolution) return
  if (resolution.option.id === 'bonus' && resolution.redeliveryBonus) return resolution
  if (resolution.option.id !== 'delivery' || resolution.permitted?.bonus === false || !['waiting', 'delayed'].includes(resolution.redeliveryStatus ?? '')) return
  const delayed = resolution.redeliveryStatus === 'delayed'
  const points = delayed ? resolution.redeliveryMealPoints ?? 200 : 200
  const updated: Resolution = {
    ...resolution, redeliveryBonus: true, redeliveryStatus: undefined,
    option: {
      id: 'bonus',
      title: points + ' баллов вместо довоза',
      detail: 'Можно использовать при следующем заказе.',
      result: 'Отменили довоз и начислили ' + points + ' баллов вместо него.' +
        (delayed && resolution.redeliveryBonus ? ' Ранее начисленные баллы за ожидание сохранились.' : ''),
    },
  }
  save({ ...view, resolution: updated })
  return updated
}

const delivery: Option = {
  id: 'delivery',
  title: 'Бесплатный довоз',
  detail: 'За 25–35 минут на адрес заказа.',
  result: 'Привезём выбранные позиции за 25–35 минут на адрес заказа.',
}

function affectedPoints(report: Report, settings: RestaurantSettings) {
  const lines = report.wholeOrder
    ? initial.order.items.map(item => ({ reason: 'wrong' as const, itemId: item.id, quantity: item.quantity }))
    : report.lines.filter(line => line.reason === 'wrong' || line.reason === 'missing-food' || line.reason === 'missing-extra')
  return missingItemsPoints(initial.order, lines, settings.pointsPerPair, settings.bonusMultiplier)
}

function decision(report: Report, view = read()) {
  const settings = view.settings ?? initialSettings
  const complaintReasons = report.reasons.filter(id => id !== 'late')
  const applicable = complaintReasons.length ? complaintReasons : report.reasons
  const rules = applicable.map(id => settings.rules[id])
  const points = !complaintReasons.length ? settings.latenessPoints : affectedPoints(report, settings) || settings.reviewPoints
  const orderTotal = view.order.items.reduce((sum, item) => sum + item.price * item.quantity, 0)
  const refundAmount = report.wholeOrder ? orderTotal
    : report.lines.length ? report.lines.reduce((sum, line) => sum + line.quantity * (view.order.items.find(item => item.id === line.itemId)?.price ?? 0), 0)
      : complaintReasons.includes('other') ? Math.min(orderTotal, settings.reviewPoints) : 0
  const timing = checkDeliveryTiming(view.order.deliveryTimeline)
  const archivePoints = readArchive().reduce((sum, item) => {
    const outcome = item.resolution
    if (!outcome?.acceptedAt || Date.now() - Date.parse(outcome.acceptedAt) > 30 * 86400000) return sum
    const paid = outcome.option.id === 'bonus' || outcome.reviewOutcome?.status === 'approved'
    return sum + (paid ? outcome.reviewPreferences?.points ?? outcome.redeliveryMealPoints ?? 0 : 0)
      + (outcome.originalLatenessBonus ? outcome.latenessPoints ?? 200 : 0)
      + (outcome.redeliveryBonus ? outcome.delayPoints ?? 200 : 0)
  }, 0)
  const latenessPoints = report.reasons.includes('late') && settings.rules.late.bonus && view.loyalty !== false ? settings.latenessPoints : 0
  const withinLimit = points + (complaintReasons.length ? latenessPoints : 0) <= settings.orderLimit &&
    archivePoints + points + (complaintReasons.length ? latenessPoints : 0) <= settings.guestLimit
  const timingNeedsReview = complaintReasons.includes('cold') &&
    (timing.lateByMinutes === null || timing.lateByMinutes < settings.minColdDelayMinutes)
  const networkRisk = demoNetworkScenarios[readRestaurant().demoNetworkScenario]
  const riskReview = needsRiskReview(networkRisk)
  const canAutomate = !riskReview && !report.needsReview && !timingNeedsReview && rules.every(rule => rule.handling === 'automatic')
  const permitted = {
    bonus: view.loyalty !== false && rules.every(rule => rule.bonus) && points > 0,
    refund: rules.every(rule => rule.refund) && refundAmount > 0,
    delivery: rules.every(rule => rule.delivery),
    callback: rules.every(rule => rule.callback),
    requestPhoto: applicable.some(id => settings.rules[id].photo === 'optional') &&
      !restaurantPhotoInstruction(applicable, settings) && !report.photos.length,
  }
  const callback: Option = { ...review, detail: guestWaitText(settings, 'callback'), result: guestWaitText(settings, 'callback') }
  const pending: Option = { ...reviewOffers, detail: guestWaitText(settings, 'offers'), result: guestWaitText(settings, 'offers') }
  const bonus: Option = !complaintReasons.length ? {
    ...latenessBonus, title: points + ' баллов за опоздание', detail: 'Начислим ' + points + ' баллов на следующий заказ.',
    result: 'Начислили ' + points + ' баллов за опоздание.',
  } : { id: 'bonus', title: points + ' баллов', detail: 'Начислим сразу. 1 балл = 1 ₽ при следующем заказе.', result: 'Начислили ' + points + ' баллов на следующий заказ.' }
  const options: Option[] = []
  if (canAutomate && permitted.bonus && withinLimit) options.push(bonus)
  if (canAutomate && permitted.refund) options.push(refundOption(refundAmount))
  if (canAutomate && permitted.delivery) options.push(delivery)
  const wrong = applicable.includes('wrong')
  if (!riskReview && !canAutomate && wrong && permitted.delivery) options.push({
    id: 'review-delivery', title: report.wholeOrder ? 'Привезти мой заказ' : 'Привезти правильное блюдо',
    detail: 'Передадим довоз в службу доставки. Ожидаемые сроки появятся в статусе заказа.', result: 'Подбираем курьера для довоза.',
  })
  if (!riskReview && !canAutomate && wrong && permitted.bonus) options.push({
    id: 'review-bonus', title: 'Получить ' + points + ' баллов', detail: 'Начислим после подтверждения рестораном.', result: guestWaitText(settings, 'bonus'),
  })
  const canOfferCompensation = permitted.bonus || permitted.refund || permitted.delivery
  if (riskReview || (!options.length && !permitted.callback) || (!canAutomate && canOfferCompensation && (!wrong || permitted.refund))) options.push(pending)
  if (permitted.callback) options.push(callback)
  return { options, points, permitted, timing, networkRisk, refundAmount, latenessPoints: withinLimit && !riskReview ? latenessPoints : 0,
    detail: riskReview ? 'Правило направляет обращение на ручную проверку.' : timingNeedsReview ? 'Нужна ручная проверка. Фактическое опоздание меньше порога или время доставки неизвестно.'
      : !withinLimit ? 'Автоматические баллы недоступны из-за лимита.' : canAutomate ? 'Правило разрешает автоматическое решение.' : 'Для этой причины нужна проверка рестораном.' }
}
function refundOption(amount: number): Option {
  return { id: 'refund', title: 'Вернуть ' + amount + ' ₽', detail: 'Вернём сумму на исходный способ оплаты.', result: 'Оформили возврат ' + amount + ' ₽ на исходный способ оплаты.' }
}

function reportIssue(report: Report, view = read()) {
  const settings = view.settings ?? initialSettings
  if (view.participating === false) return 'Эта версия заказа не участвует в пилоте.'
  if (settings.windowMinutes < 20) return 'Срок подачи обращения по этому заказу истёк.'
  const selected = report.reasons.map(id => reasons.find(reason => reason.id === id))
  if (!selected.length || selected.some(reason => !reason)) return 'Выберите хотя бы одну причину обращения.'
  if (report.reasons.some(id => !settings.rules[id].enabled)) return 'Ресторан изменил список причин. Вернитесь назад и проверьте выбор.'
  if (report.comment.length > 500) return 'Сократите описание до 500 символов.'
  if (report.photos.length > 3) return 'Оставьте до трёх фотографий.'
  if (!report.comment.trim()) {
    const instruction = complaintCommentRequired(report.reasons)
    if (instruction) return instruction
  }
  const photoInstruction = restaurantPhotoInstruction(report.reasons, settings)
  if (photoInstruction && !report.photos.length) return photoInstruction
  if (report.wholeOrder && report.reasons.some(id => id !== 'wrong' && id !== 'other' && id !== 'late')) {
    return 'Для перепутанного заказа целиком уберите причины по отдельным позициям.'
  }
  for (const reason of selected) {
    if (!reason) continue
    const lines = report.lines.filter(line => line.reason === reason.id)
    if (reason.id === 'other' || reason.id === 'late' || (reason.id === 'wrong' && report.wholeOrder)) continue
    if (!lines.length) return 'Выберите позицию для причины «' + reason.label + '» или уберите эту причину.'
    const seen = new Set<string>()
    for (const line of lines) {
      const item = initial.order.items.find(candidate => candidate.id === line.itemId)
      if (!item || seen.has(item.id) || (reason.kind !== 'any' && item.kind !== reason.kind)) return 'Проверьте позиции для причины «' + reason.label + '».'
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
  http.put(apiUrl + 'rating', async ({ request }) => {
    if (!allowed(request)) return expired()
    if (!request.headers.get('Idempotency-Key')) return invalid('Отправьте оценку ещё раз.')
    const ratings = await request.json() as Ratings
    await delay(260)
    save({ ...read(), ratings })
    return HttpResponse.json(ratings)
  }),
  http.post(apiUrl + 'options', async ({ request }) => {
    if (!allowed(request)) return expired()
    const report = await request.json() as Report
    await delay(260)
    const issue = reportIssue(report)
    return issue ? invalid(issue) : HttpResponse.json(decision(report).options)
  }),
  http.post(apiUrl + 'resolution', async ({ request }) => {
    if (!allowed(request)) return expired()
    const { report, optionId } = await request.json() as { report: Report; optionId: Option['id'] }
    await delay(360)
    const view = read()
    if (view.resolution) return HttpResponse.json(guestResolution(view.resolution))
    const issue = reportIssue(report)
    if (issue) return invalid(issue)
    const evaluated = decision(report, view)
    const option = evaluated.options.find(entry => entry.id === optionId)
    if (!request.headers.get('Idempotency-Key') || !option) return invalid('Этот вариант больше недоступен. Вернитесь к деталям и обновите варианты.')
    const preferred = option.id === 'review-delivery' ? 'delivery' : option.id === 'review-bonus' ? 'bonus' : option.id === 'review-offers' ? 'offers' : 'callback'
    const needsReview = option.id === 'review' || option.id === 'review-bonus' || option.id === 'review-offers'
    const dispatch = option.id === 'delivery' || option.id === 'review-delivery'
    const { points, permitted, latenessPoints, refundAmount } = evaluated
    const settings = view.settings ?? initialSettings
    const acceptedAt = new Date().toISOString()
    const resolution: Resolution = {
      number: '127',
      option: needsReview ? { ...option, id: 'review' } : dispatch ? { ...option, id: 'delivery' } : option,
      wholeOrder: report.wholeOrder,
      reasons: report.reasons,
      pilotGroup: readRestaurant().pilotGroups[view.pointId ?? 'central'],
      refundAmount: permitted.refund ? refundAmount : undefined, refundReceived: option.id === 'refund',
      originalLatenessBonus: latenessPoints > 0 && report.reasons.length > 1,
      latenessPoints, acceptedAt, updatedAt: acceptedAt, permitted, networkRisk: evaluated.networkRisk, comment: report.comment, photos: report.photos,
      delayPoints: view.loyalty !== false ? settings.redeliveryDelayPoints : 0,
      ...(needsReview && {
        dueAt: new Date(Date.parse(acceptedAt) + responseMinutes(settings, preferred) * 60000).toISOString(),
        waitText: guestWaitText(settings, preferred),
      }),
      ...(needsReview && { reviewPreferences: { preferred, photoAttached: report.photos.length > 0, points } }),
      ...(dispatch && { redeliveryStatus: 'searching' as const }),
      redeliveryMealPoints: points,
      ...(report.reasons.includes('cold') && { deliveryTimingCheck: checkDeliveryTiming(view.order.deliveryTimeline) }),
      lines: report.lines.map(line => ({
        reason: line.reason,
        item: initial.order.items.find(entry => entry.id === line.itemId)!.name,
        quantity: line.quantity,
      })),
    }
    save({ ...view, resolution })
    return HttpResponse.json(guestResolution(resolution))
  }),
  http.put(apiUrl + 'resolution/photo', async ({ request }) => {
    if (!allowed(request)) return expired()
    const { photo } = await request.json() as { photo?: Report['photos'][number] }
    const resolution = read().resolution
    if (!resolution || resolution.option.id !== 'review' || !photo?.data.startsWith('data:image/')) {
      return invalid('Добавьте фото в формате JPEG, PNG или WebP.')
    }
    if (resolution.reviewOutcome?.status !== 'photo-requested') return HttpResponse.json(guestResolution(resolution))
    const current = updateDemoReview('submitted-photo')
    if (!current.resolution) return invalid('Обращение недоступно.')
    const updated = { ...current.resolution, photos: [...(current.resolution.photos ?? []), photo] }
    save({ ...current, resolution: updated })
    return HttpResponse.json(guestResolution(updated))
  }),
  http.put(apiUrl + 'resolution/redelivery-bonus', ({ request }) => {
    if (!allowed(request)) return expired()
    const resolution = claimDemoRedeliveryBonus()
    return resolution ? HttpResponse.json(guestResolution(resolution)) : invalid('Предложение изменилось. Обновите статус обращения.')
  }),
  http.put(apiUrl + 'resolution/review-offer', async ({ request }) => {
    if (!allowed(request)) return expired()
    const { choice } = await request.json() as { choice: 'bonus' | 'callback' | 'delivery' | 'refund' }
    if (!['bonus', 'callback', 'delivery', 'refund'].includes(choice)) return invalid('Выберите один из предложенных вариантов.')
    const view = read()
    const resolution = view.resolution
    if (resolution?.option.id === 'refund' && choice === 'refund') return HttpResponse.json(guestResolution(resolution))
    if (!resolution || resolution.option.id !== 'review') return invalid('Предложение изменилось. Обновите статус обращения.')
    if (resolution.reviewOutcome?.status !== 'offers-ready') return HttpResponse.json(guestResolution(resolution))
    if (choice === 'delivery') {
      if (resolution.permitted?.delivery === false) return invalid('Довоз недоступен для этого обращения.')
      return HttpResponse.json(guestResolution(updateDemoReview('delivery').resolution))
    }
    if (choice === 'refund') {
      if (!resolution.permitted?.refund || !resolution.refundAmount) return invalid('Денежный возврат недоступен.')
      const updated = { ...resolution, option: refundOption(resolution.refundAmount), refundReceived: true, reviewOutcome: undefined,
        updatedAt: new Date().toISOString() }
      save({ ...view, resolution: updated })
      return HttpResponse.json(guestResolution(updated))
    }
    if (choice === 'bonus') {
      if (resolution.permitted?.bonus === false) return invalid('Баллы недоступны для этого обращения.')
      return HttpResponse.json(guestResolution(updateDemoReview('approved').resolution))
    }
    if (resolution.permitted?.callback === false) return invalid('Обратный звонок недоступен для этого обращения.')
    const settings = view.settings ?? initialSettings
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
    const state: RestaurantState = { ...current, connection, loyalty: true }
    if (state.pilotActive && !readyPilotGroups(state)) state.pilotActive = false
    try { saveRestaurant(state) }
    catch { return invalid('Браузер не смог сохранить подключение. Освободите место в локальных данных демо или проверьте настройки хранения.') }
    return HttpResponse.json(state)
  }),
  http.put(apiUrl + 'restaurant', async ({ request }) => {
    const incoming = await request.json() as RestaurantState
    const stored = readRestaurant()
    const state = { ...incoming, settings: normalizeSettings(incoming.settings), connection: stored.connection, smsConnected: stored.smsConnected, loyalty: true }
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
  http.post(apiUrl + 'restaurant/reset-sample-cases', () => {
    localStorage.removeItem(sampleEditsKey)
    return HttpResponse.json(overview())
  }),
  http.post(apiUrl + 'restaurant/action', async ({ request }) => {
    const { action, detail, manager, points, caseId } = await request.json() as { action: string; detail?: string; manager?: boolean; points?: number; caseId?: string }
    const { current, archive } = overview()
    const view = !caseId || caseHandle(current) === caseId ? current : archive.find(item => caseHandle(item) === caseId)
    if (!view?.resolution) return invalid('Обращение больше не доступно. Выберите его заново в очереди.')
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
    const settings = readRestaurant().settings
    if (action === 'sample-photo') {
      if (!view.synthetic || resolution.reviewOutcome?.status !== 'photo-requested') return invalid('Добавить тестовое фото можно только в демонстрационное обращение со статусом «Ждём фото».')
      const photo = demoEvidence(resolution.lines[0]?.item === 'Вок с курицей' ? 17 : 16)
      updateDemoReview('submitted-photo', undefined, { ...view, resolution: { ...resolution, photos: [photo] } }, publish)
    } else if (action === 'assign') {
      if (!needsRestaurantAction(resolution) || resolution.assignee) return invalid('Обращение уже взято в работу или не требует действия ресторана.')
      publish({ ...view, resolution: { ...resolution, assignee: settings.operator } })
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
      publish({ ...view, resolution: { ...resolution, ...callUpdate,
        assignee: resolution.assignee ?? settings.operator, updatedAt: new Date(currentTime).toISOString(),
        ...(required && action === 'called' && {
          dueAt: new Date(currentTime + settings.replyMinutes * 60000).toISOString(), waitText: guestWaitText(settings),
          permitted: resolution.permitted && { ...resolution.permitted, callback: false },
        }),
      } })
    } else if (action === 'redelivery') {
      const current = resolution.redeliveryStatus ?? 'searching'
      const allowedStatuses = [redeliveryStatuses[current].next, current === 'searching' ? 'waiting' : undefined, current === 'on-way' ? 'delayed' : undefined]
      if (resolution.option.id !== 'delivery' || !detail || !allowedStatuses.includes(detail as RedeliveryStatus)) return invalid('Такой переход недоступен.')
      updateDemoRedelivery(detail as RedeliveryStatus, view, publish)
    } else {
      if (!needsRestaurantAction(resolution)) return invalid('Обращение не требует решения ресторана.')
      if (callRequired(resolution)) return invalid('Сначала позвоните гостю и зафиксируйте итог звонка.')
      if (action === 'delivery') return invalid('Статус довоза обновляет курьер.')
      if (action === 'declined' && !detail?.trim()) return invalid('Укажите причину отказа для гостя.')
      if ((action === 'approved' || action === 'offers-ready') && points !== undefined) {
        if (!Number.isInteger(points) || points < 1 || points > 100000) return invalid('Укажите целое количество баллов от 1 до 100 000.')
        if (resolution.permitted?.bonus === false) return invalid('Баллы отключены для этого обращения.')
      }
      if ((action === 'approved' || action === 'offers-ready') && resolution.permitted?.bonus !== false &&
        (points ?? resolution.reviewPreferences?.points ?? 0) > settings.operatorLimit && !manager) {
        publish({ ...view, resolution: { ...resolution, needsManager: true } })
        return invalid('Сумма выше лимита администратора. Требуется управляющий.')
      }
      if (!['approved', 'declined', 'photo-requested', 'offers-ready'].includes(action)) return invalid('Неизвестное действие.')
      const selected = { ...view, resolution: { ...resolution, assignee: resolution.assignee ?? settings.operator,
        reviewPreferences: points !== undefined && resolution.reviewPreferences ? { ...resolution.reviewPreferences, points } : resolution.reviewPreferences } }
      if (updateDemoReview(action as ReviewStatus | 'delivery', detail, selected, publish) === selected) return invalid('Это действие недоступно для выбранного обращения.')
    }
    return HttpResponse.json(overview())
  }),
]

export async function demoFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    const response = await getResponse(handlers, new Request(input, init))
    return response ?? HttpResponse.json({ detail: 'Это действие недоступно в демо.' }, { status: 404 })
  } catch (issue) {
    if (issue instanceof DOMException && issue.name === 'QuotaExceededError') {
      return HttpResponse.json({ detail: 'Хранилище демо переполнено. Очистите ручные прогоны в инструментах тестировщика и повторите действие.' }, { status: 507 })
    }
    console.error('Ошибка демо-API', issue)
    return HttpResponse.json({ detail: 'Демо не смогло обработать запрос. Измените параметры и повторите проверку.' }, { status: 500 })
  }
}
