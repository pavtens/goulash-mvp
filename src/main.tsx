import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { api, ApiError, canRequestClarificationPhoto, canRequestReviewPhoto, commentReasons, completedCompensations, incompatible, isCommentReason, missingComplaintComment, isItemEligible, isMonetaryChoice, isGroupReview, isRevisionRequest, orderCompensationRoom, positionNames, reasonLabel, reasons, redeliveryItems, redeliveryStatuses, reviewLines, reviewReasons, reviewRefundAmount, setDemoTransport, sharedReviewGroups, type CompensationSelections, type Option, type OrderView, type Ratings, type Reason, type RedeliveryStatus, type Report, type Resolution, type ReviewStatus } from './api'
import { demoStorageKeys, guestWaitText, initialSettings, restaurantPhotoInstruction } from './restaurant-settings'
import { RestaurantApp } from './restaurant'
import './styles.css'

type Step = 'order' | 'reasons' | 'details' | 'options' | 'result'
const flow: Exclude<Step, 'order'>[] = ['reasons', 'details', 'options', 'result']
const photoTypes = ['image/jpeg', 'image/png', 'image/webp']
const price = (amount: number) => new Intl.NumberFormat('ru-RU').format(amount) + ' ₽'
type DemoStep = {
  step: Step
  view: OrderView
  after: OrderView
  simulateDelay: boolean
  ratings: Ratings
  selected: Reason[]
  quantities: Record<string, number>
  wholeOrder: boolean
  comment: string
  reasonComments: NonNullable<Report['reasonComments']>
  photos: Report['photos']
  options: Option[]
  optionId?: Option['id']
  selections: CompensationSelections
  waitForDelivery: boolean
  editRatings: boolean
}

function ResultPositions({ lines, wholeOrder, reasons: reasonIds }: { lines: Resolution['lines']; wholeOrder?: boolean; reasons?: Reason[] }) {
  if (wholeOrder) return <ul className="outcome-positions"><li><strong>Весь заказ</strong></li></ul>
  if (!lines.length) return reasonIds?.length
    ? <ul className="outcome-positions">{reasonIds.map(reason => <li key={reason}><strong>{reasonLabel(reason)}</strong></li>)}</ul> : null
  const positions = new Map<string, { quantity: number; reasons: Set<Reason> }>()
  for (const line of lines) {
    const position = positions.get(line.item) ?? { quantity: 0, reasons: new Set<Reason>() }
    position.quantity = Math.max(position.quantity, line.quantity)
    position.reasons.add(line.reason)
    positions.set(line.item, position)
  }
  return <ul className="outcome-positions">{[...positions].map(([item, position]) => <li key={item}>
    <span><strong>{item}</strong>{reasonIds && <small>{[...position.reasons].map(reasonLabel).join(' · ')}</small>}</span>
    {position.quantity > 1 && <small>{position.quantity} шт.</small>}
  </li>)}</ul>
}

function CompensationOutcome({ result }: { result: Resolution }) {
  const compensation = completedCompensations(result)
  const delayBonuses = [
    ...(result.originalLatenessBonus ? [{ label: 'За опоздание заказа', amount: result.latenessPoints ?? 200 }] : []),
    ...(result.redeliveryBonus ? [{ label: 'За ожидание довоза', amount: result.delayPoints ?? 200 }] : []),
  ]
  if (!compensation.length && !delayBonuses.length) return null
  const hasBonus = delayBonuses.length > 0 || compensation.some(entry => entry.type === 'bonus')
  const hasRefund = compensation.some(entry => entry.type === 'refund')
  return <section className="outcome-card" aria-label="Компенсация">
    <h2>{hasBonus && hasRefund ? 'Компенсация оформлена' : hasRefund ? 'Возврат оформлен' : 'Баллы начислены'}</h2>
    <ul className="outcome-positions">
      {compensation.map((entry, index) => <li key={index}>
        <span><strong>{entry.positions || (entry.insteadOfDelivery ? 'Вместо довоза' : 'По обращению')}</strong>
          {entry.positions && entry.insteadOfDelivery && <small>Вместо довоза</small>}
          {entry.note && <small>{entry.note}</small>}</span>
        <span className="outcome-amount">{entry.type === 'bonus'
          ? '+' + entry.amount.toLocaleString('ru-RU') + ' баллов' : entry.amount.toLocaleString('ru-RU') + ' ₽ к возврату'}</span>
      </li>)}
      {delayBonuses.map(entry => <li key={entry.label}><strong>{entry.label}</strong><span className="outcome-amount">+{entry.amount} баллов</span></li>)}
    </ul>
    {hasRefund && <p>Деньги вернутся на исходный способ оплаты.</p>}
    {hasBonus && <p>Баллы можно использовать при следующем заказе.</p>}
  </section>
}

function Stars({ label, value, onChange }: { label: string; value?: number; onChange: (value: number) => void }) {
  return <fieldset className="rating">
    <legend>{label}</legend>
    <div className="stars">
      {[1, 2, 3, 4, 5].map(score => <label key={score} className={score <= (value ?? 0) ? 'filled' : ''}>
        <input type="radio" name={label} checked={value === score} onChange={() => onChange(score)} aria-label={score + ' из 5'} />
        <span aria-hidden="true">★</span>
      </label>)}
    </div>
  </fieldset>
}

function photoData(file: File): Promise<Report['photos'][number]> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Фото не открылось')) }
    image.onload = () => {
      try {
        const scale = Math.min(1, 800 / Math.max(image.naturalWidth, image.naturalHeight))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Не удалось подготовить фото')
        context.fillStyle = '#fff'
        context.fillRect(0, 0, canvas.width, canvas.height)
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        let data = canvas.toDataURL('image/jpeg', 0.72)
        if (data.length > 220000) data = canvas.toDataURL('image/jpeg', 0.46)
        if (!data.startsWith('data:image/jpeg') || data.length > 320000) throw new Error('Фото не удалось уменьшить')
        resolve({ name: file.name.replace(/\.[^.]+$/, '') + '.jpeg', data })
      } catch (issue) { reject(issue) }
      finally { URL.revokeObjectURL(url) }
    }
    image.src = url
  })
}

function isSupportedPhoto(file: File) {
  return photoTypes.includes(file.type) || (!file.type && /\.(jpe?g|png|webp)$/i.test(file.name))
}

function requestKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
}

function PhotoPicker({ onChange, disabled, multiple = false, required = false }: {
  onChange: (event: ChangeEvent<HTMLInputElement>) => void
  disabled: boolean
  multiple?: boolean
  required?: boolean
}) {
  return <label className="photo-picker outline">
    <span>{multiple ? 'Выбрать фотографии' : 'Выбрать фото'}</span>
    <input type="file" aria-label="Выбрать фото" aria-required={required} accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
      multiple={multiple} disabled={disabled} onChange={onChange} />
  </label>
}

function App({ demoMode, restoreDemo, updateDemoReview, updateDemoRedelivery }: {
  demoMode?: boolean
  restoreDemo?: (view: OrderView, expected: OrderView) => boolean
  updateDemoReview?: (status: ReviewStatus | 'delivery', detail?: string) => OrderView
  updateDemoRedelivery?: (status: RedeliveryStatus) => OrderView
}) {
  const [appMode, setAppMode] = useState(() => new URLSearchParams(location.search).get('view') === 'app')
  const [step, setStep] = useState<Step>('order')
  const [view, setView] = useState<OrderView>()
  const [ratings, setRatings] = useState<Ratings>({ items: {} })
  const [selected, setSelected] = useState<Reason[]>([])
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [wholeOrder, setWholeOrder] = useState(false)
  const [comment, setComment] = useState('')
  const [reasonComments, setReasonComments] = useState<NonNullable<Report['reasonComments']>>({})
  const [photos, setPhotos] = useState<Report['photos']>([])
  const [revisionPhotos, setRevisionPhotos] = useState<Report['photos']>([])
  const [revisionComment, setRevisionComment] = useState('')
  const [revisionItems, setRevisionItems] = useState<string[]>([])
  const [photoError, setPhotoError] = useState('')
  const [options, setOptions] = useState<Option[]>([])
  const [waitForDelivery, setWaitForDelivery] = useState(false)
  const [selections, setSelections] = useState<CompensationSelections>({})
  const [optionId, setOptionId] = useState<Option['id']>()
  const [pending, setPending] = useState(true)
  const [expired, setExpired] = useState(false)
  const [error, setError] = useState('')
  const [mapPreview, setMapPreview] = useState(false)
  const [demoHistory, setDemoHistory] = useState<DemoStep[]>([])
  const [testerOpen, setTesterOpen] = useState(false)
  const [simulateDelay, setSimulateDelay] = useState(false)
  const [editRatings, setEditRatings] = useState(false)
  const active = useRef(false)
  const syncSequence = useRef(0)
  const orderState = useRef(view)
  orderState.current = view
  const reportKey = useRef('')
  const ratingAttempt = useRef<{ payload: string; key: string } | undefined>(undefined)
  const heading = useRef<HTMLHeadingElement>(null)
  const order = view?.order
  const settings = view?.settings ?? initialSettings
  const entryChannel = new URLSearchParams(location.search).get('channel')
  const smsReady = view?.smsReady !== false
  const channelEnabled = !entryChannel || (settings.channels.some(channel => channel === entryChannel) && (entryChannel !== 'sms' || smsReady))
  const inviteReady = entryChannel !== 'sms' && entryChannel !== 'push' || settings.delayMinutes <= 20
  const guestEnabled = view?.participating !== false && settings.windowMinutes >= 20 && channelEnabled && inviteReady
  const bonusEnabled = view?.loyalty !== false
  const currentResult = view?.resolution
  const result = currentResult
  const redeliveryStatus = result?.redeliveryStatus ?? (result?.option.id === 'delivery' ? 'created' : undefined)
  const redelivery = redeliveryStatus ? redeliveryStatuses[redeliveryStatus] : undefined
  const reviewStatus = result?.reviewOutcome?.status
  const replacementPoints = result && order
    ? Math.min(redeliveryStatus === 'waiting' ? 200 : result.redeliveryMealPoints ?? 200, orderCompensationRoom(result, order, settings).bonus)
    : 0
  const onlyOption = options.length === 1 ? options[0] : undefined
  const effectiveOptionId = onlyOption?.id ?? optionId
  const groups = onlyOption?.groups
  const selectedGroups = groups?.map(group => ({
    ...group,
    choice: selections[group.reason] ?? (group.options.length === 1 ? group.options[0].id : undefined),
  })) ?? []
  const commonReview = sharedReviewGroups(selectedGroups)
  const commonReviewChoice = commonReview.length > 0 && commonReview.every(group => isGroupReview(selections[group.reason]))
    ? commonReview.some(group => selections[group.reason] === 'review') ? 'review' : 'review-offers'
    : undefined
  const selectedMoneyTypes = new Set(selectedGroups.map(group => group.choice).filter(isMonetaryChoice))
  const readyToConfirm = groups ? selectedGroups.every(group => group.choice) && selectedMoneyTypes.size <= 1 &&
    (!commonReview.length || Boolean(commonReviewChoice)) : Boolean(effectiveOptionId)
  const hasMixedMoneyOptions = selectedGroups.some(group => group.options.some(option => option.id === 'bonus') &&
    selectedGroups.some(other => other !== group && other.options.some(option => option.id === 'refund')))
  const automaticReviews = selectedGroups.filter(group => !commonReview.includes(group) && group.choice === 'review-offers' && group.options.length === 1)
  const automaticDelivery = selectedGroups.filter(group => group.options.some(option => option.id === 'delivery'))
  const reviewGroups = selectedGroups.filter(group => isGroupReview(group.choice) || group.options.every(option => isGroupReview(option.id)))
  const pendingDelivery = reviewGroups.filter(group => group.canRequestDelivery && !automaticDelivery.includes(group))
  const canWaitForDelivery = pendingDelivery.length > 0 && automaticDelivery.length > 0
  const deliverySelected = automaticDelivery.some(group => group.choice === 'delivery')
  const waitingForGroupedDelivery = canWaitForDelivery && deliverySelected && waitForDelivery
  useEffect(() => {
    if (!canWaitForDelivery || !deliverySelected) setWaitForDelivery(false)
  }, [canWaitForDelivery, deliverySelected])
  const pendingDeliveryItems = pendingDelivery.map(group => '«' + group.items + '»').join(', ')
  const automaticDeliveryItems = automaticDelivery.map(group => '«' + group.items + '»').join(', ')
  const selectedBonus = selectedGroups.reduce((total, group) => total +
    (group.choice === 'bonus' ? group.options.find(option => option.id === 'bonus')?.amount ?? 0 : 0), 0)
  const awaitingReview = effectiveOptionId === 'review' || effectiveOptionId === 'review-offers' || effectiveOptionId === 'review-bonus'
  const hasPendingGroup = selectedGroups.some(group => group.choice === 'review-offers' || group.choice === 'review' || group.choice === 'review-bonus')
  const callbackPending = result?.option.id === 'review' && !result.reviewOutcome && !result.calledAt &&
    (result.reviewPreferences?.preferred ?? 'callback') === 'callback'
  const showPhotos = selected.some(id => settings.rules[id].photo !== 'none')
  const noticeChannels = result?.policy?.channels ?? settings.channels
  const notificationText = appMode
    ? noticeChannels.includes('push') && 'Пришлём уведомление.'
    : smsReady && noticeChannels.includes('sms') && 'Пришлём уведомление по SMS.'
  const waitingForUpdate = Boolean(
    (redelivery && redeliveryStatus !== 'delivered') ||
    (result?.option.id === 'review' && !result.reviewOutcome && !callbackPending),
  )
  const waitingForOffers = result?.option.id === 'review' &&
    result.reviewPreferences?.preferred === 'offers' && !result.reviewOutcome
  const low = [settings.orderRating ? ratings.order : undefined, settings.deliveryRating ? ratings.delivery : undefined,
    ...(settings.itemRating ? Object.values(ratings.items) : [])].some(value => value !== undefined && value <= settings.ratingThreshold)
  const savedRatings = view?.ratings
  const suggestMaps = savedRatings && !low &&
    (savedRatings.order === 5 || savedRatings.delivery === 5) &&
    [savedRatings.order, savedRatings.delivery].every(value => value === undefined || value === 5)
  const selectedReasons = reasons.filter(reason => selected.includes(reason.id))
  const otherReason = reasons.find(reason => reason.id === 'other')!
  const commonReasons = reasons.filter(reason => reason.id !== 'late' && reason.id !== 'other')
  const displayedReasons = [...commonReasons, otherReason].filter(reason => settings.rules[reason.id].enabled)
  const photoInstruction = restaurantPhotoInstruction(selected, settings)
  const requiresComments = selected.some(isCommentReason)
  const inlineReasons = guestEnabled && low && !editRatings && displayedReasons.length > 0
  const backStep: Step | undefined = step === 'reasons' ? 'order'
    : step === 'details' ? (inlineReasons ? 'order' : 'reasons')
    : step === 'options' && (currentResult || !reportKey.current) ? 'details'
    : step === 'result' ? 'order' : undefined
  const hasRatings = Boolean(ratings.order || ratings.delivery || Object.keys(ratings.items).length)
  const report: Report = {
    orderContext: view?.orderContext,
    reasons: selected,
    lines: selectedReasons.flatMap(reason => {
      if (reason.id === 'late' || (reason.id === 'wrong' && wholeOrder)) return []
      return (order?.items ?? []).flatMap(item => {
        const quantity = quantities[reason.id + ':' + item.id] ?? 0
        return quantity ? [{ reason: reason.id, itemId: item.id, quantity }] : []
      })
    }),
    wholeOrder: selected.includes('wrong') && wholeOrder,
    comment: requiresComments ? '' : comment.trim(),
    reasonComments: Object.fromEntries(commentReasons.filter(id => selected.includes(id))
      .map(id => [id, reasonComments[id]?.trim() ?? ''])),
    photos: showPhotos ? photos : [],
    needsReview: false,
  }

  function removeReason(id: Reason) {
    setSelected(previous => previous.filter(reason => reason !== id))
    setQuantities(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith(id + ':'))))
    if (id === 'wrong') setWholeOrder(false)
    if (isCommentReason(id)) setReasonComments(previous => ({ ...previous, [id]: undefined }))
    setError('')
  }

  function removeDetailsReason(id: Reason) {
    removeReason(id)
    if (selected.length === 1) navigate(low ? 'order' : 'reasons')
  }

  function setWrongOrder(checked: boolean) {
    setWholeOrder(checked)
    setError('')
    if (checked) {
      setSelected(previous => previous.filter(id => id === 'wrong' || id === 'other' || id === 'late'))
      setQuantities({})
      setReasonComments(previous => ({ other: previous.other }))
    }
  }

  function showOptions() {
    const missing = selectedReasons.find(reason =>
      reason.id !== 'other' && reason.id !== 'late' && !(reason.id === 'wrong' && report.wholeOrder) && !report.lines.some(line => line.reason === reason.id),
    )
    if (!selected.length) { setError('Вернитесь назад и выберите причину обращения.'); return }
    if (missing) { setError('Выберите позицию для причины «' + missing.label + '» или уберите эту причину.'); return }
    const missingComment = missingComplaintComment(report)
    if (missingComment) {
      setError(missingComment.message)
      document.getElementById('comment-' + missingComment.reason)?.focus()
      return
    }
    if (photoInstruction && !photos.length) { setError(photoInstruction); return }
    void run(async () => {
      const sequence = syncSequence.current
      const next = await api.options(report)
      if (sequence !== syncSequence.current) return
      setOptions(next)
      setSelections({}); setWaitForDelivery(false)
      setOptionId(undefined)
      navigate('options')
    }, 'Не удалось загрузить решения. Проверьте подключение к интернету и нажмите «Продолжить».')
  }

  function rememberDemoStep(after: OrderView) {
    if (!restoreDemo || !view) return
    setDemoHistory(previous => [...previous, {
      step, view, after, simulateDelay, ratings, selected, quantities, wholeOrder, comment, reasonComments, photos, options, optionId, selections, waitForDelivery, editRatings,
    }])
  }

  function navigate(next: Step) {
    setError('')
    setStep(next)
  }

  function showCurrentResult() {
    navigate('result')
  }

  function goBack() {
    if (backStep) navigate(backStep)
  }

  function changeRating(next: Ratings) {
    if (editRatings || inlineReasons) setView(previous => previous?.ratings ? { ...previous, ratings: undefined } : previous)
    setRatings(next)
    setEditRatings(false)
  }

  function demoBack() {
    const previous = demoHistory.at(-1)
    if (!previous || !restoreDemo || previous.view.orderContext !== view?.orderContext) return
    const restored = { ...previous.view, settings: view?.settings, participating: view?.participating, loyalty: view?.loyalty,
      order: { ...previous.view.order, restaurant: view?.order.restaurant ?? previous.view.order.restaurant } }
    const rulesChanged = JSON.stringify(previous.view.settings) !== JSON.stringify(restored.settings)
    if (!restoreDemo(restored, previous.after)) {
      setError('Заказ обновлён в другой вкладке. Здесь можно отменить только действия в текущей вкладке.')
      return
    }
    setSimulateDelay(previous.simulateDelay)
    setView(restored)
    setRatings(previous.ratings)
    setSelected(previous.selected.filter(id => restored.settings?.rules[id].enabled !== false))
    setQuantities(previous.quantities)
    setWholeOrder(previous.wholeOrder)
    setComment(previous.comment)
    setReasonComments(previous.reasonComments)
    setPhotos(previous.photos)
    setOptions(rulesChanged ? [] : previous.options)
    setSelections(rulesChanged ? {} : previous.selections)
    setWaitForDelivery(!rulesChanged && previous.waitForDelivery)
    setOptionId(rulesChanged ? undefined : previous.optionId)
    setEditRatings(previous.editRatings)
    setDemoHistory(history => history.slice(0, -1))
    reportKey.current = ''
    ratingAttempt.current = undefined
    setPhotoError('')
    navigate(rulesChanged && previous.step === 'options' ? 'details' : previous.step)
  }

  function updateDemoResult(update: () => OrderView) {
    if (!currentResult) return
    const updated = update()
    rememberDemoStep(updated)
    setView(updated)
  }

  function applyStatusUpdate(resolution: Resolution) {
    if (orderState.current?.orderContext !== view?.orderContext) return
    if (view) rememberDemoStep({ ...view, resolution })
    setView(previous => previous && { ...previous, resolution })
  }

  function sendRequestedPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!isSupportedPhoto(file) || file.size > 2 * 1024 * 1024) {
      setError('Выберите фото JPEG, PNG или WebP до 2 МБ.')
      return
    }
    void run(async () => applyStatusUpdate(await api.uploadReviewPhoto(await photoData(file), view?.orderContext)),
      'Не удалось отправить фото. Выберите его ещё раз.')
  }

  function switchPresentation() {
    const url = new URL(location.href)
    if (appMode) url.searchParams.delete('view')
    else url.searchParams.set('view', 'app')
    history.replaceState(history.state, '', url)
    setAppMode(!appMode)
  }

  async function run(action: () => Promise<void>, failure: string) {
    if (active.current) return
    active.current = true
    setPending(true)
    setError('')
    try {
      await action()
    } catch (issue) {
      if (issue instanceof ApiError && issue.status === 410) setExpired(true)
      else setError(issue instanceof ApiError && [400, 409, 507].includes(issue.status) && issue.detail ? issue.detail : failure)
    } finally {
      active.current = false
      setPending(false)
    }
  }

  function load() {
    void run(async () => {
      const loaded = await api.order()
      setView(loaded)
      setRatings(loaded.ratings ?? { items: {} })
      navigate(loaded.resolution ? 'result' : 'order')
    }, 'Не удалось загрузить заказ. Попробуйте ещё раз.')
  }

  function openOrder(latest: OrderView) {
    setView(latest)
    setRatings(latest.ratings ?? { items: {} })
    setSelected([]); setQuantities({}); setWholeOrder(false); setComment(''); setReasonComments({}); setPhotos([])
    setOptions([]); setSelections({}); setWaitForDelivery(false); setOptionId(undefined); setDemoHistory([]); setEditRatings(false)
    setRevisionComment(''); setRevisionItems([]); setRevisionPhotos([]); setPhotoError('')
    setSimulateDelay(false)
    reportKey.current = ''; ratingAttempt.current = undefined
    navigate(latest.resolution ? 'result' : 'order')
  }

  function restartOrder() {
    if (!view) return
    void run(async () => {
      ++syncSequence.current
      openOrder(await api.restartDemoOrder(view.orderContext))
    }, 'Не удалось начать новый заказ. Попробуйте ещё раз.')
  }

  useEffect(load, [])
  useEffect(() => {
    if (!demoMode) return
    async function refresh(event: StorageEvent) {
      const orderKey = demoStorageKeys.order
      if (!event.key || event.key === orderKey + ':archive' || event.key === demoStorageKeys.sampleEdits ||
          (!event.key.startsWith(orderKey) && event.key !== demoStorageKeys.restaurant)) return
      const sequence = ++syncSequence.current
      try {
        const latest = await api.order()
        if (sequence !== syncSequence.current) return
        const previous = orderState.current
        const orderChanged = Boolean(previous && latest.orderContext !== previous.orderContext)
        setView(latest)
        if (orderChanged || event.key === demoStorageKeys.reset || (!latest.resolution && previous?.resolution)) {
          openOrder(latest)
          return
        }
        if (latest.resolution) { setStep('result'); return }
        const rulesChanged = JSON.stringify(previous?.settings) !== JSON.stringify(latest.settings)
        const conditionsChanged = rulesChanged || latest.participating !== previous?.participating ||
          latest.loyalty !== previous?.loyalty || latest.smsReady !== previous?.smsReady ||
          latest.delayedOrderCompensation !== previous?.delayedOrderCompensation
        if (!conditionsChanged) return
        const stillAvailable = selected.filter(id => latest.settings?.rules[id].enabled !== false)
        setSelected(stillAvailable)
        setQuantities(current => Object.fromEntries(Object.entries(current).filter(([key]) =>
          stillAvailable.some(id => key.startsWith(id + ':')))))
        setReasonComments(current => Object.fromEntries(Object.entries(current).filter(([id]) => stillAvailable.includes(id as Reason))))
        if (!stillAvailable.includes('wrong')) setWholeOrder(false)
        setRatings(previous => ({
          order: latest.settings?.orderRating === false ? undefined : previous.order,
          delivery: latest.settings?.deliveryRating === false ? undefined : previous.delivery,
          items: latest.settings?.itemRating === false ? {} : previous.items,
        }))
        setOptions([]); setSelections({}); setWaitForDelivery(false); setOptionId(undefined)
        reportKey.current = ''; ratingAttempt.current = undefined
        if (!latest.participating || (latest.settings?.windowMinutes ?? 240) < 20) {
          setStep('order')
        } else if (step === 'options' || (step === 'details' && !stillAvailable.length)) {
          setStep(stillAvailable.length ? 'details' : 'reasons')
          setError('Мы обновили правила. Проверьте детали и продолжите.')
        }
      } catch {
        if (sequence === syncSequence.current) setError('Не удалось обновить данные заказа. Обновите страницу.')
      }
    }
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [demoMode, step, selected])
  useEffect(() => { heading.current?.focus() }, [step, result?.reviewOutcome, redeliveryStatus, appMode])

  async function saveRating() {
    const payload = JSON.stringify(ratings)
    if (ratingAttempt.current?.payload !== payload) ratingAttempt.current = { payload, key: requestKey() }
    const saved = await api.rate(ratings, ratingAttempt.current.key, view?.orderContext)
    if (orderState.current?.orderContext !== view?.orderContext) return false
    if (view) rememberDemoStep({ ...view, ratings: saved })
    setView(previous => previous && { ...previous, ratings: saved })
    setEditRatings(false)
    return true
  }

  function submitRating() {
    void run(async () => {
      await saveRating()
    }, 'Оценка не отправилась. Попробуйте ещё раз.')
  }

  function continueReport() {
    const shouldSave = low && (!savedRatings || editRatings)
    if (shouldSave) {
      void run(async () => {
        if (await saveRating()) navigate('details')
      }, 'Не удалось продолжить. Проверьте подключение и попробуйте ещё раз.')
      return
    }
    navigate('details')
  }

  function addPhotos(event: ChangeEvent<HTMLInputElement>, forRevision = false) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!files.length) return
    setPhotoError('')
    const attached = forRevision ? revisionPhotos.length : photos.length
    if (files.length + attached > 3 || files.some(file => !isSupportedPhoto(file) || file.size > 2 * 1024 * 1024)) {
      setPhotoError('Можно добавить до трёх фото JPEG, PNG или WebP, до 2 МБ каждое.')
      return
    }
    void run(async () => {
      const added = await Promise.all(files.map(photoData))
      if (orderState.current?.orderContext !== view?.orderContext) return
      const setAttachments = forRevision ? setRevisionPhotos : setPhotos
      setAttachments(previous => [...previous, ...added])
    }, 'Не удалось прочитать фото. Попробуйте добавить его ещё раз.')
  }

  async function submitResolution(option: Option) {
    reportKey.current ||= requestKey()
    const resolution = await api.resolve(report, option.id, reportKey.current, option.groups ? selections : undefined, option.confirmationKey, waitingForGroupedDelivery).catch(issue => {
      if (issue instanceof ApiError && issue.status === 409) {
        setOptions([]); setSelections({}); setWaitForDelivery(false); setOptionId(undefined)
        setStep('details')
      }
      if (issue instanceof ApiError && [400, 409, 507].includes(issue.status)) reportKey.current = ''
      throw issue
    }).catch(async issue => {
      if (issue instanceof ApiError && issue.status < 500) throw issue
      const accepted = await api.order().then(order => order.resolution, () => undefined)
      if (accepted) return accepted
      throw issue
    })
    if (orderState.current?.orderContext !== report.orderContext) return
    if (view) rememberDemoStep({ ...view, resolution })
    setView(previous => previous && { ...previous, resolution })
    navigate('result')
  }

  function confirm() {
    if (currentResult) { showCurrentResult(); return }
    const option = options.find(option => option.id === effectiveOptionId)
    if (!option || !readyToConfirm) return
    void run(() => submitResolution(option), 'Не удалось отправить обращение. Повторите попытку.')
  }

  const reviewHeading = isRevisionRequest(reviewStatus) ? 'Уточните детали обращения'
    : reviewStatus === 'photo-requested' ? 'Нужно фото'
    : reviewStatus === 'offers-ready' ? 'Варианты компенсации'
    : reviewStatus === 'declined' ? 'В компенсации отказано'
    : callbackPending ? 'Перезвоним вам' : 'Обращение на проверке'
  const showReviewOutcome = result?.option.id === 'review' && !result.positionDecisions?.length &&
    reviewStatus !== 'approved' && reviewStatus !== 'declined'
  const declinedPositions = result?.positionDecisions?.filter(entry => entry.choice === 'decline') ??
    (result && reviewStatus === 'declined' ? [{
      id: 'legacy-decline',
      positions: positionNames(reviewLines(result), result.wholeOrder) || reviewReasons(result)?.map(reasonLabel).join(', ') || 'Обращение',
      note: result.reviewOutcome?.message,
    }] : [])

  const title = expired ? 'Ссылка больше не действует' : {
    order: !order || currentResult ? 'Ваш заказ' : savedRatings && !editRatings ? (low ? 'Расскажите, что пошло не так' : 'Спасибо за оценку!') : 'Как вам заказ?',
    reasons: 'Что пошло не так?',
    details: 'Уточните детали',
    options: onlyOption?.id === 'review' || onlyOption?.id === 'review-offers' ? 'Обращение' : groups ? 'Выберите решение' : (onlyOption?.title ?? 'Как вам удобнее?'),
    result: 'Статус обращения',
  }[step]

  const reasonPicker = <>
    <p>Можно выбрать несколько причин.</p>
    <fieldset className="choices" disabled={pending}>
      <legend className="sr-only">Причины обращения</legend>
      {displayedReasons.map(reason => <label className="choice" key={reason.id}>
        <input type="checkbox" checked={selected.includes(reason.id)} onChange={event => {
          if (!event.target.checked) { removeReason(reason.id); return }
          setSelected(previous => [...previous, reason.id])
          setWholeOrder(false)
          setError('')
        }} />
        {reason.label}
      </label>)}
    </fieldset>
    <button className="primary" disabled={!selected.length || pending} onClick={continueReport}>
      {pending ? 'Загружаем…' : 'Продолжить'}
    </button>
  </>

  const restaurantName = order?.restaurant ?? 'Ролл и Вок'
  const brandMark = <span className="brand-mark" aria-hidden="true">Р<span>✳</span>В</span>

  return <main className={demoMode ? 'guest-demo-page' : appMode ? 'shell shell-app' : 'shell'} style={{ '--accent': settings.accent, '--accent-dark': settings.accent } as CSSProperties}>
    <div className={[demoMode && 'shell', appMode && demoMode && 'shell-app', appMode && 'app-surface'].filter(Boolean).join(' ') || undefined}>
      {appMode ? <header className="app-bar">
        {brandMark}
        <div className="app-bar-text">
          <strong>{restaurantName}</strong>
          <span>{step === 'result' ? 'Статус заказа' : 'Мои заказы'}</span>
        </div>
      </header> : <header className="brand">
        {brandMark}
        <span>{restaurantName}</span>
      </header>}

    <section className="card" aria-labelledby="title">
      {backStep && !expired && <button className="secondary guest-back" disabled={pending} onClick={goBack}>← Назад</button>}
      {!expired && order && <div className="card-top">
        <span className="order-number">Заказ № {order.number}</span>
        {step === 'order' && <span className="badge">Доставлен</span>}
      </div>}
      {!expired && flow.includes(step as Exclude<Step, 'order'>) && step !== 'result' && (
        <div className="progress" aria-label={'Шаг ' + (flow.indexOf(step as Exclude<Step, 'order'>) + 1) + ' из 3'}>
          {flow.slice(0, 3).map((part, index) => <span key={part} className={index <= flow.indexOf(step as Exclude<Step, 'order'>) ? 'active' : ''} />)}
        </div>
      )}
      <h1 id="title" ref={heading} tabIndex={-1}>{title}</h1>

      {expired && <p>Откройте заказ в нашем приложении или на сайте, чтобы проверить доступные действия.</p>}
      {!expired && !order && pending && <p role="status">Загружаем заказ…</p>}
      {!expired && step === 'order' && (view?.delayedOrderCompensation || simulateDelay) && <p className="next-note">
        Извините, что задержали заказ. За опоздание уже начислили {view?.delayedOrderCompensation ?? 200} баллов.
      </p>}
      {!expired && step === 'order' && order && currentResult && <>
        <p>По этому заказу уже есть обращение.</p>
        <button className="primary" onClick={showCurrentResult}>К статусу обращения</button>
      </>}
      {!expired && step === 'order' && order && !currentResult && <>
        {!guestEnabled ? <p>{!channelEnabled ? 'Этот способ обратной связи сейчас недоступен.'
          : !inviteReady ? 'Запрос оценки ещё не отправлен.'
          : view.participating === false ? 'Для этого заказа форма обратной связи недоступна.'
          : 'Срок подачи обращения по заказу истёк.'}</p> : <>
        {(!savedRatings || editRatings || inlineReasons) && (settings.orderRating || settings.deliveryRating || settings.itemRating) ? <>
          <p>Расскажите, как всё прошло.</p>
          <div className="rating-panel">
            {settings.orderRating && <Stars label={settings.orderQuestion} value={ratings.order} onChange={value => changeRating({ ...ratings, order: value })} />}
            {settings.deliveryRating && <Stars label={settings.deliveryQuestion} value={ratings.delivery} onChange={value => changeRating({ ...ratings, delivery: value })} />}
          </div>
          <details className="order-details">
            <summary>Состав заказа и оценки блюд</summary>
            {order.items.map(item => <div className="order-item" key={item.id}>
              {settings.itemRating && item.kind === 'food' ? <Stars label={item.name} value={ratings.items[item.id]} onChange={value =>
                changeRating({ ...ratings, items: { ...ratings.items, [item.id]: value } })
              } /> : <span>{item.name}</span>}
              <small>{item.quantity} шт. · {price(item.price)}</small>
            </div>)}
          </details>
          {!inlineReasons && <button className="primary" disabled={!hasRatings || pending} onClick={submitRating}>{pending ? 'Отправляем…' : 'Отправить оценку'}</button>}
        </> : !low && !suggestMaps && <p>Если позже обнаружите проблему, можно сообщить о ней здесь.</p>}
        {suggestMaps && !editRatings && <div className="maps-offer">
          <p>Рады, что вам понравилось! Будем благодарны, если вы поделитесь впечатлением о «{restaurantName}» на картах.</p>
          {order.mapReviewUrl ? <a className="primary maps-link" href={order.mapReviewUrl} target="_blank" rel="noopener noreferrer">Оставить отзыв на картах</a>
            : <button className="primary" onClick={() => setMapPreview(true)}>Оставить отзыв на картах</button>}
          {mapPreview && <small role="status">В рабочей версии здесь откроется наша карточка на картах.</small>}
        </div>}
        {inlineReasons ? <section className="inline-reasons" aria-label="Что пошло не так?">
          {!savedRatings && <h2>Расскажите, что пошло не так</h2>}
          {reasonPicker}
          {!savedRatings && <button className="secondary" disabled={pending} onClick={submitRating}>Отправить только оценку</button>}
        </section> : displayedReasons.length > 0 && <button className="outline" disabled={pending} onClick={() => navigate('reasons')}>Есть проблема с заказом</button>}
        </>}
      </>}

      {!expired && step === 'reasons' && <>
        {reasonPicker}
      </>}

      {!expired && step === 'details' && order && <>
        {selected.length === 1 && selected.includes('wrong')
          ? <p>Отметьте, какие блюда заменили. Если перепутали весь заказ, выберите этот вариант.</p>
          : selected.length === 1 && selected.includes('late')
            ? <p>Если хотите, расскажите, как задержка повлияла на ваш заказ.</p>
            : selected.some(id => id !== 'other' && id !== 'late') && <p>Отметьте позиции и количество.</p>}
        {selectedReasons.filter(reason => reason.id !== 'late').map(reason => {
          const items = order.items.filter(item => isItemEligible(reason.id, item))
          const available = items.filter(item => !report.lines.some(line => line.itemId === item.id && incompatible(reason.id, line.reason)))
          return <fieldset className="position-group" key={reason.id} disabled={pending} aria-labelledby={'reason-' + reason.id}>
          <div className="reason-heading">
            <h2 id={'reason-' + reason.id}>{reason.label}</h2>
            <button type="button" className="remove-reason" aria-label={'Убрать причину «' + reasonLabel(reason.id) + '»'} onClick={() => removeDetailsReason(reason.id)}>Убрать</button>
          </div>
          {reason.id === 'wrong' && <>
            <label className="choice"><input type="checkbox" checked={wholeOrder} onChange={event => setWrongOrder(event.target.checked)} />Перепутали весь заказ</label>
            {selectedReasons.some(entry => entry.id !== 'wrong' && entry.id !== 'other' && entry.id !== 'late') && <small>Если перепутали весь заказ, причины по отдельным позициям будут убраны.</small>}
          </>}
          {!wholeOrder && available.map(item => {
            const id = reason.id + ':' + item.id
            const quantity = quantities[id] ?? 0
            return <div className="position" key={item.id}>
              <label><input type="checkbox" checked={quantity > 0} onChange={event => {
                const next = event.target.checked ? 1 : 0
                setQuantities(previous => ({ ...previous, [id]: next }))
                setError('')
              }} /><span>{item.name}<small>В заказе {item.quantity} шт. · {price(item.price)}</small></span></label>
              {quantity > 0 && item.quantity > 1 && <select aria-label={'Количество — ' + item.name} value={quantity} onChange={event => {
                const next = Number(event.target.value)
                setQuantities(previous => ({ ...previous, [id]: next }))
              }}>{Array.from({ length: item.quantity }, (_, index) => <option key={index} value={index + 1}>{index + 1} шт.</option>)}</select>}
            </div>
          })}
          {!wholeOrder && available.length < items.length && (
            <small>{available.length ? 'Позиции с несовместимой причиной скрыты. Чтобы выбрать такую позицию здесь, снимите её отметку в другой группе.' : 'Все подходящие позиции уже отмечены для несовместимых причин. Снимите отметку в другой группе или уберите эту причину.'}</small>
          )}
          {isCommentReason(reason.id) && <label className="comment reason-comment">
            {reason.id === 'quality' ? 'Что не так со вкусом или качеством? · обязательно' : 'Опишите проблему · обязательно'}
            {reason.id === 'quality' && <small>Укажите блюдо и что вы заметили. Например: «Вок с курицей пересолен».</small>}
            <textarea id={'comment-' + reason.id} maxLength={500} required value={reasonComments[reason.id] ?? ''}
              onChange={event => {
                const value = event.target.value
                setReasonComments(previous => ({ ...previous, [reason.id]: value }))
                setError('')
              }} />
          </label>}
        </fieldset>
        })}
        {!requiresComments && <label className="comment">Комментарий по желанию
          <textarea maxLength={500} value={comment} disabled={pending} onChange={event => { setComment(event.target.value); setError('') }} />
        </label>}
        {showPhotos && <div className="attachments">
          <div className="photo-instructions">{photoInstruction ? 'Фото обязательно' : 'Фото поможет быстрее разобраться в проблеме'}
            {photoInstruction && <small>{photoInstruction}</small>}
            <small>До трёх фото JPEG, PNG или WebP, до 2 МБ каждое.</small>
          </div>
          <PhotoPicker required={Boolean(photoInstruction)} multiple disabled={pending || photos.length >= 3} onChange={addPhotos} />
          <small role="status">{photos.length ? 'Добавлено фото: ' + photos.length + ' из 3' : 'Фотографии ещё не добавлены'}</small>
          {photos.map((photo, index) => <div className="attachment" key={index}>
            <span>{photo.name}</span>
            <button type="button" className="secondary" disabled={pending} aria-label={'Убрать фото ' + photo.name}
              onClick={() => { setPhotos(previous => previous.filter((_, position) => position !== index)); setPhotoError('') }}>Убрать</button>
          </div>)}
          {photoError && <p className="error" role="alert">{photoError}</p>}
        </div>}
        <button className="primary" disabled={pending} onClick={currentResult ? showCurrentResult : showOptions}>
          {currentResult ? 'К статусу обращения' : pending ? 'Загружаем…' : 'Продолжить'}
        </button>
      </>}

      {!expired && step === 'options' && <>
        {groups ? <>
          {(selectedGroups.filter(group => group.options.length > 1 && !commonReview.includes(group)).length +
            (commonReview.length ? 1 : 0)) > 1 && <p>Выберите решение для каждой позиции. Затем подтвердите всё сразу.</p>}
          {hasMixedMoneyOptions && <aside className="next-note">
            <p>За один заказ можно получить либо баллы, либо деньги. Довоз можно выбрать отдельно.</p>
            {selectedMoneyTypes.size > 0 && <button className="secondary" type="button" disabled={pending || Boolean(reportKey.current)}
              onClick={() => setSelections(previous => Object.fromEntries(Object.entries(previous).filter(([, choice]) => !isMonetaryChoice(choice))))}>
              Сбросить выбор компенсации
            </button>}
          </aside>}
          {selectedGroups.filter(group => !automaticReviews.includes(group) && !commonReview.includes(group)).map(group => {
            const deferred = waitingForGroupedDelivery && group.choice === 'delivery'
            const groupReasons = group.reasons ?? [group.reason]
            const hasReviewOption = group.options.some(option => isGroupReview(option.id))
            const includesPositions = report.lines.some(line => groupReasons.includes(line.reason))
            const deliveryHint = canWaitForDelivery
              ? 'Для общего довоза с позициями на рассмотрении отметьте галочку ниже.'
              : ''
            return <fieldset className="choices compensation-group" key={group.reason} disabled={pending || Boolean(reportKey.current)}>
              <legend>{group.items}</legend>
              <small>{groupReasons.map(reasonLabel).join(', ')}</small>
              {automaticDelivery.length > 0 && includesPositions && hasReviewOption && !group.canRequestDelivery && (
                <small className="compensation-warning">Довоз этого блюда сейчас недоступен</small>
              )}
              {group.options.length === 1 ? <div className={deferred ? 'next-note awaiting-delivery' : 'next-note'}>
                {group.options[0].title}. {group.options[0].detail}
                {!deferred && group.options[0].id === 'delivery' && deliveryHint && <small className="compensation-warning">{deliveryHint}</small>}
              </div> : group.options.map(option => <label className={deferred && option.id === 'delivery' ? 'choice awaiting-delivery' : 'choice'} key={option.id}>
                  <input type="radio" name={'resolution-' + group.reason} checked={selections[group.reason] === option.id}
                    disabled={isMonetaryChoice(option.id) && selectedGroups.some(other => other !== group &&
                      isMonetaryChoice(other.choice) && other.choice !== option.id)}
                    onChange={() => setSelections(previous => ({ ...previous, [group.reason]: option.id }))} />
                  <span><strong>{option.title}</strong><small>{option.detail}</small>
                    {!deferred && option.id === 'delivery' && deliveryHint && <small className="compensation-warning">{deliveryHint}</small>}
                  </span>
                </label>)}
              {deferred && <small className="deferred-delivery-note">Дождитесь нашего решения</small>}
            </fieldset>
          })}
          {commonReview.length > 0 && <fieldset className="choices compensation-group" aria-label="Способ ответа" disabled={pending || Boolean(reportKey.current)}>
            <ul className="review-position-list">{commonReview.map(group => <li key={group.reason}>
              <strong>{group.items}</strong>
              <small>{(group.reasons ?? [group.reason]).map(reasonLabel).join(', ')}</small>
              {automaticDelivery.length > 0 && !group.canRequestDelivery && report.lines.some(line => (group.reasons ?? [group.reason]).includes(line.reason)) &&
                <small className="compensation-warning">Довоз этого блюда сейчас недоступен</small>}
            </li>)}</ul>
            {([{ id: 'review-offers', title: 'На проверку', preference: 'offers' },
              { id: 'review', title: 'Перезвоните мне', preference: 'callback' }] as const).map(option => <label key={option.id} className="choice">
              <input type="radio" name="common-review" checked={commonReviewChoice === option.id} onChange={() => setSelections(previous => ({
                ...previous, ...Object.fromEntries(commonReview.map(group => [
                  group.reason, option.id === 'review' && group.options.some(choice => choice.id === 'review') ? 'review' : 'review-offers',
                ])),
              }))} />
              <span><strong>{option.title}</strong><small>{guestWaitText(settings, option.preference)}</small></span>
            </label>)}
          </fieldset>}
          {automaticReviews.length > 0 && <aside className="next-note">
            {automaticReviews.map(group => <fieldset className="choices" aria-label={group.items} key={group.reason}>
              <strong>{group.items}</strong>
              <small>{(group.reasons ?? [group.reason]).map(reasonLabel).join(', ')}</small>
              {automaticDelivery.length > 0 && !group.canRequestDelivery && report.lines.some(line => (group.reasons ?? [group.reason]).includes(line.reason)) &&
                <small className="compensation-warning">Довоз этого блюда сейчас недоступен</small>}
            </fieldset>)}
            <p>{guestWaitText(settings, 'offers')}</p>
          </aside>}
          {canWaitForDelivery && <div className="deferred-delivery">
            <aside className="next-note" role="status">
              {waitingForGroupedDelivery
                ? <p>Проверим, сможем ли довезти все позиции вместе.</p>
                : <p>Довезти без рассмотрения можно только {automaticDeliveryItems}. Чтобы запросить общий довоз вместе с {pendingDeliveryItems}, выберите «Хочу довоз отмеченных и на рассмотрении» и дождитесь нашего решения.</p>}
              {selectedBonus > 0 && <p>За позиции, для которых вы выбрали баллы, начислим {selectedBonus} баллов сразу.</p>}
            </aside>
            <label className="choice">
              <input type="checkbox" checked={waitingForGroupedDelivery} disabled={pending || Boolean(reportKey.current)}
                onChange={event => {
                  const checked = event.target.checked
                  setWaitForDelivery(checked)
                  if (checked) setSelections(previous => {
                    const next = { ...previous }
                    for (const group of automaticDelivery) next[group.reason] = 'delivery'
                    return next
                  })
                }} />
              <span><strong>Хочу довоз отмеченных и на рассмотрении</strong></span>
            </label>
          </div>}
        </> : onlyOption ? <p>{onlyOption.detail}</p> : <>
          <p>Выберите подходящее решение.</p>
          <fieldset className="choices" disabled={pending || Boolean(reportKey.current) || Boolean(currentResult)}>
            <legend className="sr-only">Решение</legend>
            {options.map(option => <label className="choice" key={option.id}>
              <input type="radio" name="resolution" checked={optionId === option.id} onChange={() => setOptionId(option.id)} />
              <span><strong>{option.title}</strong><small>{option.detail}</small></span>
            </label>)}
          </fieldset>
        </>}
        <button className="primary" disabled={(!readyToConfirm && !currentResult) || pending} onClick={confirm}>
          {currentResult ? 'К статусу обращения' : pending ? 'Подтверждаем…' : error ? 'Повторить подтверждение'
            : awaitingReview || hasPendingGroup || waitingForGroupedDelivery ? 'Отправить обращение' : 'Подтвердить'}
        </button>

      </>}

      {!expired && step === 'result' && result && <>
        <div className="result-layout">
          <CompensationOutcome result={result} />
          {!!result.combined?.deliveredLines?.length && <section className="outcome-card" aria-label="Доставленные позиции">
            <h2>Довоз доставлен</h2>
            <ResultPositions lines={result.combined.deliveredLines} />
          </section>}
          {redelivery && <section className="outcome-card" aria-label="Довоз">
            <h2>Довоз</h2>
            <ResultPositions lines={result.combined?.deliveryLines ?? result.lines} wholeOrder={result.wholeOrder} />
            <strong>{redelivery.title}</strong>
            {result.positionDecisions?.filter(entry => entry.choice === 'delivery' && entry.note).map(entry =>
              <small key={entry.id}>{entry.positions} · {entry.note}</small>)}
            <p>{redeliveryStatus === 'waiting' && !replacementPoints ? 'Продолжаем искать курьера.' : redelivery.message}</p>
            {replacementPoints > 0 && (redeliveryStatus === 'waiting' || redeliveryStatus === 'delayed') &&
              (result.combined?.deliveryCanSwitchToBonus ?? result.permitted?.bonus) !== false && <>
                <button className="outline" disabled={pending} onClick={() =>
                  void run(async () => applyStatusUpdate(await api.claimRedeliveryBonus(view?.orderContext)), 'Не удалось начислить баллы. Попробуйте ещё раз.')
                }>Получить {replacementPoints} баллов вместо довоза</button>
                <small>При выборе баллов довоз отменится.</small>
              </>}
          </section>}
          {showReviewOutcome && <section className="outcome-card" aria-label="Проверка обращения">
            <h2>{reviewHeading}</h2>
            <ResultPositions lines={reviewLines(result)} wholeOrder={result.wholeOrder} reasons={reviewReasons(result) ?? []} />
            <p>{result.reviewOutcome?.message ?? result.waitText ?? result.option.result}</p>
            {!!result.requestedDelivery?.length && result.combined?.deliveryRequest && <small>Проверим, сможем ли довезти: {result.requestedDelivery.join(', ')}.</small>}
            {result.reviewPhotoReceived && !result.reviewOutcome && <small>Фото получили. Продолжаем проверку.</small>}
            {reviewStatus === 'photo-requested' && <div className="attachments">Добавить фото
              <small>JPEG, PNG или WebP, до 2 МБ.</small>
              <PhotoPicker disabled={pending} onChange={sendRequestedPhoto} />
            </div>}
            {isRevisionRequest(reviewStatus) && <>
              {result.comment && <p className="complaint-comment-text"><strong>Ваш комментарий:</strong> {result.comment}</p>}
              {result.clarifications?.map((message, index) => <p key={index}><strong>Ваше уточнение:</strong> {message}</p>)}
              <label className="comment">Что хотите уточнить?
                <textarea maxLength={500} value={revisionComment} disabled={pending} onChange={event => setRevisionComment(event.target.value)} />
              </label>
              {!result.lines.length && !result.wholeOrder && result.reasons?.includes('other') && order && <fieldset className="position-group" disabled={pending}>
                <legend>Уточните позицию, если проблема с блюдом</legend>
                {order.items.map(item => <label className="choice" key={item.id}>
                  <input type="checkbox" checked={revisionItems.includes(item.id)} onChange={event => setRevisionItems(previous =>
                    event.target.checked ? [...previous, item.id] : previous.filter(id => id !== item.id))} />{item.name}
                </label>)}
              </fieldset>}
              <div className="attachments">
                {reviewStatus === 'revision-photo-requested' && <strong>Новое фото обязательно</strong>}
                <PhotoPicker multiple required={reviewStatus === 'revision-photo-requested'} disabled={pending || revisionPhotos.length >= 3}
                  onChange={event => addPhotos(event, true)} />
                <small>Новых фото: {revisionPhotos.length} из 3</small>
                {revisionPhotos.map((photo, index) => <div className="attachment" key={index}><span>{photo.name}</span>
                  <button type="button" className="secondary" disabled={pending} aria-label={'Убрать фото ' + photo.name}
                    onClick={() => { setRevisionPhotos(previous => previous.filter((_, position) => position !== index)); setPhotoError('') }}>Убрать</button>
                </div>)}
                {photoError && <p className="error" role="alert">{photoError}</p>}
              </div>
              <button className="primary" disabled={pending || (reviewStatus === 'revision-photo-requested' && !revisionPhotos.length) ||
                (!revisionComment.trim() && !revisionPhotos.length && !revisionItems.length)}
                onClick={() => void run(async () => {
                  applyStatusUpdate(await api.submitClarification(revisionComment, revisionPhotos, revisionItems, view?.orderContext))
                  setRevisionComment(''); setRevisionPhotos([]); setRevisionItems([]); setPhotoError('')
                }, 'Не удалось отправить уточнение. Попробуйте ещё раз.')}>Отправить уточнение</button>
            </>}
            {reviewStatus === 'offers-ready' && <div className="choices">
              {(result.offeredCompensations ? result.offeredCompensations.includes('bonus') : result.permitted?.bonus !== false) && <button className="primary" disabled={pending} onClick={() =>
                void run(async () => applyStatusUpdate(await api.chooseReviewOffer('bonus', view?.orderContext)), 'Не удалось начислить баллы. Попробуйте ещё раз.')
              }>Получить {result.reviewPreferences?.points ?? 200} баллов</button>}
              {redeliveryItems(result, true) && (result.offeredCompensations ? result.offeredCompensations.includes('delivery') : result.permitted?.delivery) && <button className="outline" disabled={pending} onClick={() =>
                void run(async () => applyStatusUpdate(await api.chooseReviewOffer('delivery', view?.orderContext)), 'Не удалось оформить довоз. Попробуйте ещё раз.')
              }>{'Оформить довоз · ' + redeliveryItems(result, true)}</button>}
              {(result.offeredCompensations ? result.offeredCompensations.includes('refund') : result.permitted?.refund) && <button className="outline" disabled={pending} onClick={() =>
                void run(async () => applyStatusUpdate(await api.chooseReviewOffer('refund', view?.orderContext)), 'Не удалось оформить возврат. Попробуйте ещё раз.')
              }>Вернуть {reviewRefundAmount(result)} ₽</button>}
              {!result.offeredCompensations && result.permitted?.callback !== false && <button className="outline" disabled={pending} onClick={() =>
                void run(async () => applyStatusUpdate(await api.chooseReviewOffer('callback', view?.orderContext)), 'Не удалось заказать звонок. Попробуйте ещё раз.')
              }>Перезвоните мне</button>}
            </div>}
            {waitingForOffers && notificationText && <small>{notificationText}</small>}
          </section>}
          {declinedPositions.length > 0 && <section className="outcome-card" aria-label="Решения по позициям">
            <h2>Решения по позициям</h2>
            <ul className="outcome-positions">{declinedPositions.map(entry => <li key={entry.id}>
              <span><strong>{entry.positions}</strong>{entry.note && <small>{entry.note}</small>}</span>
              <span className="outcome-declined">В компенсации отказано</span>
            </li>)}</ul>
          </section>}
          {result.option.id === 'feedback' && <section className="outcome-card">
            <h2>Обращение закрыто</h2><p>{result.option.result}</p>
          </section>}
        </div>
        {!appMode && waitingForUpdate && <p className="return-note">Статус можно проверить по той же ссылке.</p>}
      </>}

      {!expired && error && <p className="error" role="alert">{error}</p>}
      {!expired && !order && error && <button className="primary" onClick={load}>Повторить загрузку</button>}
    </section>
    </div>
    {demoMode && <footer className="console-tester guest-tester" aria-label="Инструменты тестировщика">
      <button className="console-tester-toggle" type="button" aria-expanded={testerOpen} aria-controls="guest-tester"
        onClick={() => setTesterOpen(open => !open)}>Инструменты тестировщика <span aria-hidden="true">{testerOpen ? '−' : '+'}</span></button>
      {testerOpen && <div className="console-tester-content" id="guest-tester">
        <p className="console-tester-note">Тестовый заказ и настройки общие с кабинетом в этом браузере. «Назад» отменяет последнее действие в этой вкладке.</p>
        <div className="console-actions" aria-label="Управление демо">
          <button className="console-secondary" type="button" disabled={pending || !demoHistory.length} onClick={demoBack}>Назад</button>
          <button className="console-secondary" type="button" onClick={switchPresentation}>
            {appMode ? 'Переключиться в веб-версию' : 'Переключиться в версию для приложения'}
          </button>
          <label className="guest-tester-delay"><input type="checkbox" checked={simulateDelay}
            onChange={event => { if (view) rememberDemoStep(view); setSimulateDelay(event.target.checked) }} /> Показать начисление баллов за опоздание</label>
          <a className="console-tester-guest" href="?view=restaurant" target="_blank" rel="noreferrer">Кабинет управления ↗</a>
        </div>
        {step === 'result' && callbackPending && (
          <div className="demo-status-actions" aria-label="Звонок гостю">
            <button className="console-secondary" type="button" disabled={pending} onClick={() => void run(async () => {
              const overview = await api.restaurantAction('called', 'Уточнили детали с гостем.', true)
              if (overview.current.resolution) applyStatusUpdate(overview.current.resolution)
            }, 'Не удалось зафиксировать звонок.')}>Сымитировать звонок</button>
            {updateDemoReview && <button className="console-secondary" type="button" onClick={() => updateDemoResult(() => updateDemoReview('revision-requested'))}>Вернуть на доработку</button>}
            {updateDemoReview && result && canRequestClarificationPhoto(result) && <button className="console-secondary" type="button"
              onClick={() => updateDemoResult(() => updateDemoReview('revision-photo-requested'))}>Запросить фото</button>}
          </div>
        )}
        {step === 'result' && result?.option.id === 'review' && !result.reviewOutcome && !callbackPending && updateDemoReview && (
          <div className="demo-status-actions" aria-label="Проверка обращения">
            {(result.reviewPreferences?.preferred === 'offers' || (result.calledAt && result.permitted?.refund)) &&
              (result.permitted?.bonus !== false || result.permitted?.delivery || result.permitted?.refund)
              ? <button className="console-primary" onClick={() => updateDemoResult(() => updateDemoReview('offers-ready'))}>Сымитировать ответ</button>
              : result.permitted?.bonus !== false && <button className="console-primary" onClick={() => updateDemoResult(() => updateDemoReview('approved'))}>Рассмотрено · начислены баллы</button>}
            <button className="console-secondary" onClick={() => updateDemoResult(() => updateDemoReview('revision-requested'))}>Вернуть на доработку</button>
            {(canRequestReviewPhoto(result) || canRequestClarificationPhoto(result)) && <button className="console-secondary"
              onClick={() => updateDemoResult(() => updateDemoReview(canRequestReviewPhoto(result) ? 'photo-requested' : 'revision-photo-requested'))}>Запросить фото</button>}
            <button className="console-secondary" onClick={() => updateDemoResult(() => updateDemoReview('declined'))}>Показать отказ</button>
          </div>
        )}
        {step === 'result' && redelivery?.next && updateDemoRedelivery && (
          <div className="demo-status-actions" aria-label="Статус довоза">
            <button className="console-primary" disabled={pending} onClick={() => updateDemoResult(() => updateDemoRedelivery(redelivery.next!))}>
              {redeliveryStatuses[redelivery.next].title}
            </button>
            {(redeliveryStatus === 'created' || redeliveryStatus === 'searching') && <button className="console-secondary" disabled={pending}
              onClick={() => updateDemoResult(() => updateDemoRedelivery('waiting'))}>Курьер ещё не назначен</button>}
            {redeliveryStatus === 'on-way' && <button className="console-secondary" disabled={pending}
              onClick={() => updateDemoResult(() => updateDemoRedelivery('delayed'))}>Довоз задерживается</button>}
          </div>
        )}
        <div className="console-actions console-tester-resets">
          <button className="console-secondary console-full-reset" type="button" disabled={pending}
            onClick={restartOrder}>Начать демо заново</button>
        </div>
      </div>}
    </footer>}
  </main>
}

async function start() {
  const root = createRoot(document.getElementById('root')!)
  const restaurantMode = new URLSearchParams(location.search).get('view') === 'restaurant'
  try {
    if (import.meta.env.VITE_API_BASE_URL) {
      root.render(restaurantMode ? <RestaurantApp /> : <App />)
      return
    }
    const { demoFetch, restoreDemo, updateDemoReview, updateDemoRedelivery } = await import('./mocks')
    setDemoTransport(demoFetch)
    root.render(restaurantMode ? <RestaurantApp /> :
      <App demoMode restoreDemo={restoreDemo} updateDemoReview={updateDemoReview} updateDemoRedelivery={updateDemoRedelivery} />)
  } catch {
    root.render(<main className="shell"><p role="alert">Не удалось запустить демо. Обновите страницу через локальный сервер.</p></main>)
  }
}

void start()
