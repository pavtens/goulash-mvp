import { useState } from 'react'
import type { PilotObservation } from './api'
import { demoPoints, groupLabels, pilotFollowUpDays, type PilotGroup } from './restaurant-settings'
import { demoAverageCheck } from './demo-statistics'

const rubles = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 })
const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })

function summarize(rows: PilotObservation[], staffHour: number) {
  const guests = new Set(rows.flatMap(row => row.guestId ? [row.guestId] : [])).size
  const returningGuests = new Set<string>()
  const ordersById = new Map<string, PilotObservation['repeatOrders'][number]>()
  for (const row of rows) {
    if (!row.guestId) continue
    for (const order of row.repeatOrders) {
      const daysAfterComplaint = (Date.parse(order.date) - Date.parse(row.date)) / 86400000
      if (daysAfterComplaint > 0 && daysAfterComplaint <= pilotFollowUpDays) {
        returningGuests.add(row.guestId)
        ordersById.set(order.id, order)
      }
    }
  }
  const returning = returningGuests.size
  const orders = [...ordersById.values()]
  const revenue = orders.reduce((sum, order) => sum + order.revenue, 0)
  const orderCosts = orders.reduce((sum, order) => sum + order.variableCost, 0)
  const compensation = rows.reduce((sum, row) => sum + row.cost.compensation, 0)
  const redelivery = rows.reduce((sum, row) => sum + row.cost.redelivery, 0)
  const staff = rows.reduce((sum, row) => sum + row.cost.staffMinutes, 0) * staffHour / 60
  const serviceCost = compensation + redelivery + staff
  const net = revenue - orderCosts - serviceCost
  return { guests, returning, repeats: orders.length, revenue, orderCosts, serviceCost, net,
    delivered: rows.reduce((sum, row) => sum + row.delivered, 0),
    repeatRate: guests ? 100 * returning / guests : undefined,
    netPerGuest: guests ? net / guests : undefined }
}

export function PilotResults({ observations, live }: { observations: PilotObservation[]; live: boolean }) {
  const [point, setPoint] = useState('')
  const [staffHour, setStaffHour] = useState(480)
  const [serviceFee, setServiceFee] = useState(0)
  const groups = (['pilot', 'control'] as const).map(group => summarize(observations.filter(row => row.pilotGroup === group && (!point || row.pointId === point)), staffHour))
  const [pilot, control] = groups
  const effect = pilot.netPerGuest === undefined || control.netPerGuest === undefined ? undefined
    : (pilot.netPerGuest - control.netPerGuest) * pilot.guests - serviceFee
  const money = (value: number | undefined) => value === undefined ? '—' : rubles.format(value)
  const controlAtPilotVolume = control.netPerGuest === undefined ? undefined : control.netPerGuest * pilot.guests
  const rows: { label: string; value: (group: ReturnType<typeof summarize>) => string | number }[] = [
    { label: 'Доставлено заказов', value: group => group.delivered.toLocaleString('ru-RU') },
    { label: 'Проблемные заказы', value: group => group.delivered ? group.guests + ' (' + decimal.format(100 * group.guests / group.delivered) + '%)' : 0 },
    { label: 'Гости, которые вернулись за 30 дней', value: group => group.guests ? group.returning + ' из ' + group.guests + ' (' + decimal.format(group.repeatRate!) + '%)' : '—' },
    { label: 'Всего повторных заказов этих гостей', value: group => group.repeats },
    { label: 'Маржа повторных заказов', value: group => money(group.revenue - group.orderCosts) },
    { label: 'Компенсации, довоз и время сотрудников', value: group => money(group.serviceCost) },
    { label: 'Итог после затрат', value: group => money(group.net) },
  ]
  function cost(label: string, value: number, setValue: (value: number) => void) {
    return <label>{label}<input type="number" min="0" value={value}
      onChange={event => setValue(Math.max(0, Number(event.target.value)))} /></label>
  }
  return <>
    <section className="console-panel">
      <h2>Расчёт выгоды ресторана</h2>
      <p>{live ? 'Ручные прогоны последнего запуска. Учитываются проведённые заказы, обращения и выданные компенсации. Повторные заказы, расходы на довоз и время сотрудников в ручных прогонах не моделируются.'
        : <>Результаты завершённого 60-дневного пилота · средний чек {money(demoAverageCheck)}.<br />
          Общие и проблемные заказы считаем в первые 30 дней, повторный заказ отслеживаем в течение 30 дней после обращения гостя.</>}</p>
      <div className="console-preview">
        <strong>Расчётный эффект на объёме пилота · {money(live ? undefined : effect)}</strong>
        <span>{live ? 'Для расчёта эффекта нужны повторные заказы и фактические затраты обеих групп.' : effect === undefined ? 'Для сравнения нужны данные обеих групп.' : money(pilot.net) + ' (итог пилота) − ' + money(controlAtPilotVolume) + ' (контроль на том же объёме) − ' + money(serviceFee) + ' (сервис) = ' + money(effect)}</span>
      </div>
      {!live && <div className="console-grid console-pilot-costs">
        {cost('Час работы сотрудника, ₽', staffHour, setStaffHour)}
        {cost('Стоимость сервиса за пилот, ₽', serviceFee, setServiceFee)}
      </div>}
    </section>
    <section className="console-panel">
      <h2>Пилот и контроль</h2>
      <label>Точка<select value={point} onChange={event => setPoint(event.target.value)}><option value="">Все точки</option>
        {demoPoints.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <div className="console-table-wrap">
        <table className="console-table">
          <thead><tr><th>Показатель</th>{(['pilot','control'] as PilotGroup[]).map(group => <th key={group}>{groupLabels[group]}</th>)}</tr></thead>
          <tbody>{(live ? [...rows.slice(0, 2), { label: 'Выданные компенсации', value: (group: typeof pilot) => money(group.serviceCost) }] : rows)
            .map(row => <tr key={row.label}><th scope="row">{row.label}</th>{groups.map((group, index) => <td key={index}>{row.value(group)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {!live && <p>Маржа = выручка повторных заказов − их переменные затраты. Итог = маржа − компенсации, довоз и время сотрудников. Для сопоставления делим итог контроля на число его гостей с жалобой и умножаем на число таких гостей в пилоте.</p>}
    </section>
  </>
}
