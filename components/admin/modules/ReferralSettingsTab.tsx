'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  SLAB_ROLES,
  fetchSlabs,
  saveSlabs,
  validateSlabs,
  fetchTrailingSettings,
  saveTrailingSettings,
  type CommissionSlab,
  type SlabRole,
  type TrailingSetting,
} from '@/lib/supabase/commissionSlabs'

interface ReferralSettingsTabProps {
  showToast: (message: string, type?: any) => void
}

type InnerTab = SlabRole | 'trailing'

const INNER_TABS: { id: InnerTab; label: string }[] = [
  ...SLAB_ROLES.map(r => ({ id: r.id as InnerTab, label: r.label })),
  { id: 'trailing', label: 'Trailing Income' },
]

const emptyByRole = (): Record<SlabRole, CommissionSlab[]> => ({
  general_investor: [],
  channel_partner: [],
  master_channel_partner: [],
})

const fmtINR = (n: number) =>
  new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n || 0)

const cellCls =
  'w-full bg-transparent text-white text-sm font-medium outline-none placeholder-gray-600'
const boxCls =
  'bg-white/[0.03] border border-white/[0.06] rounded-lg px-3 py-2'

export default function ReferralSettingsTab({ showToast }: ReferralSettingsTabProps) {
  const [tab, setTab] = useState<InnerTab>('general_investor')
  const [rows, setRows] = useState<Record<SlabRole, CommissionSlab[]>>(emptyByRole())
  const [trailing, setTrailing] = useState<TrailingSetting[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const [slabs, tr] = await Promise.all([fetchSlabs(), fetchTrailingSettings()])
    const next = emptyByRole()
    for (const s of slabs) if (next[s.role]) next[s.role].push(s)
    setRows(next)
    setTrailing(tr)
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const setRow = (role: SlabRole, index: number, patch: Partial<CommissionSlab>) => {
    setRows(prev => ({
      ...prev,
      [role]: prev[role].map((r, i) => (i === index ? { ...r, ...patch } : r)),
    }))
  }

  const addRow = (role: SlabRole) => {
    setRows(prev => {
      const list = prev[role]
      const last = list[list.length - 1]
      const from = last && last.amount_to !== null ? last.amount_to + 1 : 0
      return {
        ...prev,
        [role]: [...list, { role, amount_from: from, amount_to: null, percentage: 0, sort_order: list.length + 1 }],
      }
    })
  }

  const removeRow = (role: SlabRole, index: number) => {
    setRows(prev => ({ ...prev, [role]: prev[role].filter((_, i) => i !== index) }))
  }

  const saveRole = async (role: SlabRole) => {
    const problem = validateSlabs(rows[role])
    if (problem) { showToast(problem, 'warning'); return }
    setSaving(true)
    const res = await saveSlabs(role, rows[role])
    setSaving(false)
    if (res.ok) { showToast('Slabs saved', 'success'); load() }
    else showToast(res.error || 'Could not save slabs', 'error')
  }

  const saveTrailing = async () => {
    setSaving(true)
    const res = await saveTrailingSettings(trailing)
    setSaving(false)
    if (res.ok) { showToast('Trailing income settings saved', 'success'); load() }
    else showToast(res.error || 'Could not save trailing settings', 'error')
  }

  const roleLabel = (role: SlabRole) =>
    SLAB_ROLES.find(r => r.id === role)?.label || role

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {INNER_TABS.map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={
              'text-xs font-semibold px-3 py-2 rounded-lg border transition-colors ' +
              (tab === t.id
                ? 'border-brand-red/50 bg-brand-red/10 text-white'
                : 'border-white/[0.08] text-gray-400 hover:text-white hover:bg-white/[0.04]')
            }
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : tab === 'trailing' ? (
        <div className="bg-white/[0.02] border border-white/[0.06] rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">Trailing income</p>
              <p className="text-[10px] text-gray-500 mt-1">
                A flat percentage per role with the month it falls due. No slabs here.
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={saveTrailing}
              className="text-[11px] font-semibold px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Submit'}
            </button>
          </div>
          <div className="space-y-2">
            {trailing.map((t, i) => (
              <div key={t.role} className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                <p className="text-sm text-gray-300">{roleLabel(t.role)}</p>
                <label className={boxCls}>
                  <span className="block text-[10px] text-gray-500 uppercase tracking-wider">Percentage</span>
                  <span className="flex items-baseline gap-1">
                    <input
                      type="number" step="0.1" min="0" max="100"
                      className={cellCls}
                      value={t.percentage}
                      onChange={e => setTrailing(prev => prev.map((p, j) => j === i ? { ...p, percentage: Number(e.target.value) } : p))}
                    />
                    <span className="text-xs text-gray-500">%</span>
                  </span>
                </label>
                <label className={boxCls}>
                  <span className="block text-[10px] text-gray-500 uppercase tracking-wider">Due month</span>
                  <input
                    type="number" step="1" min="1" max="120"
                    className={cellCls}
                    value={t.due_month}
                    onChange={e => setTrailing(prev => prev.map((p, j) => j === i ? { ...p, due_month: Number(e.target.value) } : p))}
                  />
                </label>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="bg-white/[0.02] border border-white/[0.06] rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">
                {roleLabel(tab as SlabRole)} — commission slabs
              </p>
              <p className="text-[10px] text-gray-500 mt-1">
                The slab is picked from the referrer&apos;s total for the selected month. Leave To blank
                on the last row to mean &quot;and above&quot;.
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => saveRole(tab as SlabRole)}
              className="text-[11px] font-semibold px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save slabs'}
            </button>
          </div>

          <div className="space-y-2">
            {rows[tab as SlabRole].length === 0 ? (
              <p className="text-xs text-gray-500 italic">No slabs yet — add the first row below.</p>
            ) : rows[tab as SlabRole].map((r, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_120px_40px] gap-2 items-center">
                <label className={boxCls}>
                  <span className="block text-[10px] text-gray-500 uppercase tracking-wider">From</span>
                  <input
                    type="number" step="1" min="0"
                    className={cellCls}
                    value={r.amount_from}
                    onChange={e => setRow(tab as SlabRole, i, { amount_from: Number(e.target.value) })}
                  />
                </label>
                <label className={boxCls}>
                  <span className="block text-[10px] text-gray-500 uppercase tracking-wider">To</span>
                  <input
                    type="number" step="1" min="0"
                    className={cellCls}
                    placeholder="and above"
                    value={r.amount_to === null ? '' : r.amount_to}
                    onChange={e => setRow(tab as SlabRole, i, {
                      amount_to: e.target.value === '' ? null : Number(e.target.value),
                    })}
                  />
                </label>
                <label className={boxCls}>
                  <span className="block text-[10px] text-gray-500 uppercase tracking-wider">Percentage</span>
                  <span className="flex items-baseline gap-1">
                    <input
                      type="number" step="0.1" min="0" max="100"
                      className={cellCls}
                      value={r.percentage}
                      onChange={e => setRow(tab as SlabRole, i, { percentage: Number(e.target.value) })}
                    />
                    <span className="text-xs text-gray-500">%</span>
                  </span>
                </label>
                <button
                  type="button"
                  aria-label="Remove slab"
                  onClick={() => removeRow(tab as SlabRole, i)}
                  className="h-9 rounded-lg border border-white/[0.08] text-gray-500 hover:text-red-300 hover:border-red-500/40"
                >
                  ×
                </button>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => addRow(tab as SlabRole)}
            className="text-[11px] font-semibold px-3 py-1.5 rounded-lg border border-white/[0.12] text-gray-300 hover:bg-white/[0.04]"
          >
            + Add row
          </button>

          {rows[tab as SlabRole].length > 0 ? (
            <p className="text-[10px] text-gray-500">
              Preview:{' '}
              {[...rows[tab as SlabRole]]
                .sort((a, b) => a.amount_from - b.amount_from)
                .map(r => (r.amount_to === null
                  ? '\u20b9' + fmtINR(r.amount_from) + ' and above \u2192 ' + r.percentage + '%'
                  : '\u20b9' + fmtINR(r.amount_from) + '\u2013\u20b9' + fmtINR(r.amount_to) + ' \u2192 ' + r.percentage + '%'))
                .join('  \u00b7  ')}
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}
