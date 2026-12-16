import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { api, awardedPoints, availableCompensations, canRequestClarificationPhoto, canRequestReviewPhoto, isItemEligible, orderCompensationRoom, reasonLabel, reasons, redeliveryItems, redeliveryStatuses, reviewLines, reviewRefundAmount, type CompensationChoice, type Reason, type RestaurantOverview } from './api'
import { callRequired, caseHandle, demoCompletedPilot, demoPoints, groupLabels, demoStatus, demoStorageKeys, guestWaitText, importedDemoPoints, needsRestaurantAction, needsRiskReview, percentageReasons, pilotPhase, readyPilotGroups, usableChannels, initialSettings, type Channel, type ComplaintRule, type NetworkScenario, type PilotGroup, type PointId, type RestaurantSettings, type RestaurantState } from './restaurant-settings'
import { reportDate } from './demo-statistics'
import { PilotResults } from './pilot-results'
import './restaurant.css'

const sections = ['Подключение', 'Оценка и каналы', 'Правила компенсаций', 'Команда и пилот', 'Обращения', 'Результаты', 'Результаты пилота'] as const
const channels: Record<Channel, string> = { sms: 'SMS', push: 'Пуш в приложении', tracking: 'Кнопка в трекинге' }
const guestUrl = new URL('./', location.href).pathname
const statuses = ['Все', 'На проверке', 'В работе', 'Ждём уточнений', 'Ждём фото', 'Ждём выбор гостя', 'Довоз', 'Доставлено', 'Решено', 'Возврат оформлен', 'Отказ']
const channelHelp: Record<Channel, string> = {
  sms: 'Гость получает SMS со ссылкой на веб-оценку заказа.',
  push: 'Приглашение открывает экран оценки в приложении ресторана.',
  tracking: 'После доставки в карточке заказа доступна кнопка «Оценить заказ». Задержка SMS и пуша на эту кнопку не влияет.',
}

function deadlineTime(dueAt?: string) {
  const parsed = Date.parse(dueAt ?? '')
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY
}

function overdueLabel(remaining: number) {
  const minutes = Math.floor(-remaining / 60000)
  return minutes > 0 ? 'Срок ответа просрочен на ' + minutes + ' мин.' : 'Срок ответа просрочен менее чем на минуту'
}

function Info({ children }: { children: string }) {
  const id = useId()
  return <span className="console-info" tabIndex={0} aria-label="Пояснение" aria-describedby={id}>i
    <span id={id} role="tooltip">{children}</span>
  </span>
}

function comparable(state: RestaurantState) {
  const { sampleTimersStartedAt, ...settingsState } = state
  return JSON.stringify({ ...settingsState, settings: { ...state.settings, channels: [...state.settings.channels].sort() } }, (_, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([first], [second]) => first.localeCompare(second)))
      : value)
}

const compensationFields = {
  reasons: ['rules'],
  limits: ['windowMinutes', 'minColdDelayMinutes', 'bonusMultiplier', 'sauceBonusPerPair', 'sauceRefundPerPair',
    'redeliveryDelayPoints', 'orderLimit', 'guestLimit', 'refundOrderLimit', 'refundGuestLimit', 'bonusPercent', 'refundPercent'],
} as const satisfies Record<string, readonly (keyof RestaurantSettings)[]>
type CompensationSection = keyof typeof compensationFields

function compensationSettings(settings: RestaurantSettings, section: CompensationSection) {
  return Object.fromEntries(compensationFields[section].map(key => [key, settings[key]])) as Partial<RestaurantSettings>
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="console-panel"><h2>{title}</h2>{children}</section>
}

function Toggle({ label, checked, onChange, help, disabled }: { label: string; checked: boolean; onChange: (value: boolean) => void; help?: string; disabled?: boolean }) {
  return <label className="console-toggle"><input type="checkbox" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
    <span className="console-field-caption"><span>{label}</span>{help && <Info>{help}</Info>}</span></label>
}

export function RestaurantApp() {
  const [section, setSection] = useState<(typeof sections)[number]>('Подключение')
  const [data, setData] = useState<RestaurantOverview>()
  const [draft, setDraft] = useState<RestaurantState>()
  const [notice, setNotice] = useState('')
  const [savedCompensationSections, setSavedCompensationSections] = useState<Partial<Record<CompensationSection, boolean>>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [key, setKey] = useState('')
  const [smsKey, setSmsKey] = useState('')
  const [smsFeedback, setSmsFeedback] = useState('')
  const [connecting, setConnecting] = useState(false)
  const [connectionFeedback, setConnectionFeedback] = useState<{ message: string; error?: boolean }>()
  const [reason, setReason] = useState<Reason>('missing-extra')
  const [sampleItem, setSampleItem] = useState('')
  const [sampleQuantity, setSampleQuantity] = useState(1)
  const [sampleDelay, setSampleDelay] = useState(20)
  const [samplePhoto, setSamplePhoto] = useState(false)
  const [sampleWhole, setSampleWhole] = useState(false)
  const [test, setTest] = useState<Awaited<ReturnType<typeof api.testRestaurantRule>>>()
  const [testError, setTestError] = useState('')
  const [testing, setTesting] = useState(false)
  const [manager, setManager] = useState(true)
  const [note, setNote] = useState('')
  const [callCaseId, setCallCaseId] = useState('')
  const [callDetails, setCallDetails] = useState('')
  const [directCompensation, setDirectCompensation] = useState<CompensationChoice | ''>('')
  const [customPoints, setCustomPoints] = useState('')
  const [customRefund, setCustomRefund] = useState('')
  const [offerSelection, setOfferSelection] = useState<CompensationChoice[]>()
  const [filter, setFilter] = useState('Все')
  const [reasonFilter, setReasonFilter] = useState('')
  const [caseId, setCaseId] = useState('')
  const [queue, setQueue] = useState<'work' | 'open' | 'history'>('work')
  const [caseLimit, setCaseLimit] = useState(20)
  const [limitTab, setLimitTab] = useState<'bonus' | 'refund'>('bonus')
  const [testerOpen, setTesterOpen] = useState(false)
  const [period, setPeriod] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [pointFilter, setPointFilter] = useState('all')
  const [now, setNow] = useState(Date.now())
  const savedRef = useRef<RestaurantState | undefined>(undefined)

  function clearTest() {
    setTest(undefined)
    setTestError('')
  }

  useEffect(() => {
    let active = true
    async function refresh() {
      try {
        const next = await api.restaurant()
        if (active) {
          const previous = savedRef.current
          savedRef.current = next.state
          setData(next)
          setDraft(editing => !editing || !previous || comparable(editing) === comparable(previous) ? next.state : editing)
        }
      } catch {
        if (active) setError('Не удалось загрузить кабинет. Обновите страницу.')
      }
    }
    function sync(event: StorageEvent) {
      if (event.key?.startsWith(demoStorageKeys.order) || event.key === demoStorageKeys.restaurant) void refresh()
    }
    void refresh()
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    window.addEventListener('storage', sync)
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('storage', sync) }
  }, [])

  async function perform(action: () => Promise<void>, success?: string) {
    if (busy) return
    setBusy(true); setError(''); setNotice('')
    try { await action(); setNotice(success ?? '') }
    catch (issue) { setError(issue instanceof Error && 'detail' in issue && typeof issue.detail === 'string' ? issue.detail
      : 'Локальное демо не ответило. Обновите страницу и повторите действие.') }
    finally { setBusy(false) }
  }

  if (!draft || !data) return <main className="console-loading">{error || 'Загружаем кабинет…'}</main>
  const settings = draft.settings
  const saved = data.state
  const connected = saved.connection !== 'unconnected'
  const activeSection = connected ? section : 'Подключение'
  const imported = importedDemoPoints(saved.connection)
  const changed = comparable(draft) !== comparable(saved)
  const orders = [data.current, ...data.archive]
  const cases = orders.filter(view => view.resolution && imported.some(point => point.id === view.pointId)).map(view => ({ view, id: caseHandle(view) }))
  const work = cases.filter(({ view }) => needsRestaurantAction(view.resolution!) && (manager || !view.resolution!.needsManager))
  const open = cases.filter(({ view }) => !work.some(item => item.view === view) && ['На проверке','В работе','Ждём фото','Ждём уточнений','Ждём выбор гостя','Довоз'].includes(demoStatus(view.resolution!)))
  const history = cases.filter(({ view }) => ['Решено','Отказ','Доставлено','Возврат оформлен'].includes(demoStatus(view.resolution!)))
  const completedRefunds = history.filter(({ view }) => view.resolution?.refundReceived)
  const displayedCases = (queue === 'work' ? work : queue === 'open' ? open : history)
    .filter(item => (filter === 'Все' || (filter === 'Возврат оформлен' ? item.view.resolution!.refundReceived : demoStatus(item.view.resolution!) === filter)) && (!reasonFilter || item.view.resolution!.reasons?.includes(reasonFilter as Reason)))
    .sort((a, b) => {
      const first = a.view.resolution!
      const second = b.view.resolution!
      return queue === 'work'
        ? (deadlineTime(first.dueAt) - deadlineTime(second.dueAt)) || (deadlineTime(first.acceptedAt) - deadlineTime(second.acceptedAt))
        : Date.parse(second.updatedAt ?? '') - Date.parse(first.updatedAt ?? '')
    })
  const orderView = cases.find(item => item.id === caseId)?.view ?? displayedCases[0]?.view
  const resolution = orderView?.resolution
  const timing = resolution?.deliveryTimingCheck
  const waiting = resolution && needsRestaurantAction(resolution)
  const canAct = waiting && (manager || !resolution?.needsManager)
  const mustCall = Boolean(resolution && callRequired(resolution))
  const canCall = canAct && !resolution?.calledAt
  const canDeclineWithoutCalling = manager && Boolean(resolution?.networkRisk?.confirmedAbuse)
  const onlyCall = mustCall && !canDeclineWithoutCalling
  const callOpen = Boolean(canCall && (onlyCall || (orderView && caseHandle(orderView) === callCaseId)))
  const phone = orderView?.restaurantContactPhone?.replace(/[\s()-]/g, '')
  const callablePhone = phone && /^\+?\d{7,15}$/.test(phone) ? phone : undefined
  const room = resolution && orderView ? orderCompensationRoom(resolution, orderView.order, saved.settings) : { bonus: 0, refund: 0 }
  const compensationOptions = resolution ? availableCompensations(resolution, room) : []
  const offerAfterReview = resolution?.reviewPreferences?.preferred === 'offers' ||
    compensationOptions.includes('refund') ||
    (resolution?.reviewPreferences?.preferred === 'callback' && Boolean(resolution.calledAt && (resolution.permitted?.delivery || resolution.permitted?.refund)))
  const selectedCompensations = compensationOptions.filter(choice => !offerSelection || offerSelection.includes(choice))
  const recommendedPoints = Math.min(room.bonus, resolution?.reviewPreferences?.points ?? 200)
  const recommendedRefund = Math.min(room.refund, resolution ? reviewRefundAmount(resolution) ?? 0 : 0)
  const invalidPoints = Boolean(customPoints) && (!Number.isInteger(Number(customPoints)) || Number(customPoints) < 1 || Number(customPoints) > room.bonus)
  const refundValue = Number(customRefund)
  const invalidRefund = customRefund === '' ? recommendedRefund <= 0 : (!Number.isFinite(refundValue) || refundValue <= 0 ||
    Math.abs(refundValue * 100 - Math.round(refundValue * 100)) > 0.000001 || refundValue > room.refund)
  const directAmountInvalid = (directCompensation === 'bonus' && invalidPoints) || (directCompensation === 'refund' && invalidRefund)
  const redelivery = resolution?.redeliveryStatus ?? 'searching'
  const nextStatus = resolution && (resolution.option.id === 'delivery' || resolution.redeliveryStatus) ? redeliveryStatuses[redelivery].next : undefined
  const reviewOpen = resolution?.option.id === 'review' && !['approved', 'declined'].includes(resolution.reviewOutcome?.status ?? '')
  const deliveryScope = resolution?.combined?.deliveryRequest
  const deliveryItems = resolution && compensationOptions.includes('delivery') ? redeliveryItems(resolution, true) : ''
  const reviewItems = resolution ? reviewLines(resolution).map(line => line.item).filter((item, index, list) => list.indexOf(item) === index).join(', ') : ''
  const remainingTime = deadlineTime(resolution?.dueAt) - now
  const overdue = work.filter(({ view }) => view.resolution?.dueAt && Date.parse(view.resolution.dueAt) <= now).length
  const dueSoon = work.filter(({ view }) => {
    const remaining = Date.parse(view.resolution?.dueAt ?? '') - now
    return remaining > 0 && remaining <= 3 * 60000
  }).length
  const hasBonus = reasons.some(({ id }) => settings.rules[id].enabled && settings.rules[id].bonus)
  const hasRedelivery = reasons.some(({ id }) => settings.rules[id].enabled && settings.rules[id].delivery)
  const hasAutomaticBonus = reasons.some(({ id }) => settings.rules[id].enabled && settings.rules[id].bonus && settings.rules[id].handling === 'automatic')
  const hasAutomaticRefund = reasons.some(({ id }) => settings.rules[id].enabled && settings.rules[id].refund && settings.rules[id].handling === 'automatic')
  const coldAutomatic = settings.rules.cold.enabled && settings.rules.cold.handling === 'automatic'
  const sampleItems = data.current.order.items.filter(item => isItemEligible(reason, item))
  const sampleSelection = sampleItems.find(item => item.id === sampleItem) ?? sampleItems[0]
  const sampleNeedsItem = reason !== 'late' && reason !== 'other' && !(reason === 'wrong' && sampleWhole)
  const pilotReady = usableChannels(draft).length > 0 && Boolean(settings.operator.trim()) &&
    reasons.some(item => settings.rules[item.id].enabled) && readyPilotGroups({ ...draft, connection: saved.connection })

  function edit<K extends keyof RestaurantSettings>(field: K, value: RestaurantSettings[K]) {
    setDraft(previous => previous && { ...previous, settings: { ...previous.settings, [field]: value } })
    clearTest()
  }

  function textField(label: string, field: 'brand' | 'orderQuestion' | 'deliveryQuestion' | 'operator' | 'shiftStart' | 'shiftEnd' | 'accent', type = 'text') {
    return <label>{label}<input type={type} required value={settings[field]} onChange={event => edit(field, event.target.value)} /></label>
  }

  function numberField(label: string, field: 'ratingThreshold' | 'delayMinutes' | 'replyMinutes' | 'callbackMinutes' | 'offersMinutes' | 'sauceRefundPerPair' | 'sauceBonusPerPair' | 'latenessPoints' |
    'redeliveryDelayPoints' | 'reviewPoints' | 'bonusMultiplier' | 'orderLimit' | 'guestLimit' | 'refundOrderLimit' | 'refundGuestLimit' | 'minColdDelayMinutes' | 'operatorLimit',
  min = 0, max = 100000, step = 1, help?: string, disabled = false) {
    return <label><span className="console-field-caption"><span>{label}</span>{help && <Info>{help}</Info>}</span><input type="number" disabled={disabled} required min={min} max={max} step={step}
      value={settings[field]} onChange={event => edit(field, Number(event.target.value))} /></label>
  }

  function editRule(id: Reason, patch: Partial<ComplaintRule>) {
    edit('rules', { ...settings.rules, [id]: { ...settings.rules[id], ...patch } })
  }

  function changeDemo(patch: Partial<Pick<RestaurantState, 'demoPointId' | 'demoDelayMinutes' | 'demoNetworkScenario'>>) {
    void perform(async () => {
      await api.saveRestaurant({ ...saved, ...patch })
      const updated = await api.restaurant()
      savedRef.current = updated.state
      setData(updated)
      setDraft(previous => previous && { ...previous, ...patch })
      setCaseId('')
    }, 'Тестовый заказ обновлён.')
  }

  function applySaved(state: RestaurantState) {
    savedRef.current = state
    setData(previous => previous && { ...previous, state })
    setDraft(state)
  }

  async function connect(event: FormEvent) {
    event.preventDefault()
    if (busy || connecting) return
    setNotice('')
    setError('')
    setConnectionFeedback(undefined)
    setConnecting(true)
    try {
      const state = await api.connectRestaurant(key.trim())
      const previousState = savedRef.current
      savedRef.current = state
      setData(previous => previous && { ...previous, state })
      setDraft(previous => previous && { ...previous, connection: state.connection,
        pilotActive: previousState?.pilotActive !== state.pilotActive ? state.pilotActive : previous.pilotActive })
      if (!manager && state.connection !== 'unconnected') openQueue('work')
      if (state.connection === 'connected') {
        setConnectionFeedback({ message: previousState?.connection === 'connected'
          ? 'Ключ принят. Все 4 тестовые точки уже подключены.'
          : 'Ключ принят. Все 4 тестовые точки подключены.' })
      }
    } catch (issue) {
      setConnectionFeedback({ error: true, message: issue instanceof Error && 'detail' in issue && typeof issue.detail === 'string'
        ? issue.detail : 'Не удалось проверить ключ. Попробуйте ещё раз.' })
    } finally { setConnecting(false) }
  }

  function connectSms(key: string) {
    setSmsFeedback('')
    void perform(async () => {
      try {
        const state = await api.connectSms(key)
        const previous = savedRef.current
        savedRef.current = state
        setData(old => old && { ...old, state })
        setDraft(old => old && { ...old, smsConnected: state.smsConnected,
          pilotActive: previous?.pilotActive !== state.pilotActive ? state.pilotActive : old.pilotActive })
        setSmsKey('')
        setSmsFeedback(state.smsConnected ? 'Тестовый SMS-провайдер подключён.' : 'Тестовый SMS-провайдер отключён.')
      } catch (issue) {
        setSmsFeedback(issue instanceof Error && 'detail' in issue && typeof issue.detail === 'string'
          ? issue.detail : 'Не удалось проверить подключение SMS. Повторите попытку.')
      }
    })
  }

  async function checkSample(event: FormEvent) {
    event.preventDefault()
    if (testing) return
    clearTest()
    setTesting(true)
    try {
      setTest(await api.testRestaurantRule({ reason, itemId: sampleNeedsItem ? sampleSelection?.id : undefined,
        quantity: sampleQuantity, delay: sampleDelay, photo: samplePhoto, wholeOrder: sampleWhole, settings }))
    } catch (issue) {
      setTestError(issue instanceof Error && 'detail' in issue && typeof issue.detail === 'string'
        ? issue.detail : 'Не удалось рассчитать варианты. Попробуйте проверить ещё раз.')
    } finally { setTesting(false) }
  }

  function saveSettings(event: FormEvent) {
    event.preventDefault()
    if (!settings.brand.trim() || !settings.operator.trim() || (settings.orderRating && !settings.orderQuestion.trim()) ||
        (settings.deliveryRating && !settings.deliveryQuestion.trim()) ||
        (settings.orderRating && settings.deliveryRating && settings.orderQuestion.trim() === settings.deliveryQuestion.trim())) {
      setError('Заполните название, оператора и разные формулировки включённых вопросов.')
      return
    }
    void perform(async () => applySaved(await api.saveRestaurant(draft!)), 'Настройки сохранены. Гостевой экран обновлён.')
  }

  function compensationSectionChanged(section: CompensationSection) {
    return JSON.stringify(compensationSettings(settings, section)) !== JSON.stringify(compensationSettings(saved.settings, section))
  }

  function saveCompensationSection(event: FormEvent, section: CompensationSection) {
    event.preventDefault()
    if (!compensationSectionChanged(section)) return
    const changes = compensationSettings(settings, section)
    void perform(async () => {
      const current = savedRef.current ?? saved
      const updated = await api.saveRestaurant({ ...current, settings: { ...current.settings, ...changes } })
      savedRef.current = updated
      setData(previous => previous && { ...previous, state: updated })
      setDraft(previous => {
        if (!previous) return updated
        const localSettings = previous.settings
        const merged = Object.fromEntries((Object.keys(localSettings) as (keyof RestaurantSettings)[])
          .filter(key => localSettings[key] !== (key in changes ? changes[key] : current.settings[key]))
          .map(key => [key, localSettings[key]])) as Partial<RestaurantSettings>
        return { ...previous, settings: { ...updated.settings, ...merged } }
      })
      setSavedCompensationSections(previous => ({ ...previous, [section]: true }))
    })
  }

  function compensationSectionNotice(section: CompensationSection) {
    if (compensationSectionChanged(section)) return <p className="console-error" role="status">Изменения не сохранены.</p>
    if (savedCompensationSections[section]) return <p className="console-success" role="status">Настройки сохранены. Гостевой экран обновлён.</p>
  }

  function compensationSectionSave(section: CompensationSection) {
    return <div className="console-save"><button className="console-primary" disabled={busy || !compensationSectionChanged(section)}>Сохранить</button></div>
  }

  function act(action: Parameters<typeof api.restaurantAction>[0], detail?: string) {
    if (!orderView || !resolution) return
    const isCall = action === 'called' || action === 'call-missed'
    void perform(async () => {
      try {
        const offers = action === 'offers-ready' ? selectedCompensations : undefined
        const id = caseHandle(orderView)
        const compensation = action === 'called' || action === 'compensate' ? directCompensation || undefined : undefined
        const points = (action === 'approved' || compensation === 'bonus' || offers?.includes('bonus')) && customPoints ? Number(customPoints) : undefined
        const refund = (compensation === 'refund' || offers?.includes('refund')) && customRefund ? Number(customRefund) : undefined
        const next = await api.restaurantAction(action, detail, manager, points, id, offers, compensation, refund)
        setCaseId(id)
        setData(next)
        const updatedCase = [next.current, ...next.archive].find(item => caseHandle(item) === id)?.resolution
        if (queue === 'work' && action === 'delivery' && updatedCase && !needsRestaurantAction(updatedCase)) {
          setQueue('open'); setFilter('Все'); setReasonFilter('')
        }
        setDirectCompensation('')
        setCustomPoints(''); setCustomRefund('')
        if (isCall) {
          setCallCaseId('')
          setCallDetails('')
        } else {
          setNote('')
          setOfferSelection(undefined)
        }
      }
      catch (issue) { setData(await api.restaurant()); throw issue }
    }, action === 'call-missed' ? 'Попытка звонка сохранена. Срок ответа сохранён.'
      : action === 'called' ? directCompensation ? 'Итог звонка и согласованная компенсация сохранены.' : 'Итог звонка сохранён. Можно продолжить работу с обращением.'
        : orderView.synthetic ? 'Тестовое обращение обновлено.' : 'Статус обращения обновлён.')
  }

  function openCall() {
    if (!orderView) return
    setCallDetails('')
    setDirectCompensation('')
    setCallCaseId(caseHandle(orderView))
    setError('')
    setNotice('')
  }

  function filterCases(status: string, reason: string) {
    setFilter(status); setReasonFilter(reason); setCaseId(''); setNote(''); setCustomPoints(''); setCustomRefund(''); setCaseLimit(20)
    setCallCaseId(''); setCallDetails('')
    setOfferSelection(undefined); setDirectCompensation('')
  }

  function compensationSelect(label: string, placeholder: string) {
    if (!resolution || !compensationOptions.length) return null
    const labels = {
      bonus: recommendedPoints + ' баллов',
      delivery: 'Передать в довоз · ' + redeliveryItems(resolution, true),
      refund: 'Вернуть ' + recommendedRefund + ' ₽',
    }
    return <label>{label}<select disabled={busy} value={directCompensation} onChange={event => setDirectCompensation(event.target.value as CompensationChoice | '')}>
      <option value="">{placeholder}</option>
      {compensationOptions.map(choice => <option key={choice} value={choice}>{labels[choice]}</option>)}
    </select></label>
  }

  function compensationAmountField(choice: 'bonus' | 'refund') {
    const bonus = choice === 'bonus'
    const max = room[choice]
    return <label>{bonus ? 'Изменить сумму баллов' : 'Изменить сумму компенсации, ₽'}
      <input type="number" min={bonus ? 1 : 0.01} max={max} step={bonus ? 1 : 0.01}
        value={bonus ? customPoints : customRefund} placeholder={bonus ? String(recommendedPoints) : recommendedRefund ? String(recommendedRefund) : 'Укажите сумму'}
        onChange={event => (bonus ? setCustomPoints : setCustomRefund)(event.target.value)} />
      <small>Доступно по лимиту заказа до {max} {bonus ? 'баллов' : '₽'}</small>
    </label>
  }

  function revisionActions() {
    return <>
      <button className="console-secondary" disabled={busy || !note.trim()} onClick={() => act('revision-requested', note)}>Вернуть на доработку</button>
      {resolution && canRequestClarificationPhoto(resolution) && <button className="console-secondary" disabled={busy || !note.trim()}
        onClick={() => act('revision-photo-requested', note)}>Вернуть на доработку с запросом фото</button>}
    </>
  }

  function openQueue(next: typeof queue, status = 'Все') {
    setQueue(next)
    filterCases(status, '')
    setSection('Обращения')
  }

  const saveBar = <div className="console-save"><span>{changed ? 'Есть несохранённые изменения' : 'Настройки сохранены'}</span>
    <button className="console-primary" disabled={busy || !changed}>Сохранить</button></div>
  const today = reportDate(new Date(now))
  const from = period === 'custom' ? dateFrom : period === 'all' ? '' : reportDate(new Date(now - (Number(period) - 1) * 86400000))
  const to = period === 'custom' ? dateTo : today
  const invalidPeriod = Boolean(from && to && from > to)
  function matches(date: string, point?: PointId) {
    return !invalidPeriod && (!from || date >= from) && (!to || date <= to) && (pointFilter === 'all' || pointFilter === point)
  }
  const metrics = cases.filter(({ view }) => {
    const acceptedAt = view.resolution!.acceptedAt
    return acceptedAt ? matches(reportDate(new Date(acceptedAt)), view.pointId) : period === 'all' && matches(today, view.pointId)
  })
  const closed = metrics.filter(({ view }) => ['Решено', 'Доставлено', 'Возврат оформлен'].includes(demoStatus(view.resolution!)))
  const totalPoints = metrics.reduce((sum, record) => {
    const item = record.view.resolution
    return sum + (item ? awardedPoints(item) : 0)
  }, 0)
  const durations = closed.flatMap(({ view }) => {
    const item = view.resolution!
    return item.acceptedAt && item.updatedAt ? [Math.max(0, Date.parse(item.updatedAt) - Date.parse(item.acceptedAt))] : []
  })
  const averageMinutes = durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length / 60000) : undefined

  return <div className="console">
    <aside className="console-sidebar">
      <a className="console-brand" href="?view=restaurant"><span>И</span><strong>Исправим</strong></a>
      <p>{saved.settings.brand}</p>
      <nav aria-label="Разделы кабинета">{sections.filter(item => !connected ? item === 'Подключение' : manager || item === 'Обращения').map(item =>
        <button key={item} type="button" aria-current={activeSection === item ? 'page' : undefined}
          onClick={() => { setSection(item); setError(''); setNotice('') }}>{item}</button>
      )}</nav>
      <div className="console-side-links">
        <a href={guestUrl} target="_blank" rel="noreferrer">Гостевая веб-версия ↗</a>
        <a href={guestUrl + '?view=app'} target="_blank" rel="noreferrer">Версия приложения ↗</a>
      </div>
    </aside>
    <main className="console-main">
      <header className="console-header"><div><p>Кабинет ресторана</p><h1>{activeSection}</h1></div>
        <label>Роль<select value={manager ? 'manager' : 'operator'} onChange={event => {
          setManager(event.target.value === 'manager')
          if (event.target.value === 'operator') openQueue('work')
          setNotice('')
          setError('')
        }}><option value="manager">Управляющий</option><option value="operator">Администратор</option></select></label>
      </header>
      {notice && <p className="console-success" role="status">{notice}</p>}
      {error && <p className="console-error" role="alert">{error}</p>}
      {activeSection === 'Подключение' && <Panel title="Интеграция с Goulash">
        <form className="console-form" onSubmit={connect}>
          <label>Тестовый API-ключ<input value={key} onChange={event => {
            setKey(event.target.value); setConnectionFeedback(undefined)
          }} disabled={connecting} required placeholder="demo" /></label>
          <button className="console-primary" disabled={busy || connecting}>{connecting ? 'Проверяем ключ…' : 'Подключить тестовые точки'}</button>
        </form>
        {connectionFeedback && <p className={connectionFeedback.error ? 'console-error' : 'console-success'}
          role={connectionFeedback.error ? 'alert' : 'status'}>{connectionFeedback.message}</p>}
        {saved.connection === 'partial' && <p className="console-error" role="status">Часть точек не импортирована: Юг и Восток. Проверьте доступ ключа к этим точкам и повторите импорт. В демо для полного импорта введите <code>demo</code>.</p>}
        <p>Ключ <code>demo</code> импортирует тестовые точки и меню и открывает обращения, настройки и пилот. <code>demo-partial</code> подключает только Центр и Север.</p>
        <dl className="console-facts">
          <div><dt>Подключение</dt><dd>{saved.connection === 'connected' ? 'Подключено' : saved.connection === 'partial' ? 'Частично подключено' : 'Ожидает подключения'}</dd></div>
          <div><dt>Точки и меню</dt><dd>{imported.length === 0 ? 'Ожидают импорта' : imported.map(point => point.label).join(', ')}</dd></div>
          <div><dt>Бонусы</dt><dd>{!connected ? 'Ожидают подключения' : saved.loyalty ? 'Доступны' : 'Недоступны гостю'}</dd></div>
        </dl>
      </Panel>}
      {activeSection === 'Оценка и каналы' && <form onSubmit={saveSettings}>
        <div className="console-columns">
          <Panel title="Форма и оформление"><div className="console-fields">
            {textField('Название ресторана','brand')}{textField('Цвет кнопок','accent','color')}
            <Toggle label="Оценка заказа" checked={settings.orderRating} onChange={value => edit('orderRating', value)} />
            <label>Текст вопроса про заказ<input value={settings.orderQuestion} disabled={!settings.orderRating} required onChange={event => edit('orderQuestion', event.target.value)} /></label>
            <Toggle label="Оценка доставки" checked={settings.deliveryRating} onChange={value => edit('deliveryRating', value)} />
            <label>Текст вопроса про доставку<input value={settings.deliveryQuestion} disabled={!settings.deliveryRating} required onChange={event => edit('deliveryQuestion', event.target.value)} /></label>
            <Toggle label="Оценка блюд" checked={settings.itemRating} onChange={value => edit('itemRating', value)} />
            {numberField('Открывать причины жалобы при оценке до','ratingThreshold',1,5,1,'Если оценка равна порогу или ниже, список причин откроется сразу.',!settings.orderRating && !settings.deliveryRating && !settings.itemRating)}
          </div></Panel>
          <Panel title="Каналы и предпросмотр"><div className="console-fields">
            {(Object.keys(channels) as Channel[]).map(channel =>
              <Toggle key={channel} label={channels[channel]} help={channelHelp[channel]} checked={settings.channels.includes(channel)}
                onChange={value => edit('channels', value ? [...settings.channels, channel] : settings.channels.filter(item => item !== channel))} />
            )}
            {numberField('Отправить SMS или пуш через, мин.','delayMinutes',0,1440,1,'Отсчёт начинается после доставки. В демо можно проверить доступность через тестовые ссылки.',!settings.channels.includes('sms') && !settings.channels.includes('push'))}
          </div><div className="console-preview" style={{borderColor:settings.accent}}>
            <strong>{settings.brand}</strong><span>Как вам заказ?</span>
            {settings.orderRating && <span>{settings.orderQuestion}　☆ ☆ ☆ ☆ ☆</span>}
            {settings.deliveryRating && <span>{settings.deliveryQuestion}　☆ ☆ ☆ ☆ ☆</span>}
            <small>{settings.channels.length ? 'Запрос через ' + settings.delayMinutes + ' мин.' : 'Каналы выключены'}</small>
            <small>Для проверки в демо после доставки прошло 20 минут.</small>
            {usableChannels(saved).map(channel => <a key={channel} href={guestUrl + '?channel=' + channel + (channel === 'push' ? '&view=app' : '')} target="_blank" rel="noreferrer">Открыть через {channels[channel]} ↗</a>)}
            {settings.channels.includes('sms') && !saved.smsConnected && <p className="console-error">SMS-провайдер не подключён. Подключите его ниже, чтобы включить приглашения и уведомления по SMS.</p>}
          </div></Panel>
        </div>{saveBar}
      </form>}
      {activeSection === 'Оценка и каналы' && <Panel title="SMS-провайдер">
        <p>В демо подключение и отправка SMS имитируются. Для проверки подключения используйте ключ <code>demo-sms</code>.</p>
        <p>С действующим договором понадобится API-ключ из кабинета провайдера и согласованное имя отправителя. Контакт гостя передаётся по заказу из системы ресторана.</p>
        <form className="console-form" onSubmit={event => { event.preventDefault(); connectSms(smsKey.trim()) }}>
          <label>Тестовый ключ SMS-провайдера<input value={smsKey} required onChange={event => { setSmsKey(event.target.value); setSmsFeedback('') }} placeholder="demo-sms" /></label>
          <button className="console-primary" disabled={busy || !smsKey.trim()}>Подключить SMS</button>
          {saved.smsConnected && <button className="console-secondary" type="button" disabled={busy} onClick={() => connectSms('')}>Отключить SMS</button>}
        </form>
        {smsFeedback && <p className={smsFeedback.includes('не подключён') || smsFeedback.startsWith('Не удалось') ? 'console-error' : 'console-success'} role="status">{smsFeedback}</p>}
        <p>{saved.smsConnected ? 'Демо-провайдер подключён.' : 'SMS-провайдер не подключён.'}</p>
        {!saved.smsConnected && <div className="console-actions">
          <button type="button" className="console-secondary" disabled={busy} onClick={() => {
            const next = new Set(settings.channels.filter(channel => channel !== 'sms'))
            next.add('tracking')
            edit('channels', [...next])
            setSmsFeedback('Сохраните настройки, чтобы применить её для гостя.')
          }}>Настроить запуск без SMS</button>
        </div>}
      </Panel>}
      {activeSection === 'Правила компенсаций' && <>
        <form onSubmit={event => saveCompensationSection(event, 'reasons')}>
          <Panel title="Решения по причинам">
            {compensationSectionNotice('reasons')}
            <div className="console-table-wrap"><table className="console-table">
              <thead><tr><th>Причина</th><th>В форме</th><th>Кто решает</th><th>Фото</th><th>Баллы</th><th>Деньги</th><th>Довоз</th><th>Звонок</th></tr></thead>
              <tbody>{reasons.filter(item => item.id !== 'late').map(item => {
                const rule = settings.rules[item.id]
                const actions = (['bonus','refund','delivery','callback'] as const)
                const activeCount = actions.filter(field => rule[field]).length
                return <tr key={item.id}><th scope="row">{item.label}</th>
                  <td><input aria-label={item.label + ' — включить'} type="checkbox" checked={rule.enabled} onChange={event => editRule(item.id, { enabled: event.target.checked })} /></td>
                  <td><select disabled={!rule.enabled} aria-label={item.label + ' — обработка'} value={rule.handling} onChange={event => editRule(item.id, { handling: event.target.value as ComplaintRule['handling'] })}><option value="automatic">Автоматически</option><option value="review">Сотрудник</option></select></td>
                  <td><select disabled={!rule.enabled} aria-label={item.label + ' — фото'} value={rule.photo} onChange={event => editRule(item.id, { photo: event.target.value as ComplaintRule['photo'] })}><option value="none">Скрыто</option><option value="optional">По желанию</option><option value="required">Обязательно</option></select></td>
                  {actions.map((field,index) => <td key={field}><input aria-label={item.label + ' — ' + ['баллы','деньги','довоз','звонок'][index]} type="checkbox"
                    disabled={!rule.enabled || (rule[field] && activeCount === 1)}
                    checked={rule[field]} onChange={event => editRule(item.id, { [field]: event.target.checked })} /></td>)}
                </tr>
              })}</tbody>
            </table></div>
            <p>У включённой причины должно остаться хотя бы одно решение. Возврат идёт на исходный способ оплаты.</p>
            {compensationSectionSave('reasons')}
          </Panel>
        </form>
        <form onSubmit={event => saveCompensationSection(event, 'limits')}>
          <Panel title="Лимиты компенсаций и сроки">
            {compensationSectionNotice('limits')}
            <fieldset className="console-limit-group console-limit-timing"><legend>Общие сроки</legend><div className="console-grid">
              <label><span className="console-field-caption"><span>Срок подачи жалобы после доставки, ч</span><Info>Считаем от фактического времени доставки. Когда срок истёк, новую жалобу открыть нельзя.</Info></span>
                <input type="number" min="0" max="168" step="0.25" required value={settings.windowMinutes / 60}
                  onChange={event => edit('windowMinutes', Math.round(Number(event.target.value) * 60))} /></label>
              {numberField('Остывшее блюдо. Автоодобрение при опоздании от, мин.','minColdDelayMinutes',0,180,1,
                'Используется, если для остывшего блюда включена автоматическая обработка.',!coldAutomatic)}
            </div></fieldset>
            <div className="console-limit-switch" role="group" aria-label="Вид компенсации">
              <button type="button" className="console-secondary" aria-pressed={limitTab === 'bonus'} onClick={() => setLimitTab('bonus')}>Баллы</button>
              <button type="button" className="console-secondary" aria-pressed={limitTab === 'refund'} onClick={() => setLimitTab('refund')}>Деньги</button>
              <Info>Установите размеры компенсации. Если выбрано рассмотрение сотрудником, то ему будут рекомендованы установленные размеры компенсации.</Info>
            </div>
            <div className="console-limit-columns">
              <fieldset className="console-limit-group"><legend><span className="console-field-caption"><span>Размер начисления</span><Info>{limitTab === 'bonus'
                ? 'За недовоз или перепутанное блюдо начисляется 100% стоимости в рублях × коэффициент «Баллов за 1 ₽».'
                : 'За недовоз или перепутанное блюдо можно вернуть только 100% стоимости в рублях.'}</Info></span></legend>
                {limitTab === 'bonus' ? <>
                  {numberField('Баллов за 1 ₽','bonusMultiplier',0,10,0.1,'За 1 ₽ стоимости позиции. Неприменимо для причин, где нужно установить долю вручную (раздел ниже).',!hasBonus)}
                  {numberField('Компенсация за каждую пару соусов или приборов, баллов','sauceBonusPerPair',0,100000,1,
                    'Фиксированное начисление за одну или две единицы. Соус важен для вкуса блюда, даже если стоит мало.',
                    !settings.rules['missing-extra'].enabled || !settings.rules['missing-extra'].bonus)}
                  {numberField('Баллы за задержку повторной доставки','redeliveryDelayPoints',0,100000,1,'Баллы за ожидание, если повторная доставка задерживается.',!hasRedelivery)}
                </> : numberField('Компенсация за каждую пару соусов или приборов, ₽','sauceRefundPerPair',0,100000,1,
                  'Фиксированная сумма за одну или две единицы. Соусы важны для вкуса блюда, даже если стоят мало.',
                  !settings.rules['missing-extra'].enabled || !settings.rules['missing-extra'].refund)}
              </fieldset>
              <fieldset className="console-limit-group"><legend><span className="console-field-caption"><span>Лимиты автоматической выдачи</span><Info>Если сумма выше лимита, обращение проверит сотрудник.</Info></span></legend>
                {limitTab === 'bonus' ? <>
                  {numberField('На заказ, баллов','orderLimit',1,100000,1,'Максимум баллов, который можно автоматически начислить за один заказ.',!hasAutomaticBonus)}
                  {numberField('На гостя за 30 дней, баллов','guestLimit',1,100000,1,'Суммарный лимит начислений по обращениям гостя за последние 30 дней.',!hasAutomaticBonus)}
                </> : <>
                  {numberField('На заказ, ₽','refundOrderLimit',1,100000,1,'Максимум, который можно автоматически вернуть за один заказ.',!hasAutomaticRefund)}
                  {numberField('На гостя за 30 дней, ₽','refundGuestLimit',1,100000,1,'Суммарный лимит денежных возвратов по обращениям гостя за последние 30 дней.',!hasAutomaticRefund)}
                </>}
              </fieldset>
            </div>
            <fieldset className="console-limit-group console-compensation-percent">
              <legend><span className="console-field-caption"><span>Доля от стоимости блюда</span><Info>Размеры компенсации устанавливаются отдельно.</Info></span></legend>
              <div className="console-grid">
                {percentageReasons.map(id => {
                  const field = limitTab === 'bonus' ? 'bonusPercent' : 'refundPercent'
                  const rule = settings.rules[id]
                  return <label key={id}><span>{reasonLabel(id)}, %</span>
                    <input type="number" min={0} max={100} required disabled={!rule.enabled || !rule[limitTab]}
                      value={settings[field][id]} onChange={event => edit(field, { ...settings[field], [id]: Number(event.target.value) })} />
                  </label>
                })}
              </div>
            </fieldset>
            {compensationSectionSave('limits')}
          </Panel>
        </form>
        <Panel title="Какое решение увидит гость">
          <p>Выбери причину и условия обращения. Проверка использует текущие поля формы, даже если ты ещё не нажал «Сохранить».</p>
          <form className="console-form" onSubmit={checkSample}>
            <label>Причина жалобы<select value={reason} onChange={event => {
              setReason(event.target.value as Reason); setSampleItem(''); setSampleQuantity(1); setSampleWhole(false); setSamplePhoto(false); clearTest()
            }}>{reasons.filter(item => item.id !== 'late').map(item => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>
            {sampleNeedsItem && <>
              <label>Позиция заказа<select value={sampleSelection?.id ?? ''} onChange={event => { setSampleItem(event.target.value); setSampleQuantity(1); clearTest() }}>
                {sampleItems.map(item => <option value={item.id} key={item.id}>{item.name} · {item.price} ₽</option>)}
              </select></label>
              <label>Количество<select value={sampleQuantity} onChange={event => { setSampleQuantity(Number(event.target.value)); clearTest() }}>
                {Array.from({ length: sampleSelection?.quantity ?? 1 }, (_, index) => <option key={index}>{index + 1}</option>)}
              </select></label>
            </>}
            {reason === 'wrong' && <Toggle label="Перепутали весь заказ" checked={sampleWhole} onChange={value => { setSampleWhole(value); clearTest() }} />}
            {settings.rules[reason].photo !== 'none' && <Toggle label="Гость приложил фото" checked={samplePhoto} onChange={value => { setSamplePhoto(value); clearTest() }} />}
            {reason === 'cold' && <label>На сколько минут позже обещанного доставили<input type="number" min="0" max="240" value={sampleDelay}
              disabled={!coldAutomatic} onChange={event => { setSampleDelay(Number(event.target.value)); clearTest() }} /></label>}
            <button className="console-secondary" disabled={testing}>{testing ? 'Проверяем…' : 'Проверить'}</button>
          </form>
          {testError && <p className="console-error" role="alert">{testError}</p>}
          <div className="console-preview" role="status">{test ? <><strong>{test.options.length ? 'Что увидит гость' : 'Обращение не пройдёт проверку'}</strong>
            <span>{test.detail}</span>
            {reason === 'cold' && <span>Фактическое опоздание — {test.timing.lateByMinutes ?? '—'} мин.</span>}
            {!!test.options.length && <ul>{test.options.map(option => <li key={option.id}>{option.title}</li>)}</ul>}
          </> : !testError && <span>{testing ? 'Рассчитываем варианты компенсации…' : 'Результат проверки появится здесь.'}</span>}</div>
        </Panel>
      </>}
      {activeSection === 'Команда и пилот' && <form onSubmit={saveSettings}>
        <div className="console-columns">
          <Panel title="Команда"><div className="console-fields">
            {textField('Ответственный администратор','operator')}
            {textField('Начало смены','shiftStart','time')}{textField('Конец смены','shiftEnd','time')}
            {numberField('Лимит начисления администратора, баллов','operatorLimit')}
          </div>{settings.shiftStart !== settings.shiftEnd && <p>Вне смены у точки нет дежурного оператора.</p>}</Panel>
          <Panel title="Пилот по точкам"><div className="console-fields">
            <p>Пилотные точки работают в «Исправим». Контрольные продолжают обычный процесс. Каждый заказ учитывается по своей точке.</p>
            {demoPoints.map(point => <label key={point.id}>{point.label}{!imported.some(item => item.id === point.id) && ' · не импортирована'}<select value={draft.pilotGroups[point.id]} disabled={!imported.some(item => item.id === point.id)}
              onChange={event => setDraft({ ...draft, pilotGroups: { ...draft.pilotGroups, [point.id]: event.target.value as PilotGroup } })}>
              {(Object.keys(groupLabels) as PilotGroup[]).map(group => <option value={group} key={group}>{groupLabels[group]}</option>)}
            </select></label>)}
            <p>Пилот длится 60 дней. Первые 30 дней фиксируем проблемные заказы, затем ждём до 30 дней после каждого обращения.</p>
            <p>Состояние — {saved.pilotActive ? pilotPhase(saved.pilotStartedAt, now) === 'collecting' ? 'собираем заказы' : 'наблюдаем повторные покупки' : 'пилот завершён'}</p>
            {!saved.pilotActive && saved.pilotStartedAt && <p className="console-warning">Пилот уже запускался. Новый запуск обнулит результаты предыдущего.</p>}
            {!pilotReady && <ul>
              {imported.length < 2 && <li>Подключи хотя бы две точки в разделе «Подключение».</li>}
              {!usableChannels(draft).length && <li>{settings.channels.includes('sms') ? 'SMS-провайдер не подключён. Подключите его или включите другой канал.' : 'Включи канал в разделе «Оценка и каналы».'}</li>}
              {!settings.operator.trim() && <li>Назначь ответственного в блоке «Команда».</li>}
              {!reasons.some(item => settings.rules[item.id].enabled) && <li>Включи хотя бы одну причину в правилах.</li>}
              {!imported.some(point => draft.pilotGroups[point.id] === 'pilot') && <li>Назначь импортированную точку в пилот.</li>}
              {!imported.some(point => draft.pilotGroups[point.id] === 'control') && <li>Назначь импортированную точку в контроль.</li>}
            </ul>}
            <div className="console-actions">
              <button type="button" className="console-primary" disabled={busy || (!saved.pilotActive && !pilotReady)}
                onClick={() => {
                  if (!saved.pilotActive && saved.pilotStartedAt && !window.confirm('Пилот уже запускался. Перезапуск обнулит результаты пилота и начнёт новый сбор статистики. Продолжить?')) return
                  void perform(async () => {
                    await api.saveRestaurant({ ...draft, pilotActive: !saved.pilotActive })
                    const next = await api.restaurant()
                    applySaved(next.state)
                    setData(next)
                  }, saved.pilotActive ? 'Пилот остановлен. Результаты сохранены.' : 'Пилот запущен. Результаты заполнятся после новых тестовых заказов.')
                }}>
                {saved.pilotActive ? 'Остановить пилот' : 'Перезапустить пилот'}
              </button>
              <button type="button" className="console-secondary" onClick={() => setSection('Результаты пилота')}>Открыть отчёт пилота</button>
            </div>
          </div></Panel>
        </div>
        <Panel title="Ожидание на экране гостя">
          <div className="console-grid">
            <div>{numberField('До звонка ресторана, мин.','callbackMinutes',1,180)}<p>{guestWaitText(settings,'callback')}</p></div>
            <div>{numberField('До ответа по обращению, мин.','replyMinutes',1,180)}<p>{guestWaitText(settings)}</p></div>
            <div>{numberField('До появления вариантов компенсации, мин.','offersMinutes',1,180)}<p>{guestWaitText(settings,'offers')}</p></div>
          </div>
        </Panel>{saveBar}
      </form>}
      {activeSection === 'Обращения' && <div className="console-queue">
        <Panel title="Очередь">
          <div className="console-actions console-queue-tabs" aria-label="Группа обращений">
            <button type="button" className={queue === 'work' ? 'console-primary' : 'console-secondary'} aria-pressed={queue === 'work'} onClick={() => openQueue('work')}>К работе · {work.length}</button>
            <button type="button" className={queue === 'open' ? 'console-primary' : 'console-secondary'} aria-pressed={queue === 'open'} onClick={() => openQueue('open')}>Ожидают · {open.length}</button>
            <button type="button" className={queue === 'history' ? 'console-primary' : 'console-secondary'} aria-pressed={queue === 'history'} onClick={() => openQueue('history')}>История · {history.length}</button>
            {completedRefunds.length > 0 && <button type="button" className="console-secondary" onClick={() => openQueue('history', 'Возврат оформлен')}>
              Возвраты · {completedRefunds.length}
            </button>}
          </div>
          {queue === 'work' && (overdue > 0 || dueSoon > 0) && <p className={overdue ? 'console-error' : 'console-warning'}>
            {overdue > 0 && 'Просрочено: ' + overdue}{overdue > 0 && dueSoon > 0 && '. '}{dueSoon > 0 && 'Скоро истекут: ' + dueSoon}
          </p>}
          {queue === 'open' && <p>Ожидаем гостя, курьера или управляющего. Статус обновится после их действия.</p>}
          <div className="console-fields">
            <label>Статус<select value={filter} onChange={event => filterCases(event.target.value, reasonFilter)}>{statuses.map(item => <option key={item}>{item}</option>)}</select></label>
            <label>Причина обращения<select value={reasonFilter} onChange={event => filterCases(filter, event.target.value)}>
              <option value="">Все причины</option>{reasons.filter(item => item.id !== 'late').map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select></label>
          </div>
          {!displayedCases.length && <p>По выбранным фильтрам обращений нет.</p>}
          {displayedCases.slice(0, caseLimit).map(({ view, id }) => {
            const remaining = deadlineTime(view.resolution!.dueAt) - now
            const urgency = queue !== 'work' ? '' : remaining <= 0 ? overdueLabel(remaining) : remaining <= 3 * 60000 ? 'Срок скоро истечёт' : ''
            return <button type="button" className="case-row" aria-pressed={view === orderView} key={id} onClick={() => {
              setCaseId(id); setNote(''); setCustomPoints(''); setCustomRefund(''); setCallCaseId(''); setCallDetails(''); setOfferSelection(undefined); setDirectCompensation('')
            }}>
            <strong>Заказ № {view.order.number}</strong><span>{demoStatus(view.resolution!)}</span>
            <small>{view.resolution!.reasons?.map(reasonLabel).join(', ') || view.resolution!.option.title}</small>
            {view.resolution!.option.id === 'review' && view.resolution!.redeliveryStatus && !['Довоз', 'Доставлено'].includes(demoStatus(view.resolution!)) &&
              <small>Довоз: {redeliveryItems(view.resolution!)}</small>}
            {view.resolution!.refundReceived && <small>Возврат {view.resolution!.refundAmount?.toLocaleString('ru-RU')} ₽</small>}
            {needsRiskReview(view.resolution!.networkRisk) && <small className="console-soon">Есть сигналы антифрода</small>}
            {urgency && <strong className={remaining <= 0 ? 'console-urgent' : 'console-soon'}>{urgency}</strong>}
          </button>})}
          {displayedCases.length > caseLimit && <button type="button" className="console-secondary console-load-more"
            onClick={() => setCaseLimit(caseLimit + 20)}>Показать ещё · {displayedCases.length - caseLimit}</button>}
        </Panel>
        <Panel title={resolution && orderView ? 'Заказ № ' + orderView.order.number : 'Карточка обращения'}>
          {!resolution ? <p>Выберите обращение из очереди.</p> : <>
            <div className="console-case-status">
              <span className="console-tag">{demoStatus(resolution)}</span>
              {waiting && Number.isFinite(remainingTime) && (remainingTime <= 0
                ? <strong className="console-urgent">{overdueLabel(remainingTime)}</strong>
                : <span>До ответа {Math.ceil(remainingTime / 60000)} мин.</span>)}
            </div>
            {resolution.assignee && <p>Ответственный — {resolution.assignee}</p>}
            {resolution.callNote && <p>Итог звонка: {resolution.callNote}</p>}
            {!!resolution.missedCallCount && <p>Попыток без ответа: {resolution.missedCallCount}</p>}
            {resolution.needsManager && <p className="console-error">Требуется подтверждение управляющего.</p>}
            <section className={'console-network-check ' + (needsRiskReview(resolution.networkRisk) ? 'console-warning' : 'console-preview')} aria-label="Сетевая проверка">
              <strong>Сетевая проверка · {resolution.networkRisk ? needsRiskReview(resolution.networkRisk) ? 'Есть сигналы' : 'Сигналов нет' : 'Нет данных'}</strong>
              {resolution.networkRisk && <p>За 30 дней: компенсации в нашей сети — {resolution.networkRisk.ownCompensations}, в партнёрских сетях — {resolution.networkRisk.partnerCompensations}, подтверждённые нарушения — {resolution.networkRisk.confirmedAbuse}.</p>}
            </section>
            <dl className="console-facts">
              <div><dt>Сумма заказа</dt><dd>{orderView!.order.items.reduce((sum, item) => sum + item.price * item.quantity, 0).toLocaleString('ru-RU')} ₽</dd></div>
              <div><dt>Причины</dt><dd>{resolution.reasons?.map(reasonLabel).join(', ') || 'Нет данных'}</dd></div>
              <div><dt>Выбор гостя</dt><dd>{resolution.option.title}</dd></div>
              {resolution.refundReceived && <div><dt>Денежный возврат</dt><dd>{resolution.refundAmount?.toLocaleString('ru-RU')} ₽ на исходный способ оплаты</dd></div>}
              {!!resolution.requestedDelivery?.length && <div><dt>Гость просит довезти</dt><dd>{resolution.requestedDelivery.join(', ')}</dd></div>}
              {Boolean(resolution.combined?.summary.length) && <div><dt>Выполненные решения</dt><dd>{resolution.combined!.summary.join('; ')}</dd></div>}
              {waiting && compensationOptions.includes('bonus') && <div><dt>Рекомендация по баллам</dt><dd>{recommendedPoints} баллов</dd></div>}
              {waiting && compensationOptions.includes('refund') && recommendedRefund > 0 && <div><dt>Рекомендация по возврату</dt><dd>{recommendedRefund} ₽</dd></div>}
              {timing && <div><dt>Тайминги доставки</dt><dd>Ожидание курьера {timing.waitForCourierMinutes ?? '—'} мин. · в пути {timing.inTransitMinutes ?? '—'} мин. · опоздание {timing.lateByMinutes ?? '—'} мин.</dd></div>}
            </dl>
            {resolution.wholeOrder && <p>Перепутали весь заказ.</p>}
            {!!resolution.lines.length && <ul>{resolution.lines.map(line => <li key={line.reason + line.item}>
              {line.receivedItem ? 'Заказали: ' : ''}{line.item} · {line.quantity} шт.
              {line.receivedItem && <div>Получили: {line.receivedItem}</div>}
            </li>)}</ul>}
            {resolution.redeliveryStatus && <section className="console-next-action" aria-label="Довоз">
              <strong>{redeliveryStatuses[resolution.redeliveryStatus].title}</strong>
              {redeliveryItems(resolution) && <p>Позиции в довозе: {redeliveryItems(resolution)}.</p>}
            </section>}
            {reviewOpen && resolution.combined?.review && <section className="console-next-action" aria-label="Решения по позициям">
              <strong>{waiting ? 'Позиции, по которым нужно решение' : 'Позиции на рассмотрении'}</strong>
              <ul>{(resolution.combined.reviewGroups ?? [{
                ...resolution.combined.review, permitted: resolution.permitted,
              }]).map(group => <li key={group.reasons.join(':')}>
                <strong>{group.lines.length ? group.lines.map(line => line.item).join(', ') : group.reasons.map(reasonLabel).join(', ')}</strong>
                <span> · {group.reasons.map(reasonLabel).join(', ')}</span>
                {group.permitted && <div>По правилам доступны: {[
                  group.permitted.delivery && group.lines.length > 0 && 'довоз',
                  (group.permitted.bonus && room.bonus > 0) && 'баллы',
                  (group.permitted.refund && room.refund > 0) && 'денежный возврат',
                ].filter(Boolean).join(', ') || 'уточнение или решение сотрудника'}.</div>}
              </li>)}</ul>
              {deliveryItems && deliveryScope?.remaining && <p>В довоз уйдёт: {deliveryItems}. Отдельно нужно решить: {deliveryScope.remaining.lines.map(line => line.item).join(', ') || deliveryScope.remaining.reasons.map(reasonLabel).join(', ')}.</p>}
            </section>}
            {resolution.comment && <p className="console-preview complaint-comment-text">{resolution.comment}</p>}
            {resolution.clarifications?.map((message, index) => <p key={index} className="console-preview">Уточнение гостя: {message}</p>)}
            {Boolean(resolution.photos?.length || resolution.clarificationPhotos?.length) && <div className="console-photos">{[...(resolution.photos ?? []), ...(resolution.clarificationPhotos ?? [])].map((photo,index) => {
              return orderView?.synthetic
                ? <a key={index} className="console-evidence" href={photo.data} target="_blank" rel="noreferrer"><img src={photo.data} alt="Фото из обращения" loading="lazy" /></a>
                : <a key={index} href={photo.data} download={photo.name}><img src={photo.data} alt="Фото из обращения" loading="lazy" /></a>
            })}</div>}
            {resolution.reviewOutcome && <p>{resolution.reviewOutcome.message}</p>}
            {callOpen && <div className="console-fields console-next-action" aria-label="Уточнение по телефону">
              <strong>Звонок гостю</strong>
              <p>{!import.meta.env.VITE_API_BASE_URL ? '+7 ••• •••‑42‑17 · тестовый номер'
                : callablePhone ? <a href={'tel:' + callablePhone}>{orderView?.restaurantContactPhone}</a> : 'Номер гостя в заказе недоступен.'}</p>
              <label>Что удалось уточнить<textarea value={callDetails} onChange={event => setCallDetails(event.target.value)} maxLength={500}
                placeholder="Например, гость уточнил, что блюдо было пересолено" /></label>
              {compensationSelect('Компенсация, согласованная с гостем', 'Решение ещё не согласовано')}
              {(directCompensation === 'bonus' || directCompensation === 'refund') && compensationAmountField(directCompensation)}
              <div className="console-actions">
                <button className="console-primary" disabled={busy || !callDetails.trim() || directAmountInvalid} onClick={() => act('called', callDetails)}>
                  {directCompensation ? 'Сохранить звонок и применить компенсацию' : 'Уточнили детали'}
                </button>
                <button className="console-secondary" disabled={busy} onClick={() => act('call-missed')}>Не дозвонились</button>
                {!onlyCall && <button className="console-secondary" disabled={busy} onClick={() => { setCallCaseId(''); setCallDetails('') }}>Отмена</button>}
              </div>
              <details>
                <summary>Попросить гостя дополнить обращение</summary>
                <label>Что нужно уточнить<textarea value={note} maxLength={500} onChange={event => setNote(event.target.value)} /></label>
                <div className="console-actions">{revisionActions()}</div>
              </details>
            </div>}
            {canAct && mustCall && !callOpen && <div className="console-fields console-next-action">
              <strong>Следующий шаг — позвонить гостю</strong>
              <button className="console-primary" disabled={busy} onClick={openCall}>{resolution.missedCallCount ? 'Повторить звонок' : 'Позвонить гостю'}</button>
              {manager && Boolean(resolution.networkRisk?.confirmedAbuse) && <details>
                <summary>Отказ по подтверждённому нарушению</summary>
                <label>Подтверждённая причина отказа<textarea value={note} onChange={event => setNote(event.target.value)} /></label>
                <button className="console-secondary" disabled={busy || !note.trim()} onClick={() => act('risk-decline', note)}>Отказать без звонка</button>
              </details>}
            </div>}
            {canAct && !mustCall && !callOpen && <div className="console-fields console-next-action">
              <strong>{offerAfterReview ? 'Следующий шаг — подготовить варианты для гостя' : 'Следующий шаг — принять решение'}</strong>
              <label>Комментарий к решению, запрос уточнений или причина отказа<textarea value={note} maxLength={500} onChange={event => setNote(event.target.value)} /></label>
              {offerAfterReview && compensationOptions.length > 0 && <fieldset className="console-fields">
                <legend>Варианты для гостя</legend>
                {compensationOptions.map(choice => {
                  const label = { bonus: 'Баллы', delivery: 'Довезти · ' + deliveryItems, refund: 'Денежный возврат' }[choice]
                  return compensationOptions.length === 1 ? <span key={choice}>{label}</span>
                    : <Toggle key={choice} label={label} checked={selectedCompensations.includes(choice)} onChange={checked =>
                      setOfferSelection(checked ? compensationOptions.filter(option => option === choice || selectedCompensations.includes(option))
                        : selectedCompensations.filter(option => option !== choice))} />
                })}
              </fieldset>}
              {reviewItems && !deliveryItems && resolution.combined?.review && <p>Решение по компенсации для: {reviewItems}.</p>}
              {compensationOptions.includes('bonus') && (!offerAfterReview || selectedCompensations.includes('bonus') || directCompensation === 'bonus') && compensationAmountField('bonus')}
              {(offerAfterReview && selectedCompensations.includes('refund') || directCompensation === 'refund') && compensationAmountField('refund')}
              <div className="console-actions">
                {(offerAfterReview ? compensationOptions.length > 0 : compensationOptions.includes('bonus')) && <button className="console-primary"
                  disabled={busy || (offerAfterReview ? !selectedCompensations.length || (selectedCompensations.includes('bonus') && invalidPoints) ||
                    (selectedCompensations.includes('refund') && invalidRefund) : invalidPoints)} onClick={() => act(offerAfterReview ? 'offers-ready' : 'approved')}>
                  {offerAfterReview ? 'Предложить компенсацию' : 'Начислить баллы'}</button>}
                {compensationOptions.includes('delivery') && <button className="console-secondary" disabled={busy}
                  onClick={() => act('delivery')}>Передать в довоз · {deliveryItems}</button>}
                {revisionActions()}
                {canRequestReviewPhoto(resolution) && <button className="console-secondary" disabled={busy} onClick={() => act('photo-requested', note)}>Запросить фото</button>}
                {canCall && <button className="console-secondary" disabled={busy} onClick={openCall}>{resolution.missedCallCount ? 'Повторить звонок' : 'Уточнить по телефону'}</button>}
                <button className="console-secondary" disabled={busy || !note.trim()} onClick={() => act('declined', note)}>Отказать с причиной</button>
              </div>
              {resolution.clarificationReceivedAt && compensationOptions.length > 0 && <div className="console-fields">
                {compensationSelect('Прямая компенсация после уточнения', 'Выберите компенсацию')}
                <button className="console-secondary" disabled={busy || !directCompensation || directAmountInvalid} onClick={() => act('compensate')}>Применить компенсацию</button>
              </div>}
            </div>}
            {nextStatus && <p>Статус довоза обновляет курьер.</p>}
          </>}
        </Panel>
      </div>}
      {activeSection === 'Результаты' && <>
        <Panel title="Показатели по тестовым обращениям">
          <div className="console-form">
            <label>Период<select value={period} onChange={event => setPeriod(event.target.value)}><option value="all">За весь период</option><option value="7">7 дней</option><option value="30">30 дней</option><option value="custom">Выбрать даты</option></select></label>
            {period === 'custom' && <>
              <label>С даты<input type="date" value={dateFrom} onChange={event => setDateFrom(event.target.value)} /></label>
              <label>По дату включительно<input type="date" value={dateTo} onChange={event => setDateTo(event.target.value)} /></label>
            </>}
            <label>Точка<select value={pointFilter} onChange={event => setPointFilter(event.target.value)}><option value="all">Все точки</option>
              {demoPoints.map(point => <option value={point.id} key={point.id}>{point.label}</option>)}
            </select></label>
          </div>
          {invalidPeriod && <p className="console-error">Начальная дата должна быть раньше конечной или совпадать с ней.</p>}
          <dl className="console-facts">
            <div><dt>Обращения</dt><dd>{metrics.length}</dd></div>
            <div><dt>Решены</dt><dd>{closed.length}</dd></div>
            <div><dt>Начислено баллов за решения</dt><dd>{totalPoints}</dd></div>
            <div><dt>Денежные возвраты</dt><dd>{metrics.reduce((sum, item) => sum + (item.view.resolution?.refundReceived ? item.view.resolution.refundAmount ?? 0 : 0), 0)} ₽</dd></div>
            <div><dt>Доля обращений без ручной проверки</dt><dd>{metrics.length ? Math.round(metrics.filter(item => !item.view.resolution?.reviewPreferences).length * 100 / metrics.length) + ' %' : '—'}</dd></div>
            <div><dt>Среднее время решения</dt><dd>{averageMinutes === undefined ? '—' : averageMinutes < 1 ? 'Менее минуты' : averageMinutes + ' мин.'}</dd></div>
          </dl>
          <p>Здесь собраны тестовые обращения и обращения, созданные вручную в демо.</p>
        </Panel>
        <Panel title="Причины обращений">
          {metrics.length ? <ul>{reasons.map(item => {
            const count = metrics.filter(record => record.view.resolution?.reasons?.includes(item.id)).length
            return count > 0 ? <li key={item.id}>{item.label} · {count}</li> : null
          })}</ul> : <p>В выбранном периоде пока нет обращений.</p>}
        </Panel>
      </>}
      {activeSection === 'Результаты пилота' && <>
        {!saved.pilotActive && saved.pilotStartedAt && <p className="console-warning">Пилот завершён. Если запустить его снова, текущая статистика обнулится.</p>}
        <PilotResults key={saved.pilotStartedAt ?? 'example'} observations={data.pilot ?? []}
          live={Boolean(saved.pilotStartedAt && saved.pilotStartedAt !== demoCompletedPilot)} />
      </>}
    </main>
    <footer className="console-tester">
      <button type="button" className="console-tester-toggle" aria-expanded={testerOpen} aria-controls="restaurant-tester"
        onClick={() => setTesterOpen(!testerOpen)}>Инструменты тестировщика <span aria-hidden="true">{testerOpen ? '−' : '+'}</span></button>
      {testerOpen && <div id="restaurant-tester" className="console-tester-content">
        {manager && connected && <>
        <p className="console-tester-note">Точка, опоздание и история компенсаций применяются в гостевом демо в этом браузере.</p>
        <div className="console-form">
          <label>Точка гостевого заказа<select value={saved.demoPointId} disabled={busy} onChange={event => changeDemo({ demoPointId: event.target.value as PointId })}>
            {imported.map(point => <option key={point.id} value={point.id}>{point.label} · {groupLabels[saved.pilotGroups[point.id]]}</option>)}
          </select></label>
          <label>Опоздание тестового заказа<select value={saved.demoDelayMinutes} disabled={busy} onChange={event => changeDemo({ demoDelayMinutes: Number(event.target.value) })}>
            <option value={0}>Вовремя</option><option value={10}>10 мин.</option><option value={20}>20 мин.</option><option value={40}>40 мин.</option>
          </select></label>
          <label>История компенсаций гостя<select value={saved.demoNetworkScenario} disabled={busy}
            onChange={event => changeDemo({ demoNetworkScenario: event.target.value as NetworkScenario })}>
            <option value="normal">Без сигналов</option><option value="frequent">Частые компенсации</option><option value="confirmed">Подтверждённое нарушение</option>
          </select></label>
        </div>
        </>}
        <div className="console-actions">
          {manager && saved.pilotActive && pilotPhase(saved.pilotStartedAt, now) === 'collecting' && saved.pilotGroups[saved.demoPointId] === 'control' && imported.some(point => point.id === saved.demoPointId) &&
            <button className="console-secondary" disabled={busy} onClick={() => void perform(async () => {
              setData(await api.recordPilotControl())
            }, 'Доставка контрольного заказа учтена.')}>Учесть контрольный заказ</button>}
          <button className="console-secondary" type="button" disabled={!connected} onClick={() => { openQueue('work'); window.scrollTo(0, 0) }}>Проверить ручное решение</button>
          <button className="console-secondary" type="button" disabled={!connected} onClick={() => { openQueue('open', 'Довоз'); window.scrollTo(0, 0) }}>Проверить статусы довоза</button>
          <button className="console-secondary" type="button" disabled={!connected} onClick={() => { openQueue('open', 'Ждём фото'); window.scrollTo(0, 0) }}>Проверить запрос фото</button>
          <a className="console-tester-guest" href={guestUrl} target="_blank" rel="noreferrer">Гостевой заказ ↗</a>
        </div>
        <div className="console-actions console-tester-resets" aria-label="Сброс демо">
          {manager && <button className="console-secondary" type="button" disabled={busy || !connected} onClick={() => {
            void perform(async () => {
              applySaved(await api.saveRestaurant({ ...saved, settings: initialSettings }))
              clearTest()
            }, 'Рекомендуемые настройки «Исправим» применены. Гостевой экран обновлён.')
          }}>Вернуть настройки «Исправим»</button>}
          {manager && <button className="console-secondary" type="button" disabled={busy} onClick={() => {
            if (window.confirm('Очистить обращения и оценки, созданные вручную? Синтетический набор и настройки сохранятся.')) {
              void perform(async () => { setData(await api.clearGuestHistory()); setCaseId('') }, 'Ручные прогоны очищены.')
            }
          }}>Очистить ручные прогоны</button>}
          <button className="console-secondary" type="button" disabled={busy} onClick={() => {
            if (window.confirm('Вернуть исходные статусы и таймеры тестовых обращений?')) {
              void perform(async () => {
                const next = await api.resetSampleCases()
                savedRef.current = next.state
                setData(next)
                setNow(Date.now())
                filterCases('Все', '')
              }, 'Исходные статусы и таймеры тестовых обращений восстановлены.')
            }
          }}>Сбросить статусы тестовых обращений</button>
          {manager && <button className="console-secondary console-full-reset" type="button" disabled={busy} onClick={() => {
            if (!window.confirm('Вернуть всё демо к исходному состоянию? Настройки, изменения обращений и ручные прогоны этого браузера будут сброшены.')) return
            void perform(async () => {
              const next = await api.restoreDemoDefaults()
              applySaved(next.state)
              setData(next)
              openQueue('work')
              setManager(true); setSection('Подключение'); setNow(Date.now())
              clearTest()
              setKey(''); setConnectionFeedback(undefined); setSmsKey(''); setSmsFeedback('')
              setPeriod('all'); setDateFrom(''); setDateTo(''); setPointFilter('all')
              setReason('missing-extra'); setSampleItem(''); setSampleQuantity(1); setSampleDelay(20); setSamplePhoto(false); setSampleWhole(false)
            }, 'Исходное состояние восстановлено. Пилот завершён, возвращены исходные результаты.')
          }}>Вернуть исходное состояние</button>}
        </div>
        {activeSection === 'Обращения' && nextStatus && <div className="console-actions">
          <span>Имитировать действие курьера:</span>
          <button className="console-secondary" disabled={busy} onClick={() => act('redelivery', nextStatus)}>{redeliveryStatuses[nextStatus].title}</button>
          {redelivery === 'searching' && <button className="console-secondary" disabled={busy} onClick={() => act('redelivery','waiting')}>Курьер не найден</button>}
          {redelivery === 'on-way' && <button className="console-secondary" disabled={busy} onClick={() => act('redelivery','delayed')}>Показать задержку</button>}
        </div>}
        {activeSection === 'Обращения' && orderView?.synthetic && resolution?.reviewOutcome?.status === 'photo-requested' &&
          <button type="button" className="console-secondary console-load-more" disabled={busy} onClick={() => act('sample-photo')}>В демо прикрепить фото за гостя</button>}
        {(notice || error) && <p className={error ? 'console-error' : 'console-success'}>{error || notice}</p>}
      </div>}
    </footer>
  </div>
}
