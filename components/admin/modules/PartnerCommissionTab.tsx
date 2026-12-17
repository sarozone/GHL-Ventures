'use client'

/* ===============================================================
   PARTNER COMMISSION - Channel Partner / Master Channel Partner

   Identity lives on clients.ghl_id:
     CPLGHL*** / CPGHL***  -> Channel Partner
     MCPGHL***             -> Master Channel Partner
   Attribution walks clients.referred_by -> parent ghl_id.

   Month filter keys off the investment CREDIT date
   (final_investment_date -> credit_given_at -> investment_date
   -> created_at). The slab rate still reads LIFETIME sales, so a
   partner does not drop a slab just because you filtered a month.
   =============================================================== */

import { useState, useEffect, useCallback, useMemo } from 'react'
import { RefreshCw, Download, Users } from 'lucide-react'
import AdminGlass from '../shared/AdminGlass'
import AdminDataTable, { type Column } from '../shared/AdminDataTable'
import AdminBadge from '../shared/AdminBadge'
import AdminEmptyState from '../shared/AdminEmptyState'
import AdminModal, { ModalButton } from '../shared/AdminModal'
import { supabase } from '@/lib/supabase/client'
import { fetchCommissionRates, saveCommissionRates, DEFAULT_COMMISSION_RATES, type CommissionRates } from '@/lib/supabase/commissionRates'
import { fetchSlabs, effectiveRate, type CommissionSlab } from '@/lib/supabase/commissionSlabs'

type ShowToast = (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void

let RATES: CommissionRates = { ...DEFAULT_COMMISSION_RATES }
let SLABS: CommissionSlab[] = []
const EM = '\u2014'

const QUALIFYING = new Set(['approved', 'credited', 'completed'])

const fmtINR = (n: number) =>
  '\u20B9' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(n || 0))

const fmtDate = (d: any) => {
  if (!d) return EM
  const x = new Date(d)
  if (isNaN(x.getTime())) return EM
  return x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

const monthKeyOf = (d: any) => {
  if (!d) return ''
  const x = new Date(d)
  if (isNaN(x.getTime())) return ''
  return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0')
}

const monthLabel = (k: string) => {
  const parts = k.split('-')
  const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, 1)
  return dt.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
}

const creditDateOf = (a: any) =>
  a?.final_investment_date || a?.credit_given_at || a?.investment_date || a?.created_at || null

const amountOf = (a: any) => Number(a?.final_investment_amount) || Number(a?.investment_amount) || 0


const codeOf = (c: any) => String(c?.ghl_id || c?.referral_code || '').trim().toUpperCase()
const parentOf = (c: any) => String(c?.referred_by || '').trim().toUpperCase()
const isMcpCode = (code: string) => code.startsWith('MCPGHL')
const isCpCode = (code: string) => !isMcpCode(code) && (code.startsWith('CPLGHL') || code.startsWith('CPGHL'))

interface InvestorLine {
  key: string
  name: string
  ghlId: string
  date: any
  amount: number
  via: string
}

interface PartnerRow {
  id: string
  code: string
  name: string
  email: string
  phone: string
  ghlId: string
  accountNumber: string
  accountHolder: string
  ifsc: string
  bankName: string
  branch: string
  pan: string
  dob: string
  panAadhaarLinked: string
  paidStatus: string
  bankTransferDate: string
  paidStatusUpdatedOn: string
  investorCount: number
  cpCount: number
  totalSales: number
  lifetimeSales: number
  rate: number
  commission: number
  tds: number
  net: number
  children: { name: string; code: string; amount: number }[]
  investors: InvestorLine[]
}

const csvCell = (v: any) => {
  const s = v === null || v === undefined ? '' : String(v)
  return '"' + s.replace(/"/g, '""') + '"'
}

export default function PartnerCommissionTab({
  tier,
  showToast,
}: {
  tier: 'cp' | 'mcp' | 'gi'
  showToast: ShowToast
}) {
  const [rows, setRows] = useState<PartnerRow[]>([])
  const [monthOptions, setMonthOptions] = useState<string[]>([])
  const [monthKey, setMonthKey] = useState('all')
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<PartnerRow | null>(null)
  const [investorsOf, setInvestorsOf] = useState<PartnerRow | null>(null)
  const [rateForm, setRateForm] = useState<CommissionRates>({ ...DEFAULT_COMMISSION_RATES })
  const [rateSaving, setRateSaving] = useState(false)
  const [rateMsg, setRateMsg] = useState('')

  const load = useCallback(async () => {
    RATES = await fetchCommissionRates()
    SLABS = await fetchSlabs()
    setRateForm({ ...RATES })
    setLoading(true)
    try {
      const sb: any = supabase
      const [clientsRes, appsRes, baRes, kbRes, kiRes, payRes] = await Promise.all([
        sb.from('clients')
          .select('id, full_name, email, phone, ghl_id, referral_code, referred_by, pan, dob, commission_override_pct')
          .is('deleted_at', null),
        sb.from('investment_applications')
          .select('client_id, investment_amount, final_investment_amount, status, final_investment_date, credit_given_at, investment_date, created_at'),
        sb.from('bank_accounts').select('client_id, account_number, account_holder_name, ifsc_code, bank_name, branch_name'),
        sb.from('kyc_bank_details').select('client_id, account_number, account_holder_name, ifsc_code, bank_name, branch_name'),
        sb.from('kyc_identity_details').select('client_id, pan_number, dob, pan_aadhaar_linked'),
        sb.from('referral_income_payouts').select('client_id, period, paid_status, bank_transfer_date, paid_status_updated_on'),
      ])

      const clients: any[] = clientsRes?.data || []
      const apps: any[] = appsRes?.data || []

      // Bank: a real bank_accounts row wins, KYC capture is the fallback.
      const bankBy = new Map<string, any>()
      for (const b of (kbRes?.data || [])) if (b?.client_id) bankBy.set(b.client_id, b)
      for (const b of (baRes?.data || [])) if (b?.client_id) bankBy.set(b.client_id, b)

      // PAN / DOB / PAN-Aadhaar come from the KYC capture, with the older
      // columns on clients as the fallback.
      const identBy = new Map<string, any>()
      for (const k of (kiRes?.data || [])) if (k?.client_id) identBy.set(k.client_id, k)

      // Paid status for the period on screen.
      const payBy = new Map<string, any>()
      for (const p of (payRes?.data || [])) {
        if (!p?.client_id) continue
        if (monthKey !== 'all' && String(p.period || '') !== monthKey) continue
        payBy.set(p.client_id, p)
      }

      const qual = apps.filter(a => QUALIFYING.has(String(a.status || '').toLowerCase()))

      const monthsSet = new Set<string>()
      for (const a of qual) {
        const k = monthKeyOf(creditDateOf(a))
        if (k) monthsSet.add(k)
      }
      const months = Array.from(monthsSet).sort().reverse()
      setMonthOptions(months)

      const inMonth = (a: any) => monthKey === 'all' || monthKeyOf(creditDateOf(a)) === monthKey

      const lifetimeBy = new Map<string, number>()
      const monthBy = new Map<string, number>()
      const linesBy = new Map<string, { date: any; amount: number }[]>()
      for (const a of qual) {
        const amt = amountOf(a)
        lifetimeBy.set(a.client_id, (lifetimeBy.get(a.client_id) || 0) + amt)
        if (!inMonth(a)) continue
        monthBy.set(a.client_id, (monthBy.get(a.client_id) || 0) + amt)
        const arr = linesBy.get(a.client_id) || []
        arr.push({ date: creditDateOf(a), amount: amt })
        linesBy.set(a.client_id, arr)
      }

      const byParent = new Map<string, any[]>()
      for (const c of clients) {
        const p = parentOf(c)
        if (!p) continue
        if (!byParent.has(p)) byParent.set(p, [])
        byParent.get(p)!.push(c)
      }

      const isPartnerClient = (c: any) => {
        const k = codeOf(c)
        return isCpCode(k) || isMcpCode(k)
      }
      const investorsUnder = (code: string) =>
        (byParent.get(code) || []).filter(c => !isPartnerClient(c))

      const linesFor = (c: any, via: string): InvestorLine[] =>
        (linesBy.get(c.id) || []).map((l, i) => ({
          key: c.id + '-' + i,
          name: c.full_name || EM,
          ghlId: c.ghl_id || EM,
          date: l.date,
          amount: l.amount,
          via,
        }))

      const partners = clients.filter(c => {
        const code = codeOf(c)
        if (tier === 'mcp') return isMcpCode(code)
        if (tier === 'gi') {
          // A plain investor earns a row only once somebody sits under their
          // code; without that every client on the book would be listed.
          return !!code && !isMcpCode(code) && !isCpCode(code)
            && (byParent.get(code) || []).length > 0
        }
        return isCpCode(code)
      })

      const out: PartnerRow[] = partners.map(p => {
        const code = codeOf(p)
        const bank = bankBy.get(p.id) || {}
        const ident = identBy.get(p.id) || {}
        const pay = payBy.get(p.id) || {}
        const linkedRaw = ident.pan_aadhaar_linked
        const base = {
          id: p.id,
          code,
          name: p.full_name || EM,
          email: p.email || EM,
          phone: p.phone || EM,
          ghlId: p.ghl_id || EM,
          accountNumber: bank.account_number || '',
          accountHolder: bank.account_holder_name || p.full_name || '',
          ifsc: bank.ifsc_code || '',
          bankName: bank.bank_name || '',
          branch: bank.branch_name || '',
          pan: ident.pan_number || p.pan || '',
          dob: ident.dob || p.dob || '',
          panAadhaarLinked: linkedRaw === true ? 'Linked'
            : linkedRaw === false || linkedRaw === null || linkedRaw === undefined ? 'Pending'
            : String(linkedRaw),
          paidStatus: pay.paid_status === 'paid' ? 'Paid' : 'Unpaid',
          bankTransferDate: pay.bank_transfer_date || '',
          paidStatusUpdatedOn: pay.paid_status_updated_on || '',
        }

        if (tier === 'cp' || tier === 'gi') {
          const invs = investorsUnder(code)
          const children: { name: string; code: string; amount: number }[] = []
          const investors: InvestorLine[] = []
          let totalSales = 0
          let lifetimeSales = 0
          for (const c of invs) {
            lifetimeSales += lifetimeBy.get(c.id) || 0
            const amt = monthBy.get(c.id) || 0
            if (!(amt > 0)) continue
            totalSales += amt
            children.push({ name: c.full_name || EM, code: c.ghl_id || EM, amount: amt })
            investors.push(...linesFor(c, 'Direct'))
          }
          const rate = effectiveRate(SLABS, tier === 'gi' ? 'general_investor' : 'channel_partner', totalSales, p.commission_override_pct)
          const commission = totalSales * rate / 100
          const tds = commission * RATES.tds / 100
          return {
            ...base,
            investorCount: children.length,
            cpCount: 0,
            totalSales,
            lifetimeSales,
            rate,
            commission,
            tds,
            net: commission - tds,
            children,
            investors,
          }
        }

        // Master partner: own direct investors PLUS every CP beneath them.
        const cps = (byParent.get(code) || []).filter(c => isCpCode(codeOf(c)))
        const seen = new Set<string>()
        const children: { name: string; code: string; amount: number }[] = []
        const investors: InvestorLine[] = []
        let totalSales = 0
        let lifetimeSales = 0
        let investorCount = 0

        for (const c of investorsUnder(code)) {
          if (seen.has(c.id)) continue
          seen.add(c.id)
          lifetimeSales += lifetimeBy.get(c.id) || 0
          const amt = monthBy.get(c.id) || 0
          if (!(amt > 0)) continue
          totalSales += amt
          investorCount += 1
          children.push({ name: (c.full_name || EM) + ' (direct)', code: c.ghl_id || EM, amount: amt })
          investors.push(...linesFor(c, 'Direct'))
        }

        for (const cp of cps) {
          const cpCode = codeOf(cp)
          const cpName = cp.full_name || cpCode
          let amount = 0
          for (const c of investorsUnder(cpCode)) {
            if (seen.has(c.id)) continue
            seen.add(c.id)
            lifetimeSales += lifetimeBy.get(c.id) || 0
            const amt = monthBy.get(c.id) || 0
            if (!(amt > 0)) continue
            amount += amt
            investorCount += 1
            investors.push(...linesFor(c, cpName))
          }
          totalSales += amount
          children.push({ name: cpName, code: cpCode, amount })
        }

        const rate = effectiveRate(SLABS, 'master_channel_partner', totalSales, p.commission_override_pct)
        const commission = totalSales * rate / 100
        const tds = commission * RATES.tds / 100
        return {
          ...base,
          investorCount,
          cpCount: cps.length,
          totalSales,
          lifetimeSales,
          rate,
          commission,
          tds,
          net: commission - tds,
          children,
          investors,
        }
      })

      out.sort((a, b) => b.totalSales - a.totalSales)
      setRows(out)
    } catch (e: any) {
      showToast('Failed to load partners: ' + (e?.message || 'unknown'), 'error')
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [tier, showToast, monthKey])

  useEffect(() => { load() }, [load])

  const totals = useMemo(() => ({
    partners: rows.length,
    sales: rows.reduce((s, r) => s + r.totalSales, 0),
    commission: rows.reduce((s, r) => s + r.commission, 0),
    net: rows.reduce((s, r) => s + r.net, 0),
  }), [rows])

  const periodLabel = monthKey === 'all' ? 'All months' : monthLabel(monthKey)

  const handleExport = () => {
    if (rows.length === 0) { showToast('Nothing to export', 'warning'); return }
    const isMcp = tier === 'mcp'
    const head = [
      'S.No',
      ...(isMcp ? ['Referral Type', 'MCP ID', 'MCP Name'] : ['Referral ID', 'Referral Name']),
      'PAN Number', 'DOB', 'PAN & Aadhar Linked',
      'A/C Holder Name', 'Branch Name', 'Account No', 'IFSC',
      'Total Investors', 'Total Investment', 'Gross %',
      'Gross Ref Income', 'TDS (' + RATES.tds + '%)', 'Success Fee',
      'Bank Transfer Date', 'Paid Status', 'Paid Status Updated On',
    ]
    const body = rows.map((r, i) => [
      i + 1,
      ...(isMcp ? ['Direct', r.code, r.name] : [r.code, r.name]),
      r.pan || '-', r.dob || '-', r.panAadhaarLinked,
      r.accountHolder || r.name, r.branch || '-',
      r.accountNumber ? "'" + r.accountNumber : '', r.ifsc || '',
      r.investorCount, Math.round(r.totalSales), r.rate + '%',
      Math.round(r.commission), Math.round(r.tds), Math.round(r.net),
      r.bankTransferDate || '', r.paidStatus, r.paidStatusUpdatedOn || '',
    ])
    const csv = '\uFEFF' + [head, ...body].map(line => line.map(csvCell).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    const stamp = (monthKey === 'all' ? 'all' : monthKey)
    a.download = (isMcp ? 'Referral_Income_MCP_Report_'
      : tier === 'gi' ? 'Referral_Income_Report_' : 'Referral_Income_Report_CP_') + stamp + '.csv'
    a.click()
    URL.revokeObjectURL(url)
    showToast('Exported ' + rows.length + ' rows', 'success')
  }

  // Weekly report 17-12-2026: record the referral payout for the month on
  // screen. The row snapshots the numbers as they stand, so a later slab
  // change never rewrites a payout that was already made.
  const togglePaid = async (row: PartnerRow) => {
    if (monthKey === 'all') {
      showToast('Pick a month before recording a payout', 'warning')
      return
    }
    const sb: any = supabase
    try {
      if (row.paidStatus === 'Paid') {
        if (typeof window !== 'undefined'
          && !window.confirm('Put ' + row.name + ' back to Unpaid for ' + monthKey + '?')) return
        const { error } = await sb
          .from('referral_income_payouts')
          .update({
            paid_status: 'unpaid',
            bank_transfer_date: null,
            paid_status_updated_on: new Date().toISOString(),
          })
          .eq('client_id', row.id)
          .eq('period', monthKey)
        if (error) { showToast(error.message || 'Could not update the payout', 'error'); return }
        showToast('Marked unpaid', 'success')
      } else {
        const today = new Date().toISOString().slice(0, 10)
        const entered = typeof window === 'undefined'
          ? today
          : window.prompt('Bank transfer date (YYYY-MM-DD) for ' + row.name, today)
        if (!entered) return
        const date = entered.trim()
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          showToast('Date has to look like ' + today, 'warning')
          return
        }
        const { error } = await sb
          .from('referral_income_payouts')
          .upsert({
            client_id: row.id,
            period: monthKey,
            role: tier === 'mcp' ? 'master_channel_partner'
              : tier === 'gi' ? 'general_investor' : 'channel_partner',
            total_investors: tier === 'mcp' ? row.cpCount : row.investorCount,
            total_investment: Math.round(row.totalSales),
            gross_pct: row.rate,
            gross_income: Math.round(row.commission),
            tds: Math.round(row.tds),
            net_income: Math.round(row.net),
            paid_status: 'paid',
            bank_transfer_date: date,
            paid_status_updated_on: new Date().toISOString(),
          }, { onConflict: 'client_id,period' })
        if (error) { showToast(error.message || 'Could not record the payout', 'error'); return }
        showToast('Marked paid on ' + date, 'success')
      }
      load()
    } catch (e: any) {
      showToast(e?.message || 'Could not update the payout', 'error')
    }
  }

  const columns: Column<PartnerRow>[] = [
    {
      key: 'name', label: tier === 'gi' ? 'Investor' : tier === 'cp' ? 'Channel Partner' : 'Master Partner', sortable: true,
      render: (row) => (
        <div>
          <p className="text-sm font-medium text-white">{row.name}</p>
          <p className="text-[11px] text-gray-500 font-mono">{row.code}</p>
        </div>
      ),
    },
    {
      key: 'email', label: 'Contact',
      render: (row) => (
        <div>
          <p className="text-xs text-gray-300">{row.email}</p>
          <p className="text-[11px] text-gray-500">{row.phone}</p>
        </div>
      ),
    },
    {
      key: 'bankName', label: 'Bank',
      render: (row) => (
        row.accountNumber || row.bankName ? (
          <div>
            <p className="text-xs text-gray-300">{row.bankName || EM}</p>
            <p className="text-[11px] text-gray-500 font-mono">{row.accountNumber || EM}{row.ifsc ? ' \u00B7 ' + row.ifsc : ''}</p>
          </div>
        ) : <span className="text-[11px] text-gray-600 italic">Not on file</span>
      ),
    },
    tier === 'mcp'
      ? { key: 'cpCount', label: 'CPs', sortable: true, width: '70px',
          render: (row) => <span className="text-xs text-gray-300">{row.cpCount}</span> }
      : { key: 'investorCount', label: 'Investors', sortable: true, width: '90px',
          render: (row) => <span className="text-xs text-gray-300">{row.investorCount}</span> },
    {
      key: 'totalSales', label: 'Total Investment', sortable: true,
      render: (row) => <span className="text-sm text-white font-semibold">{fmtINR(row.totalSales)}</span>,
    },
    {
      key: 'rate', label: 'Rate', sortable: true, width: '80px',
      render: (row) => (
        <AdminBadge
          label={row.rate + '%'}
          variant={'info'}
          size="sm"
        />
      ),
    },
    {
      key: 'commission', label: 'Commission', sortable: true,
      render: (row) => <span className="text-sm text-gray-200 font-semibold">{fmtINR(row.commission)}</span>,
    },
    {
      key: 'net', label: 'Success Fee (after ' + RATES.tds + '% TDS)', sortable: true,
      render: (row) => (
        <div>
          <p className="text-sm text-emerald-400 font-semibold">{fmtINR(row.net)}</p>
          <p className="text-[10px] text-gray-500">TDS {fmtINR(row.tds)}</p>
        </div>
      ),
    },
    {
      key: 'paidStatus', label: 'Paid Status', sortable: true, width: '150px',
      render: (row) => (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); togglePaid(row) }}
          className="text-left"
          title={monthKey === 'all' ? 'Pick a month to record a payout' : 'Click to change'}
        >
          <AdminBadge
            label={row.paidStatus}
            variant={row.paidStatus === 'Paid' ? 'success' : 'info'}
            size="sm"
          />
          {row.bankTransferDate ? (
            <p className="text-[10px] text-gray-500 mt-0.5">{String(row.bankTransferDate).slice(0, 10)}</p>
          ) : null}
        </button>
      ),
    },
    {
      key: 'actions', label: '', width: '170px',
      render: (row) => (
        <div className="flex items-center gap-1.5">
          <button
            onClick={(e) => { e.stopPropagation(); setInvestorsOf(row) }}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-gray-300 bg-white/[0.04] border border-white/[0.08] hover:bg-white/[0.08] hover:text-white transition-colors"
          >
            <Users className="w-3 h-3" /> Investors
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); setSelected(row) }}
            className="px-2 py-1 rounded-lg text-[11px] font-semibold text-gray-300 bg-white/[0.04] border border-white/[0.08] hover:bg-white/[0.08] hover:text-white transition-colors"
          >
            Breakdown
          </button>
        </div>
      ),
    },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">
            {tier === 'cp' ? 'Channel Partner Referral' : 'Master Channel Partner Referral'}
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            {tier === 'cp'
              ? 'Investors brought in directly by a channel partner. The slab rate reads lifetime credited sales.'
              : 'Their own direct investors plus everything the channel partners beneath them brought in, at a flat 0.5%.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={monthKey}
            onChange={(e) => setMonthKey(e.target.value)}
            className="px-3 py-2 rounded-xl text-xs font-medium text-gray-200 bg-white/[0.03] border border-white/[0.08] focus:outline-none focus:border-white/20"
          >
            <option value="all" className="bg-[#1a1a1a]">All months</option>
            {monthOptions.map(m => (
              <option key={m} value={m} className="bg-[#1a1a1a]">{monthLabel(m)}</option>
            ))}
          </select>
          <button
            onClick={handleExport}
            className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-gray-300 bg-white/[0.03] border border-white/[0.06] hover:bg-white/[0.06] hover:text-white transition-colors"
          >
            <Download className="w-3.5 h-3.5" /> Export
          </button>
          <button
            onClick={load}
            className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-gray-300 bg-white/[0.03] border border-white/[0.06] hover:bg-white/[0.06] hover:text-white transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <AdminGlass padding="p-4">
          <p className="text-[11px] text-gray-500 uppercase tracking-wider font-medium">
            {tier === 'gi' ? 'Investors' : tier === 'cp' ? 'Channel Partners' : 'Master Partners'}
          </p>
          <p className="text-xl font-bold text-white mt-1">{totals.partners}</p>
        </AdminGlass>
        <AdminGlass padding="p-4">
          <p className="text-[11px] text-gray-500 uppercase tracking-wider font-medium">Investment ({periodLabel})</p>
          <p className="text-xl font-bold text-white mt-1">{fmtINR(totals.sales)}</p>
        </AdminGlass>
        <AdminGlass padding="p-4">
          <p className="text-[11px] text-gray-500 uppercase tracking-wider font-medium">Commission</p>
          <p className="text-xl font-bold text-white mt-1">{fmtINR(totals.commission)}</p>
        </AdminGlass>
        <AdminGlass padding="p-4">
          <p className="text-[11px] text-gray-500 uppercase tracking-wider font-medium">Net Payable</p>
          <p className="text-xl font-bold text-emerald-400 mt-1">{fmtINR(totals.net)}</p>
        </AdminGlass>
      </div>

      <AdminGlass padding="p-4">
        <div className="flex items-center justify-between gap-3 mb-3">
          <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">Commission rates</p>
          <button
            type="button"
            disabled={rateSaving}
            onClick={async () => {
              setRateSaving(true)
              setRateMsg('')
              try {
                const res: any = await saveCommissionRates(rateForm)
                if (res === false) {
                  setRateMsg('Save failed')
                } else {
                  RATES = { ...rateForm }
                  setRateMsg('Saved')
                  await load()
                }
              } catch {
                setRateMsg('Save failed')
              } finally {
                setRateSaving(false)
              }
            }}
            className="text-[11px] font-semibold px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50"
          >
            {rateSaving ? 'Saving...' : 'Save rates'}
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {([
            ['direct', 'Direct CPL'],
            ['parentCpl', 'Parent CPL'],
            ['mcp', 'MCP override'],
            ['tds', 'TDS'],
          ] as [keyof CommissionRates, string][]).map(([k, label]) => (
            <label key={k} className="block bg-white/[0.03] border border-white/[0.06] rounded-lg px-3 py-2">
              <span className="block text-[10px] text-gray-500 uppercase tracking-wider">{label}</span>
              <span className="flex items-baseline gap-1">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="100"
                  value={rateForm[k]}
                  onChange={(e) => setRateForm((p) => ({ ...p, [k]: Number(e.target.value) } as CommissionRates))}
                  className="w-full bg-transparent text-white text-sm font-semibold outline-none"
                />
                <span className="text-xs text-gray-500">%</span>
              </span>
            </label>
          ))}
        </div>
        <p className="text-[10px] text-gray-500 mt-2">
          {rateForm.direct}% goes to the CPL who brought the investor in, {rateForm.parentCpl}% to the CPL above
          them and {rateForm.mcp}% to the MCP above that. Only applications that are approved, credited or
          completed count, and the month filter uses the investment credit date. TDS is deducted at {rateForm.tds}%.
        </p>
        {rateMsg ? (
          <p className={'text-[10px] mt-1 ' + (rateMsg === 'Saved' ? 'text-emerald-400' : 'text-amber-400')}>{rateMsg}</p>
        ) : null}
      </AdminGlass>

      {loading ? (
        <AdminGlass padding="p-10"><div className="text-center text-sm text-gray-500">Loading partners\u2026</div></AdminGlass>
      ) : rows.length === 0 ? (
        <AdminGlass>
          <AdminEmptyState
            title={tier === 'gi' ? 'No investor referrals yet' : tier === 'cp' ? 'No channel partners yet' : 'No master partners yet'}
            description={tier === 'gi'
              ? 'An investor shows up here once another client is referred under their GHL ID.'
              : 'A client becomes one once their GHL ID is set to ' + (tier === 'cp' ? 'CPLGHL' : 'MCPGHL') + '\u2026 on their profile.'}
          />
        </AdminGlass>
      ) : (
        <AdminDataTable<PartnerRow>
          columns={columns}
          data={rows}
          searchKeys={['name', 'code', 'email', 'phone', 'ghlId']}
          searchPlaceholder="Search by name, code, email…"
          title={(tier === 'gi' ? 'Investor Referrals' : tier === 'cp' ? 'Channel Partners' : 'Master Channel Partners') + ' \u00B7 ' + periodLabel}
          searchable
          emptyMessage="No matching partners"
        />
      )}

      <AdminModal
        isOpen={!!investorsOf}
        onClose={() => setInvestorsOf(null)}
        title={investorsOf ? investorsOf.name + ' \u2014 investors' : 'Investors'}
        subtitle={investorsOf ? investorsOf.code + ' \u00B7 ' + periodLabel : ''}
        maxWidth="max-w-3xl"
        footer={<ModalButton onClick={() => setInvestorsOf(null)}>Close</ModalButton>}
      >
        {investorsOf && (
          <div className="space-y-3">
            <div className="flex items-center gap-6">
              <div>
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">Investors</p>
                <p className="text-sm text-white font-semibold mt-1">{investorsOf.investors.length}</p>
              </div>
              <div>
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">Total Invested</p>
                <p className="text-sm text-white font-semibold mt-1">{fmtINR(investorsOf.totalSales)}</p>
              </div>
            </div>
            {investorsOf.investors.length === 0 ? (
              <p className="text-xs text-gray-500 italic">No credited investments in this period.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.06]">
                      <th className="text-left py-2 text-[10px] text-gray-500 uppercase tracking-wider">Investor</th>
                      <th className="text-left py-2 text-[10px] text-gray-500 uppercase tracking-wider">GHL ID</th>
                      <th className="text-left py-2 text-[10px] text-gray-500 uppercase tracking-wider">Credit Date</th>
                      {tier === 'mcp' && <th className="text-left py-2 text-[10px] text-gray-500 uppercase tracking-wider">Via</th>}
                      <th className="text-right py-2 text-[10px] text-gray-500 uppercase tracking-wider">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {investorsOf.investors.map(iv => (
                      <tr key={iv.key} className="border-b border-white/[0.04]">
                        <td className="py-2 text-gray-200">{iv.name}</td>
                        <td className="py-2 text-gray-500 font-mono text-[11px]">{iv.ghlId}</td>
                        <td className="py-2 text-gray-400">{fmtDate(iv.date)}</td>
                        {tier === 'mcp' && <td className="py-2 text-gray-400">{iv.via}</td>}
                        <td className="py-2 text-right text-white font-semibold">{fmtINR(iv.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </AdminModal>

      <AdminModal
        isOpen={!!selected}
        onClose={() => setSelected(null)}
        title={selected ? selected.name + ' \u2014 breakdown' : 'Breakdown'}
        subtitle={selected ? selected.code + ' \u00B7 ' + periodLabel : ''}
        maxWidth="max-w-2xl"
        footer={<ModalButton onClick={() => setSelected(null)}>Close</ModalButton>}
      >
        {selected && (
          <div className="space-y-4">
            <div className="grid grid-cols-4 gap-3">
              <div>
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">Investment</p>
                <p className="text-sm text-white font-semibold mt-1">{fmtINR(selected.totalSales)}</p>
              </div>
              <div>
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">Rate</p>
                <p className="text-sm text-white font-semibold mt-1">{selected.rate}%</p>
              </div>
              <div>
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">TDS {RATES.tds}%</p>
                <p className="text-sm text-white font-semibold mt-1">{fmtINR(selected.tds)}</p>
              </div>
              <div>
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">Net</p>
                <p className="text-sm text-emerald-400 font-semibold mt-1">{fmtINR(selected.net)}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/[0.06]">
              <div>
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">Bank</p>
                <p className="text-xs text-gray-200 mt-1">{selected.bankName || EM}</p>
                <p className="text-[11px] text-gray-500">{selected.branch || EM}</p>
              </div>
              <div>
                <p className="text-[10px] text-gray-500 uppercase tracking-wider">Account</p>
                <p className="text-xs text-gray-200 mt-1 font-mono">{selected.accountNumber || EM}</p>
                <p className="text-[11px] text-gray-500 font-mono">{selected.ifsc || EM}</p>
              </div>
            </div>

            {selected.children.length === 0 ? (
              <p className="text-xs text-gray-500 italic">
                {tier === 'cp'
                  ? 'No credited investors against this code in this period.'
                  : 'Nothing attributed to this master partner in this period.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.06]">
                      <th className="text-left py-2 text-[10px] text-gray-500 uppercase tracking-wider">
                        {tier === 'cp' ? 'Investor' : 'Source'}
                      </th>
                      <th className="text-left py-2 text-[10px] text-gray-500 uppercase tracking-wider">Code</th>
                      <th className="text-right py-2 text-[10px] text-gray-500 uppercase tracking-wider">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.children.map((ch, i) => (
                      <tr key={ch.code + '-' + i} className="border-b border-white/[0.04]">
                        <td className="py-2 text-gray-200">{ch.name}</td>
                        <td className="py-2 text-gray-500 font-mono text-[11px]">{ch.code}</td>
                        <td className="py-2 text-right text-white font-semibold">{fmtINR(ch.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </AdminModal>
    </div>
  )
}
