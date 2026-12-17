'use client'

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase/client'
import {
  SLAB_ROLES,
  fetchTrailingSettings,
  type SlabRole,
  type TrailingSetting,
} from '@/lib/supabase/commissionSlabs'
import { fetchCommissionRates, DEFAULT_COMMISSION_RATES } from '@/lib/supabase/commissionRates'

/* ================================================================
   TRAILING INCOME — one row per referrer, per role.
   Each of their referees' investments trails every `due_month`
   months from its credit date. Cycle 1 is the first anniversary.
   ================================================================ */

interface TrailingIncomeTabProps {
  showToast: (message: string, type?: any) => void
}

interface Line {
  applicationId: string
  investorName: string
  investorGhlId: string
  creditDate: Date | null
  amount: number
  cycle: number
  dueDate: Date | null
  gross: number
  tds: number
  net: number
  paidStatus: 'Paid' | 'Unpaid'
  bankTransferDate: string
}

interface Row {
  clientId: string
  name: string
  ghlId: string
  bank: string
  totalInvestment: number
  nextDue: Date | null
  year: number
  lines: Line[]
}

const QUALIFYING = new Set(['approved', 'credited', 'completed', 'matured'])
const EM = '\u2014'

const codeOf = (c: any) => String(c?.ghl_id || c?.referral_code || '').trim().toUpperCase()
const parentOf = (c: any) => String(c?.referred_by || '').trim().toUpperCase()
const isMcpCode = (code: string) => code.startsWith('MCPGHL')
const isCpCode = (code: string) => !isMcpCode(code) && (code.startsWith('CPLGHL') || code.startsWith('CPGHL'))
const roleOf = (code: string): SlabRole =>
  isMcpCode(code) ? 'master_channel_partner' : isCpCode(code) ? 'channel_partner' : 'general_investor'

const creditDateOf = (a: any) => {
  const raw = a?.final_investment_date || a?.credit_given_at || a?.investment_date || a?.created_at
  if (!raw) return null
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d
}
const amountOf = (a: any) => Number(a?.final_investment_amount || a?.investment_amount || 0) || 0

const addMonths = (d: Date, n: number) => {
  const out = new Date(d.getTime())
  out.setMonth(out.getMonth() + n)
  return out
}
const monthsBetween = (from: Date, to: Date) =>
  (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth())

const fmtINR = (n: number) =>
  '\u20b9' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n || 0)
const fmtDate = (d: Date | null) =>
  d ? d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : EM
const ymd = (d: Date) => d.toISOString().slice(0, 10)

export default function TrailingIncomeTab({ showToast }: TrailingIncomeTabProps) {
  const [role, setRole] = useState<SlabRole>('general_investor')
  const [rows, setRows] = useState<Record<SlabRole, Row[]>>({
    general_investor: [], channel_partner: [], master_channel_partner: [],
  })
  const [settings, setSettings] = useState<TrailingSetting[]>([])
  const [loading, setLoading] = useState(true)
  const [openRow, setOpenRow] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const sb: any = supabase
      const [rates, trailing, clientsRes, appsRes, baRes, kbRes, payRes] = await Promise.all([
        fetchCommissionRates(),
        fetchTrailingSettings(),
        sb.from('clients')
          .select('id, full_name, ghl_id, referral_code, referred_by')
          .is('deleted_at', null),
        sb.from('investment_applications')
          .select('id, client_id, investment_amount, final_investment_amount, status, final_investment_date, credit_given_at, investment_date, created_at'),
        sb.from('bank_accounts').select('client_id, account_number, bank_name'),
        sb.from('kyc_bank_details').select('client_id, account_number, bank_name'),
        sb.from('trailing_income_payouts').select('client_id, application_id, cycle, paid_status, bank_transfer_date'),
      ])

      const tds = (rates || DEFAULT_COMMISSION_RATES).tds
      setSettings(trailing)
      const pctByRole = new Map<string, TrailingSetting>()
      for (const t of trailing) pctByRole.set(t.role, t)

      const clients: any[] = clientsRes?.data || []
      const apps: any[] = (appsRes?.data || []).filter((a: any) =>
        QUALIFYING.has(String(a.status || '').toLowerCase()))

      const bankBy = new Map<string, any>()
      for (const b of (kbRes?.data || [])) if (b?.client_id) bankBy.set(b.client_id, b)
      for (const b of (baRes?.data || [])) if (b?.client_id) bankBy.set(b.client_id, b)

      const paidBy = new Map<string, any>()
      for (const p of (payRes?.data || [])) {
        if (!p?.client_id) continue
        paidBy.set(p.client_id + '|' + (p.application_id || '') + '|' + p.cycle, p)
      }

      const clientById = new Map<string, any>()
      for (const c of clients) clientById.set(c.id, c)

      const byParent = new Map<string, any[]>()
      for (const c of clients) {
        const p = parentOf(c)
        if (!p) continue
        if (!byParent.has(p)) byParent.set(p, [])
        byParent.get(p)!.push(c)
      }

      const appsByClient = new Map<string, any[]>()
      for (const a of apps) {
        if (!a.client_id) continue
        if (!appsByClient.has(a.client_id)) appsByClient.set(a.client_id, [])
        appsByClient.get(a.client_id)!.push(a)
      }

      const now = new Date()
      const out: Record<SlabRole, Row[]> = {
        general_investor: [], channel_partner: [], master_channel_partner: [],
      }

      for (const referrer of clients) {
        const code = codeOf(referrer)
        if (!code) continue
        const referees = byParent.get(code) || []
        if (referees.length === 0) continue

        const r = roleOf(code)
        const setting = pctByRole.get(r)
        const pct = setting?.percentage || 0
        const dueMonth = setting?.due_month || 12
        if (dueMonth <= 0) continue

        const lines: Line[] = []
        let total = 0

        for (const inv of referees) {
          for (const a of (appsByClient.get(inv.id) || [])) {
            const credit = creditDateOf(a)
            const amount = amountOf(a)
            if (!credit || amount <= 0) continue
            total += amount

            const elapsed = Math.max(0, Math.floor(monthsBetween(credit, now) / dueMonth))
            const cycle = elapsed + 1
            const dueDate = addMonths(credit, cycle * dueMonth)
            const gross = amount * pct / 100
            const tdsAmt = gross * tds / 100
            const rec = paidBy.get(referrer.id + '|' + a.id + '|' + cycle)

            lines.push({
              applicationId: a.id,
              investorName: inv.full_name || EM,
              investorGhlId: inv.ghl_id || EM,
              creditDate: credit,
              amount,
              cycle,
              dueDate,
              gross,
              tds: tdsAmt,
              net: gross - tdsAmt,
              paidStatus: rec?.paid_status === 'paid' ? 'Paid' : 'Unpaid',
              bankTransferDate: rec?.bank_transfer_date || '',
            })
          }
        }

        if (lines.length === 0) continue
        lines.sort((x, y) => (x.dueDate?.getTime() || 0) - (y.dueDate?.getTime() || 0))
        const bank = bankBy.get(referrer.id)

        out[r].push({
          clientId: referrer.id,
          name: referrer.full_name || EM,
          ghlId: referrer.ghl_id || referrer.referral_code || EM,
          bank: bank ? ((bank.bank_name || '') + (bank.account_number ? ' \u00b7 ' + bank.account_number : '')).trim() || EM : EM,
          totalInvestment: total,
          nextDue: lines[0].dueDate,
          year: lines[0].cycle,
          lines,
        })
      }

      for (const key of Object.keys(out) as SlabRole[]) {
        out[key].sort((a, b) => (a.nextDue?.getTime() || 0) - (b.nextDue?.getTime() || 0))
      }
      setRows(out)
    } catch (e: any) {
      showToast(e?.message || 'Could not load trailing income', 'error')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  useEffect(() => { load() }, [load])

  const markPaid = async (row: Row, line: Line) => {
    const today = ymd(new Date())
    if (line.paidStatus === 'Paid') {
      if (typeof window !== 'undefined'
        && !window.confirm('Put this trailing payout back to Unpaid?')) return
      const sb: any = supabase
      const { error } = await sb.from('trailing_income_payouts')
        .update({ paid_status: 'unpaid', bank_transfer_date: null, paid_status_updated_on: new Date().toISOString() })
        .eq('client_id', row.clientId)
        .eq('application_id', line.applicationId)
        .eq('cycle', line.cycle)
      if (error) { showToast(error.message || 'Could not update', 'error'); return }
      showToast('Marked unpaid', 'success')
      load()
      return
    }
    const entered = typeof window === 'undefined'
      ? today
      : window.prompt('Bank transfer date (YYYY-MM-DD)', today)
    if (!entered) return
    const date = entered.trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      showToast('Date has to look like ' + today, 'warning')
      return
    }
    const setting = settings.find(s => s.role === role)
    const sb: any = supabase
    const { error } = await sb.from('trailing_income_payouts').upsert({
      client_id: row.clientId,
      application_id: line.applicationId,
      cycle: line.cycle,
      due_date: line.dueDate ? ymd(line.dueDate) : date,
      role,
      investment_amount: Math.round(line.amount),
      percentage: setting?.percentage || 0,
      gross_income: Math.round(line.gross),
      tds: Math.round(line.tds),
      net_income: Math.round(line.net),
      paid_status: 'paid',
      bank_transfer_date: date,
      paid_status_updated_on: new Date().toISOString(),
    }, { onConflict: 'client_id,application_id,cycle' })
    if (error) { showToast(error.message || 'Could not record the payout', 'error'); return }
    showToast('Marked paid on ' + date, 'success')
    load()
  }

  const list = rows[role]
  const setting = useMemo(() => settings.find(s => s.role === role), [settings, role])

  const th = 'text-left py-2 px-3 text-[10px] text-gray-500 uppercase tracking-wider font-semibold'
  const td = 'py-2 px-3 text-xs text-gray-300'

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {SLAB_ROLES.map(r => (
          <button
            key={r.id}
            type="button"
            onClick={() => { setRole(r.id); setOpenRow(null) }}
            className={
              'text-xs font-semibold px-3 py-2 rounded-lg border transition-colors ' +
              (role === r.id
                ? 'border-brand-red/50 bg-brand-red/10 text-white'
                : 'border-white/[0.08] text-gray-400 hover:text-white hover:bg-white/[0.04]')
            }
          >
            {r.label}
          </button>
        ))}
      </div>

      <p className="text-[11px] text-gray-500">
        {setting && setting.percentage > 0
          ? setting.percentage + '% of each investment, every ' + setting.due_month + ' month(s) from its credit date.'
          : 'No trailing percentage set for this role yet \u2014 add one under Referral Settings \u2192 Trailing Income.'}
      </p>

      {loading ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-gray-500 italic">Nobody in this role has a referred investment yet.</p>
      ) : (
        <div className="bg-white/[0.02] border border-white/[0.06] rounded-xl overflow-x-auto">
          <table className="w-full min-w-[900px]">
            <thead className="border-b border-white/[0.06]">
              <tr>
                <th className={th}>Referral Name</th>
                <th className={th}>User ID</th>
                <th className={th}>Total Investment</th>
                <th className={th}>Bank Detail</th>
                <th className={th}>Next Due Date</th>
                <th className={th}>Year</th>
                <th className={th}>Investments</th>
              </tr>
            </thead>
            <tbody>
              {list.map(row => (
                <Fragment key={row.clientId}>
                  <tr className="border-b border-white/[0.04]">
                    <td className={td + ' text-white font-medium'}>{row.name}</td>
                    <td className={td + ' font-mono'}>{row.ghlId}</td>
                    <td className={td + ' text-white font-semibold'}>{fmtINR(row.totalInvestment)}</td>
                    <td className={td}>{row.bank}</td>
                    <td className={td}>{fmtDate(row.nextDue)}</td>
                    <td className={td}>Year {row.year}</td>
                    <td className={td}>
                      <button
                        type="button"
                        onClick={() => setOpenRow(openRow === row.clientId ? null : row.clientId)}
                        className="text-[11px] font-semibold px-2 py-1 rounded-lg border border-white/[0.12] text-gray-300 hover:bg-white/[0.06]"
                      >
                        {openRow === row.clientId ? 'Hide' : 'View'} ({row.lines.length})
                      </button>
                    </td>
                  </tr>
                  {openRow === row.clientId ? (
                    <tr className="border-b border-white/[0.06] bg-white/[0.02]">
                      <td colSpan={7} className="px-3 py-3">
                        <table className="w-full">
                          <thead>
                            <tr>
                              <th className={th}>Investor</th>
                              <th className={th}>Credit Date</th>
                              <th className={th}>Amount</th>
                              <th className={th}>Year</th>
                              <th className={th}>Due Date</th>
                              <th className={th}>Trailing</th>
                              <th className={th}>Paid</th>
                            </tr>
                          </thead>
                          <tbody>
                            {row.lines.map(l => (
                              <tr key={l.applicationId + '-' + l.cycle}>
                                <td className={td}>{l.investorName}<span className="text-gray-600 font-mono ml-1">{l.investorGhlId}</span></td>
                                <td className={td}>{fmtDate(l.creditDate)}</td>
                                <td className={td}>{fmtINR(l.amount)}</td>
                                <td className={td}>Year {l.cycle}</td>
                                <td className={td}>{fmtDate(l.dueDate)}</td>
                                <td className={td}>
                                  <span className="text-emerald-400 font-semibold">{fmtINR(l.net)}</span>
                                  <span className="text-[10px] text-gray-500 ml-1">gross {fmtINR(l.gross)}</span>
                                </td>
                                <td className={td}>
                                  <button
                                    type="button"
                                    onClick={() => markPaid(row, l)}
                                    className={
                                      'text-[10px] font-semibold px-2 py-1 rounded-lg border ' +
                                      (l.paidStatus === 'Paid'
                                        ? 'border-emerald-500/40 text-emerald-300'
                                        : 'border-white/[0.12] text-gray-400 hover:bg-white/[0.06]')
                                    }
                                  >
                                    {l.paidStatus}
                                    {l.bankTransferDate ? ' \u00b7 ' + String(l.bankTransferDate).slice(0, 10) : ''}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
