import { useEffect, useRef, useState, type ChangeEvent, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { api, ApiError, canRequestClarificationPhoto, canRequestReviewPhoto, complaintCommentRequired, incompatible, isRevisionRequest, reasonLabel, reasons, redeliveryItems, redeliveryStatuses, setDemoTransport, type Option, type OrderView, type Ratings, type Reason, type RedeliveryStatus, type Report, type Resolution, type ReviewStatus } from './api'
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
  ratings: Ratings
  selected: Reason[]
  quantities: Record<string, number>
  wholeOrder: boolean
  comment: string
  photos: Report['photos']
  options: Option[]
  optionId?: Option['id']
  editRatings: boolean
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

function App({ resetDemo, restoreDemo, updateDemoReview, updateDemoRedelivery }: {
  resetDemo?: () => void
  restoreDemo?: (view: OrderView) => void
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
  const [photos, setPhotos] = useState<Report['photos']>([])
  const [revisionPhotos, setRevisionPhotos] = useState<Report['photos']>([])
  const [revisionComment, setRevisionComment] = useState('')
  const [revisionItems, setRevisionItems] = useState<string[]>([])
  const [photoError, setPhotoError] = useState('')
  const [options, setOptions] = useState<Option[]>([])
  const [optionId, setOptionId] = useState<Option['id']>()
  const [pending, setPending] = useState(true)
  const [expired, setExpired] = useState(false)
  const [error, setError] = useState('')
  const [mapPreview, setMapPreview] = useState(false)
  const [demoHistory, setDemoHistory] = useState<DemoStep[]>([])
  const [editRatings, setEditRatings] = useState(false)
  const active = useRef(false)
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
  const redeliveryStatus = result?.option.id === 'delivery' ? result.redeliveryStatus ?? 'created' : undefined
  const redelivery = redeliveryStatus ? redeliveryStatuses[redeliveryStatus] : undefined
  const reviewStatus = result?.reviewOutcome?.status
  const onlyOption = options.length === 1 ? options[0] : undefined
  const effectiveOptionId = onlyOption?.id ?? optionId
  const awaitingReview = effectiveOptionId === 'review' || effectiveOptionId === 'review-offers' || effectiveOptionId === 'review-bonus'
  const lateOnly = selected.length === 1 && selected.includes('late')
  const [directLateBonus, setDirectLateBonus] = useState(false)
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
  const lateReason = reasons.find(reason => reason.id === 'late')!
  const otherReason = reasons.find(reason => reason.id === 'other')!
  const commonReasons = reasons.filter(reason => reason.id !== 'late' && reason.id !== 'other')
  const lateFirst = ratings.delivery === undefined || ratings.delivery <= 3
  const displayedReasons = (lateFirst ? [lateReason, ...commonReasons, otherReason] : [...commonReasons, lateReason, otherReason]).filter(reason => settings.rules[reason.id].enabled)
  const photoInstruction = restaurantPhotoInstruction(selected, settings)
  const otherSelected = selected.includes('other')
  const inlineReasons = guestEnabled && low && !editRatings && displayedReasons.length > 0
  const backStep: Step | undefined = step === 'reasons' ? 'order'
    : step === 'details' ? (inlineReasons ? 'order' : 'reasons')
    : step === 'options' && (currentResult || !reportKey.current) ? (lateOnly ? (inlineReasons ? 'order' : 'reasons') : 'details')
    : step === 'result' ? 'order' : undefined
  const hasRatings = Boolean(ratings.order || ratings.delivery || Object.keys(ratings.items).length)
  const report: Report = {
    reasons: selected,
    lines: selectedReasons.flatMap(reason => {
      if (reason.id === 'late' || (reason.id === 'wrong' && wholeOrder)) return []
      return (order?.items ?? []).flatMap(item => {
        const quantity = quantities[reason.id + ':' + item.id] ?? 0
        return quantity ? [{ reason: reason.id, itemId: item.id, quantity }] : []
      })
    }),
    wholeOrder: selected.includes('wrong') && wholeOrder,
    comment: comment.trim(),
    photos: showPhotos ? photos : [],
    needsReview: false,
  }

  function removeReason(id: Reason) {
    setSelected(previous => previous.filter(reason => reason !== id))
    setQuantities(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => !key.startsWith(id + ':'))))
    if (id === 'wrong') setWholeOrder(false)
    if (id === 'other') setComment('')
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
    }
  }

  function showOptions() {
    const missing = selectedReasons.find(reason =>
      reason.id !== 'other' && reason.id !== 'late' && !(reason.id === 'wrong' && report.wholeOrder) && !report.lines.some(line => line.reason === reason.id),
    )
    if (!selected.length) { setError('Вернитесь назад и выберите причину обращения.'); return }
    if (missing) { setError('Выберите позицию для причины «' + missing.label + '» или уберите эту причину.'); return }
    const commentInstruction = complaintCommentRequired(selected)
    if (commentInstruction && !report.comment) {
      setError(commentInstruction)
      document.getElementById('complaint-details-comment')?.focus()
      return
    }
    if (photoInstruction && !photos.length) { setError(photoInstruction); return }
    void run(async () => {
      setOptions(await api.options(report))
      setOptionId(undefined)
      navigate('options')
    }, 'Не удалось загрузить решения. Проверьте подключение к интернету и снова нажмите «Посмотреть варианты».')
  }

  function rememberDemoStep() {
    if (!restoreDemo || !view) return
    setDemoHistory(previous => [...previous, {
      step, view, ratings, selected, quantities, wholeOrder, comment, photos, options, optionId, editRatings,
    }])
  }

  function navigate(next: Step, record = true) {
    if (record && next !== step) rememberDemoStep()
    setError('')
    setStep(next)
  }

  function showCurrentResult() {
    navigate('result', false)
  }

  function goBack() {
    if (backStep) navigate(backStep, false)
  }

  function changeRating(next: Ratings) {
    if (editRatings || inlineReasons) setView(previous => previous?.ratings ? { ...previous, ratings: undefined } : previous)
    setRatings(next)
    setEditRatings(false)
  }

  function demoBack() {
    const previous = demoHistory.at(-1)
    if (step === 'order' && low && !editRatings && !currentResult) {
      setEditRatings(true)
      setError('')
      return
    }
    if (!previous || !restoreDemo) return
    const restored = { ...previous.view, settings: view?.settings, participating: view?.participating, loyalty: view?.loyalty,
      order: { ...previous.view.order, restaurant: view?.order.restaurant ?? previous.view.order.restaurant } }
    const rulesChanged = JSON.stringify(previous.view.settings) !== JSON.stringify(restored.settings)
    restoreDemo(restored)
    setView(restored)
    setRatings(previous.ratings)
    setSelected(previous.selected.filter(id => restored.settings?.rules[id].enabled !== false))
    setQuantities(previous.quantities)
    setWholeOrder(previous.wholeOrder)
    setComment(previous.comment)
    setPhotos(previous.photos)
    setOptions(rulesChanged ? [] : previous.options)
    setOptionId(rulesChanged ? undefined : previous.optionId)
    setEditRatings(previous.editRatings)
    setDemoHistory(history => history.slice(0, -1))
    reportKey.current = ''
    ratingAttempt.current = undefined
    setPhotoError('')
    navigate(rulesChanged && previous.step === 'options' ? 'details' : previous.step, false)
  }

  function updateDemoResult(update: () => OrderView) {
    if (!currentResult) return
    rememberDemoStep()
    setView(update())
  }

  function applyStatusUpdate(resolution: Resolution) {
    rememberDemoStep()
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
    void run(async () => applyStatusUpdate(await api.uploadReviewPhoto(await photoData(file))),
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
      else setError(issue instanceof ApiError && [400, 507].includes(issue.status) && issue.detail ? issue.detail : failure)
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
      navigate(loaded.resolution ? 'result' : 'order', false)
    }, 'Не удалось загрузить заказ. Попробуйте ещё раз.')
  }

  useEffect(load, [])
  useEffect(() => {
    let active = true
    setDirectLateBonus(false)
    if (lateOnly && guestEnabled && !currentResult && (step === 'reasons' || step === 'order')) {
      void api.options({ reasons: ['late'], lines: [], wholeOrder: false, comment: '', photos: [], needsReview: false })
        .then(options => { if (active) setDirectLateBonus(options.length === 1 && options[0].id === 'bonus') })
        .catch(() => undefined)
    }
    return () => { active = false }
  }, [lateOnly, guestEnabled, currentResult, settings, step])
  useEffect(() => {
    if (!resetDemo) return
    async function refresh(event: StorageEvent) {
      if (event.key === demoStorageKeys.sampleEdits || (!event.key?.startsWith(demoStorageKeys.order) && event.key !== demoStorageKeys.restaurant)) return
      try {
        const latest = await api.order()
        const orderChanged = latest.order.number !== view?.order.number
        setView(latest)
        if (orderChanged || event.key === demoStorageKeys.reset || (event.newValue === null && currentResult)) {
          setRatings(latest.ratings ?? { items: {} })
          setSelected([]); setQuantities({}); setWholeOrder(false); setComment(''); setPhotos([])
          setOptions([]); setOptionId(undefined); setDemoHistory([]); setEditRatings(false)
          reportKey.current = ''; ratingAttempt.current = undefined
          setStep(latest.resolution ? 'result' : 'order')
          return
        }
        if (latest.resolution) { setStep('result'); return }
        if (event.key === demoStorageKeys.restaurant) {
          setSelected(previous => previous.filter(id => latest.settings?.rules[id].enabled !== false))
          setRatings(previous => ({
            order: latest.settings?.orderRating === false ? undefined : previous.order,
            delivery: latest.settings?.deliveryRating === false ? undefined : previous.delivery,
            items: latest.settings?.itemRating === false ? {} : previous.items,
          }))
          setOptions([])
          setOptionId(undefined)
          if (step === 'options') { setStep('details'); setError('Ресторан обновил правила. Проверьте детали и запросите варианты снова.') }
        }
      } catch {
        setError('Не удалось обновить данные заказа. Обновите страницу.')
      }
    }
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [resetDemo, step, view?.order.number, currentResult])
  useEffect(() => { heading.current?.focus() }, [step, result?.reviewOutcome, redeliveryStatus, appMode])

  async function saveRating() {
    const payload = JSON.stringify(ratings)
    if (ratingAttempt.current?.payload !== payload) ratingAttempt.current = { payload, key: requestKey() }
    const saved = await api.rate(ratings, ratingAttempt.current.key)
    setView(previous => previous && { ...previous, ratings: saved })
    setEditRatings(false)
  }

  function submitRating() {
    void run(async () => {
      await saveRating()
      rememberDemoStep()
    }, 'Оценка не отправилась. Попробуйте ещё раз.')
  }

  function continueReport() {
    if (otherSelected && !comment.trim()) {
      setError('Опишите, что случилось, или уберите пункт «Другая проблема».')
      return
    }
    const shouldSave = low && (!savedRatings || editRatings)
    if (shouldSave || lateOnly) {
      void run(async () => {
        if (shouldSave) await saveRating()
        if (lateOnly) {
          const eligible = await api.options(report)
          if (eligible.length !== 1 || eligible[0].id !== 'bonus') {
            setOptions(eligible)
            setOptionId(undefined)
            navigate('options')
            return
          }
          reportKey.current ||= requestKey()
          const resolution = await api.resolve(report, 'bonus', reportKey.current)
          setView(previous => previous && { ...previous, resolution })
        }
        navigate(lateOnly ? 'result' : 'details')
      }, lateOnly ? 'Не удалось начислить баллы. Попробуйте ещё раз.' : 'Не удалось продолжить. Проверьте подключение и попробуйте ещё раз.')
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
      const setAttachments = forRevision ? setRevisionPhotos : setPhotos
      setAttachments(previous => [...previous, ...added])
    }, 'Не удалось прочитать фото. Попробуйте добавить его ещё раз.')
  }

  function confirm() {
    if (currentResult) { showCurrentResult(); return }
    if (!effectiveOptionId) return
    void run(async () => {
      reportKey.current ||= requestKey()
      const resolution = await api.resolve(report, effectiveOptionId, reportKey.current).catch(issue => {
        if (issue instanceof ApiError && [400, 507].includes(issue.status)) reportKey.current = ''
        throw issue
      }).catch(async issue => {
        if (issue instanceof ApiError && issue.status < 500) throw issue
        const accepted = await api.order().then(order => order.resolution, () => undefined)
        if (accepted) return accepted
        throw issue
      })
      setView(previous => previous && { ...previous, resolution })
      navigate('result')
    }, 'Не удалось подтвердить решение. Повторите попытку.')
  }

  const title = expired ? 'Ссылка больше не действует' : {
    order: !order || currentResult ? 'Ваш заказ' : savedRatings && !editRatings ? (low ? 'Расскажите, что пошло не так' : 'Спасибо за оценку!') : 'Как вам заказ?',
    reasons: 'Что пошло не так?',
    details: 'Уточните детали',
    options: onlyOption?.id === 'review' ? 'Обращение в ресторан' : onlyOption?.title ?? 'Как вам удобнее?',
    result: redelivery?.title ?? (isRevisionRequest(reviewStatus) ? 'Уточните детали обращения' : reviewStatus === 'photo-requested' ? 'Нужно фото' : reviewStatus === 'declined' ? 'В компенсации отказано'
      : reviewStatus === 'offers-ready' ? 'Варианты компенсации' : result?.reviewOutcome ? 'Обращение рассмотрено'
      : callbackPending ? result?.waitText ?? result?.option.result ?? 'Перезвоним для уточнения деталей' : result?.option.id === 'review'
      ? 'Обращение на проверке' : result?.option.id === 'feedback' ? 'Обращение закрыто'
        : result?.option.id === 'refund' ? 'Возврат оформлен' : 'Баллы начислены'),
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
    {otherSelected && <label className="comment">Что ещё случилось?
      <small>Опишите проблему: ресторану нужно понять, что проверить.</small>
      <textarea maxLength={500} required disabled={pending} value={comment} onChange={event => { setComment(event.target.value); setError('') }} />
    </label>}
    <button className="primary" disabled={!selected.length || pending} onClick={continueReport}>
      {pending ? 'Загружаем…' : lateOnly && directLateBonus
        ? 'Получить компенсацию ' + settings.latenessPoints + ' баллов' : 'Продолжить'}
    </button>
  </>

  const restaurantName = order?.restaurant ?? 'Ролл и Вок'
  const brandMark = <span className="brand-mark" aria-hidden="true">Р<span>✳</span>В</span>

  return <main className={appMode ? 'shell shell-app' : 'shell'} style={{ '--accent': settings.accent, '--accent-dark': settings.accent } as CSSProperties}>
    <div className={appMode ? 'app-surface' : undefined}>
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

      {expired && <p>Откройте заказ в приложении или на сайте ресторана, чтобы проверить доступные действия.</p>}
      {!expired && !order && pending && <p role="status">Загружаем заказ…</p>}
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
          {mapPreview && <small role="status">В рабочей версии здесь откроется карточка ресторана на картах. У тестового ресторана её пока нет.</small>}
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
        {selectedReasons.filter(reason => reason.id !== 'late' && !(wholeOrder && reason.id === 'other')).map(reason => {
          const items = order.items.filter(item => reason.kind === 'any' || item.kind === reason.kind)
          const available = items.filter(item => !report.lines.some(line => line.itemId === item.id && incompatible(reason.id, line.reason)))
          return <fieldset className="position-group" key={reason.id} disabled={pending} aria-labelledby={'reason-' + reason.id}>
          <div className="reason-heading">
            <h2 id={'reason-' + reason.id}>{reason.label}</h2>
            <button type="button" className="remove-reason" aria-label={'Убрать причину «' + reasonLabel(reason.id) + '»'} onClick={() => removeDetailsReason(reason.id)}>Убрать</button>
          </div>
          {reason.id === 'other' && <small>Если проблема с конкретным блюдом, отметьте его. Ресторан сможет предложить довоз этой позиции.</small>}
          {reason.id === 'wrong' && <>
            <label className="choice"><input type="checkbox" checked={wholeOrder} onChange={event => setWrongOrder(event.target.checked)} />Перепутали весь заказ</label>
            {selectedReasons.some(entry => entry.id !== 'wrong' && entry.id !== 'other' && entry.id !== 'late') && <small>Если перепутали весь заказ, причины по отдельным позициям будут убраны.</small>}
          </>}
          {!(reason.id === 'wrong' && wholeOrder) && available.map(item => {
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
          {!(reason.id === 'wrong' && wholeOrder) && available.length < items.length && (
            <small>{available.length ? 'Позиции с несовместимой причиной скрыты. Чтобы выбрать такую позицию здесь, снимите её отметку в другой группе.' : 'Все подходящие позиции уже отмечены для несовместимых причин. Снимите отметку в другой группе или уберите эту причину.'}</small>
          )}
        </fieldset>
        })}
        {otherSelected && wholeOrder && <div className="reason-heading other-heading">
          <h2>Другая проблема</h2>
          <button className="remove-reason" type="button" disabled={pending} aria-label="Убрать причину «Другая проблема»" onClick={() => removeDetailsReason('other')}>Убрать</button>
        </div>}
        {selected.includes('late') && <div className="reason-heading other-heading">
          <h2>Опоздали</h2>
          <button className="remove-reason" type="button" disabled={pending} aria-label="Убрать причину «Опоздали»" onClick={() => removeDetailsReason('late')}>Убрать</button>
        </div>}
        <label className="comment">{selected.includes('quality') ? 'Что не так со вкусом или качеством? · обязательно' : otherSelected ? 'Описание другой проблемы' : 'Комментарий по желанию'}
          {selected.includes('quality') ? <small>Укажите блюдо и что вы заметили. Например: «Вок с курицей пересолен».</small> : otherSelected && <small>Ресторану нужно понять, что проверить.</small>}
          <textarea id="complaint-details-comment" maxLength={500} required={Boolean(complaintCommentRequired(selected))} value={comment} disabled={pending} onChange={event => { setComment(event.target.value); setError('') }} />
        </label>
        {showPhotos && <div className="attachments">
          <div>{photoInstruction ? 'Фото обязательно' : 'Фото поможет быстрее разобраться в проблеме'}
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
          {currentResult ? 'К статусу обращения' : pending ? 'Загружаем…' : 'Посмотреть варианты'}
        </button>
      </>}

      {!expired && step === 'options' && <>
        {selected.includes('late') && !lateOnly && bonusEnabled && settings.rules.late.bonus && settings.latenessPoints > 0 &&
          <p>За опоздание можно получить ещё {settings.latenessPoints} баллов в пределах лимитов ресторана.</p>}
        {onlyOption ? <p>{onlyOption.detail}</p> : <>
          <p>Выберите подходящее решение.</p>
          <fieldset className="choices" disabled={pending || Boolean(reportKey.current) || Boolean(currentResult)}>
            <legend className="sr-only">Решение</legend>
            {options.map(option => <label className="choice" key={option.id}>
              <input type="radio" name="resolution" checked={optionId === option.id} onChange={() => setOptionId(option.id)} />
              <span><strong>{option.title}</strong><small>{option.detail}</small></span>
            </label>)}
          </fieldset>
        </>}
        <button className="primary" disabled={(!effectiveOptionId && !currentResult) || pending} onClick={confirm}>
          {currentResult ? 'К статусу обращения' : pending ? 'Подтверждаем…' : error ? 'Повторить подтверждение'
            : onlyOption?.id === 'review' ? 'Передать в ресторан' : 'Подтвердить'}
        </button>
        {awaitingReview && !currentResult && <aside className="next-note">
          <strong>Что дальше</strong>
          <p>{guestWaitText(settings, effectiveOptionId === 'review' ? 'callback' : effectiveOptionId === 'review-offers' ? 'offers' : undefined)}</p>
        </aside>}
      </>}

      {!expired && step === 'result' && result && <>
        {!callbackPending && <p>{redelivery?.message ?? result.reviewOutcome?.message ?? result.waitText ?? result.option.result}</p>}
        {redelivery && redeliveryItems(result) && <p>В довозе: {redeliveryItems(result)}</p>}
        {result.originalLatenessBonus && <p>За опоздание исходного заказа начислили {result.latenessPoints ?? 200} баллов.</p>}
        {result.reviewPhotoReceived && !result.reviewOutcome && <p>Фото получили. Продолжаем проверку.</p>}
        {reviewStatus === 'photo-requested' && <div className="attachments">Добавить фото
          <small>JPEG, PNG или WebP, до 2 МБ.</small>
          <PhotoPicker disabled={pending} onChange={sendRequestedPhoto} />
        </div>}
        {isRevisionRequest(reviewStatus) && <>
          {result.comment && <p><strong>Ваш первый комментарий:</strong> {result.comment}</p>}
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
              applyStatusUpdate(await api.submitClarification(revisionComment, revisionPhotos, revisionItems))
              setRevisionComment(''); setRevisionPhotos([]); setRevisionItems([]); setPhotoError('')
            }, 'Не удалось отправить уточнение. Попробуйте ещё раз.')}>Отправить уточнение</button>
        </>}
        {reviewStatus === 'offers-ready' && <div className="choices">
          {(result.offeredCompensations ? result.offeredCompensations.includes('bonus') : result.permitted?.bonus !== false) && <button className="primary" disabled={pending} onClick={() =>
            void run(async () => applyStatusUpdate(await api.chooseReviewOffer('bonus')), 'Не удалось начислить баллы. Попробуйте ещё раз.')
          }>Получить {result.reviewPreferences?.points ?? 200} баллов</button>}
          {redeliveryItems(result) && (result.offeredCompensations ? result.offeredCompensations.includes('delivery') : result.permitted?.delivery) && <button className="outline" disabled={pending} onClick={() =>
            void run(async () => applyStatusUpdate(await api.chooseReviewOffer('delivery')), 'Не удалось оформить довоз. Попробуйте ещё раз.')
          }>{redeliveryItems(result) ? 'Оформить довоз · ' + redeliveryItems(result) : 'Оформить довоз'}</button>}
          {(result.offeredCompensations ? result.offeredCompensations.includes('refund') : result.permitted?.refund) && <button className="outline" disabled={pending} onClick={() =>
            void run(async () => applyStatusUpdate(await api.chooseReviewOffer('refund')), 'Не удалось оформить возврат. Попробуйте ещё раз.')
          }>Вернуть {result.refundAmount} ₽</button>}
          {!result.offeredCompensations && result.permitted?.callback !== false && <button className="outline" disabled={pending} onClick={() =>
            void run(async () => applyStatusUpdate(await api.chooseReviewOffer('callback')), 'Не удалось заказать звонок. Попробуйте ещё раз.')
          }>Перезвоните мне</button>}
        </div>}
        {result.redeliveryBonus && result.option.id === 'delivery' && <p>За ожидание начислили {result.delayPoints ?? 200} баллов.</p>}
        {(redeliveryStatus === 'waiting' || redeliveryStatus === 'delayed') && result.permitted?.bonus !== false && (<>
            <button className="outline" disabled={pending} onClick={() =>
              void run(async () => applyStatusUpdate(await api.claimRedeliveryBonus()), 'Не удалось начислить баллы. Попробуйте ещё раз.')
            }>Получить {redeliveryStatus === 'waiting' ? 200 : result.redeliveryMealPoints ?? 200} баллов вместо довоза</button>
            <small>При выборе баллов довоз отменится.</small>
          </>)}
        {(result.lines.length > 0 || result.wholeOrder) && <ul className="result-items">
          {result.wholeOrder && <li>Перепутали весь заказ</li>}
          {result.lines.map(line => <li key={line.reason + ':' + line.item}><span>{line.item}</span><strong>{line.quantity} шт.</strong></li>)}
        </ul>}
        {waitingForOffers && <p className="return-note">{notificationText}</p>}
        {!appMode && waitingForUpdate && <p className="return-note">Статус можно проверить по той же ссылке.</p>}
      </>}

      {!expired && error && <p className="error" role="alert">{error}</p>}
      {!expired && !order && error && <button className="primary" onClick={load}>Повторить загрузку</button>}
    </section>
    </div>
    <footer className="demo-controls">
      {resetDemo && <>
        <p className="demo-label">Демо · тестовый заказ</p>
        <div className="demo-toolbar" aria-label="Управление демо">
          <button className="outline" type="button" disabled={pending || (!demoHistory.length && !(step === 'order' && inlineReasons && !currentResult))} onClick={demoBack}>Назад</button>
          <button className="outline" type="button" disabled={pending} onClick={() => { resetDemo(); location.reload() }}>Начать демо заново</button>
        </div>
        {step === 'result' && callbackPending && (
          <div className="demo-status-actions" aria-label="Звонок ресторана">
            <button className="outline" type="button" disabled={pending} onClick={() => void run(async () => {
              const overview = await api.restaurantAction('called', 'Уточнили детали с гостем.', true)
              if (overview.current.resolution) applyStatusUpdate(overview.current.resolution)
            }, 'Не удалось зафиксировать звонок.')}>Сымитировать звонок ресторана</button>
            {updateDemoReview && <button className="outline" type="button" onClick={() => updateDemoResult(() => updateDemoReview('revision-requested'))}>Вернуть на доработку</button>}
            {updateDemoReview && result && canRequestClarificationPhoto(result) && <button className="outline" type="button"
              onClick={() => updateDemoResult(() => updateDemoReview('revision-photo-requested'))}>Вернуть на доработку с запросом фото</button>}
          </div>
        )}
        {step === 'result' && result?.option.id === 'review' && !result.reviewOutcome && !callbackPending && updateDemoReview && (
          <div className="demo-status-actions" aria-label="Проверка рестораном">
            {(result.reviewPreferences?.preferred === 'offers' || (result.calledAt && result.permitted?.refund)) &&
              (result.permitted?.bonus !== false || result.permitted?.delivery || result.permitted?.refund)
              ? <button className="primary" onClick={() => updateDemoResult(() => updateDemoReview('offers-ready'))}>Показать варианты компенсации</button>
              : result.permitted?.bonus !== false && <button className="primary" onClick={() => updateDemoResult(() => updateDemoReview('approved'))}>Рассмотрено · начислены баллы</button>}
            <button className="outline" onClick={() => updateDemoResult(() => updateDemoReview('revision-requested'))}>Вернуть на доработку</button>
            {canRequestClarificationPhoto(result) && <button className="outline"
              onClick={() => updateDemoResult(() => updateDemoReview('revision-photo-requested'))}>Вернуть на доработку с запросом фото</button>}
            {canRequestReviewPhoto(result) && <button className="outline" onClick={() => updateDemoResult(() => updateDemoReview('photo-requested'))}>Запросить фото</button>}
            <button className="outline" onClick={() => updateDemoResult(() => updateDemoReview('declined'))}>Показать отказ</button>
          </div>
        )}
        {step === 'result' && redelivery?.next && updateDemoRedelivery && (
          <div className="demo-status-actions" aria-label="Статус довоза">
            <button className="primary" disabled={pending} onClick={() => updateDemoResult(() => updateDemoRedelivery(redelivery.next!))}>
              {redeliveryStatuses[redelivery.next].title}
            </button>
            {(redeliveryStatus === 'created' || redeliveryStatus === 'searching') && <button className="outline" disabled={pending}
              onClick={() => updateDemoResult(() => updateDemoRedelivery('waiting'))}>Курьер ещё не назначен</button>}
            {redeliveryStatus === 'on-way' && <button className="outline" disabled={pending}
              onClick={() => updateDemoResult(() => updateDemoRedelivery('delayed'))}>Довоз задерживается</button>}
          </div>
        )}
        <button className="outline demo-switch" type="button" onClick={switchPresentation}>
          {appMode ? 'Переключиться в веб-версию' : 'Переключиться в версию для приложения'}
        </button>
        <a className="secondary" href="?view=restaurant" target="_blank" rel="noreferrer">Кабинет ресторана ↗</a>
        <details className="demo-rules">
          <summary>Правила и проверка</summary>
          <h3>Оценка заказа и доставки</h3>
          <ul>
            <li>При оценке до {settings.ratingThreshold} включительно причины открываются сразу. Стрелка гостя возвращает к звёздам и раскрытым причинам, сохраняя выбор.</li>
            <li>«Опоздали» стоит первым при оценке доставки 1–3 или без оценки доставки. При 4–5 пункт стоит перед «Другая проблема».</li>
            <li>Отзыв на картах предлагаем после отправки пятёрки за заказ, доставку или оба пункта. Если оценены оба пункта, оба должны получить 5. Низкая оценка блюда открывает список причин.</li>
          </ul>
          <h3>Компенсация и довоз</h3>
          <ul>
            <li>За опоздание предусмотрено {bonusEnabled && settings.rules.late.bonus ? settings.latenessPoints + ' баллов в пределах лимитов' : 'рассмотрение по правилам точки, баллы отключены'}.</li>
            <li>Соусы и приборы считаются отдельно, по {settings.pointsPerPair} баллов за каждые начатые две единицы. Коэффициент за блюдо — {settings.bonusMultiplier} баллов за рубль.</li>
            <li>Довоз начинается с подбора курьера. В панели демо можно назначить курьера, отправить его в путь, показать задержку или завершить доставку.</li>
            <li>При задержке в пути начисляется {bonusEnabled ? settings.redeliveryDelayPoints : 0} баллов за ожидание. Если баллы доступны, можно отменить довоз в обмен на баллы за позиции.</li>
          </ul>
          <h3>Проверка рестораном и фото</h3>
          <ul>
            <li>Срок ответа — {settings.replyMinutes} мин. Окно обращения — {settings.windowMinutes} мин. Уведомления об ожидаемом решении — {[
              smsReady && settings.channels.includes('sms') && 'SMS', settings.channels.includes('push') && 'пуш',
            ].filter(Boolean).join(', ') || 'выключены'}.</li>
            {displayedReasons.map(({ id, label }) => {
              const rule = settings.rules[id]
              const options = [rule.bonus && bonusEnabled && 'баллы', rule.refund && 'возврат денег', rule.delivery && 'довоз', rule.callback && 'звонок'].filter(Boolean).join(', ')
              return <li key={id}>{label} — {rule.handling === 'automatic' ? 'автоматически, если позволяют лимиты и тайминги' : 'проверка'}.
                {' '}Фото {rule.photo === 'required' ? 'обязательно' : rule.photo === 'optional' ? 'по желанию' : 'скрыто'}. {options || 'Ручное рассмотрение'}.</li>
            })}
          </ul>
          <h3>Управление демо</h3>
          <ul>
            <li>Кнопка «Назад» в панели тестировщика откатывает шаг и его результат. «Начать демо заново» сбрасывает тестовый заказ.</li>
          </ul>
        </details>
      </>}
    </footer>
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
    const { demoFetch, resetDemo, restoreDemo, updateDemoReview, updateDemoRedelivery } = await import('./mocks')
    setDemoTransport(demoFetch)
    root.render(restaurantMode ? <RestaurantApp /> :
      <App resetDemo={resetDemo} restoreDemo={restoreDemo} updateDemoReview={updateDemoReview} updateDemoRedelivery={updateDemoRedelivery} />)
  } catch {
    root.render(<main className="shell"><p role="alert">Не удалось запустить демо. Обновите страницу через локальный сервер.</p></main>)
  }
}

void start()
