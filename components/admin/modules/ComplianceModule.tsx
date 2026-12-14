'use client'

import { useState, useMemo, useEffect, useCallback } from 'react'
import {
  Shield, CheckCircle2, XCircle, Clock, AlertTriangle,
  Eye, FileText, Scale, History, Flag, ArrowUpRight,
  Filter, Search, Calendar, User, ChevronRight, AlertCircle,
  Gavel, BookOpen, ShieldAlert, ShieldCheck, Download, Pencil,
} from 'lucide-react'
import AdminGlass from '../shared/AdminGlass'
import AdminDataTable, { type Column } from '../shared/AdminDataTable'
import AdminBadge, { getSeverityBadgeVariant } from '../shared/AdminBadge'
import AdminModal, { ModalButton } from '../shared/AdminModal'
import AdminKPICard from '../shared/AdminKPICard'
import AdminEmptyState from '../shared/AdminEmptyState'
import { fetchApprovals, fetchRiskFlags, fetchAuditLog, updateRow, fetchKYCDocuments, approveClientKYC, rejectClientKYC, approveKYCStep, rejectKYCStep } from '@/lib/supabase/adminDataService'
import GrievancesTab from './GrievancesTab'
import AdminAddKYCModal from './AdminAddKYCModal'
import { formatDate, formatTimeAgo } from '@/lib/admin/adminHooks'
import type { Approval, RiskFlag, ApprovalStatus } from '@/lib/admin/adminTypes'

// ── Sub-tabs ─────────────────────────────────────────────────────
// 2026-05-12: `kyc-approved` and `kyc-rejected` added per the
// Super-Admin menu spec. They render the same KYCQueueTab with an
// initial status filter so the existing queue + actions (Approve /
// Reject / View) are reused without forking the UI.
const COMPLIANCE_TABS = [
  { id: 'kyc-queue', label: 'KYC Queue', icon: ShieldCheck },
  { id: 'kyc-approved', label: 'KYC Approved', icon: CheckCircle2 },
  { id: 'kyc-rejected', label: 'KYC Rejected', icon: AlertCircle },
  { id: 'approvals', label: 'Approvals', icon: CheckCircle2 },
  { id: 'grievances', label: 'Grievances', icon: AlertCircle },
  { id: 'risk-flags', label: 'Risk Flags', icon: Flag },
  { id: 'audit-trail', label: 'Audit Trail', icon: History },
  { id: 'regulations', label: 'Regulations', icon: Gavel },
] as const

type ComplianceTab = typeof COMPLIANCE_TABS[number]['id']

interface ComplianceModuleProps {
  subTab: string | null
  navigate: (path: string) => void
  showToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void
}

export default function ComplianceModule({ subTab, navigate, showToast }: ComplianceModuleProps) {
  // 'audit' is a legacy alias kept around so old sidebar links / bookmarks
  // still land on the Audit Trail tab after the rename to 'audit-trail'.
  const normalizedSub = subTab === 'audit' ? 'audit-trail' : subTab
  const activeTab = (COMPLIANCE_TABS.some(t => t.id === normalizedSub) ? normalizedSub : 'kyc-queue') as ComplianceTab

  const [approvals, setApprovals] = useState<any[]>([])
  const [riskFlags, setRiskFlags] = useState<any[]>([])
  const [auditLog, setAuditLog] = useState<any[]>([])
  const [kycQueue, setKycQueue] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  const loadData = useCallback(async () => {
    setLoading(true)
    const [a, r, au, kyc] = await Promise.all([fetchApprovals(), fetchRiskFlags(), fetchAuditLog(), fetchKYCDocuments()])
    setApprovals(a)
    setRiskFlags(r)
    setAuditLog(au)
    setKycQueue(kyc)
    setLoading(false)
  }, [])

  useEffect(() => { loadData() }, [loadData])

  const kpis = useMemo(() => {
    const pending = approvals.filter(a => a.status === 'pending').length + kycQueue.filter(k => k.status === 'submitted' || k.status === 'pending').length
    const openRisks = riskFlags.filter(r => r.status === 'open' || r.status === 'investigating').length
    const critical = riskFlags.filter(r => r.severity === 'critical').length
    // Compliance Score blends approval decisions + KYC decisions so an empty
    // approvals table doesn't force the score to 0 while KYCs are actively
    // being processed.
    const approvedCount = approvals.filter(a => a.status === 'approved').length
      + kycQueue.filter(k => k.status === 'approved' || k.status === 'skipped').length
    const decidable = approvals.length + kycQueue.length
    const complianceScore = decidable > 0 ? Math.round((approvedCount / decidable) * 100) : 0
    return { pending, openRisks, critical, auditEntries: auditLog.length, complianceScore }
  }, [approvals, riskFlags, auditLog, kycQueue])

  const handleTabClick = (tabId: string) => {
    navigate(tabId === 'kyc-queue' ? 'compliance' : `compliance/${tabId}`)
  }

  return (
    <div className="space-y-6 admin-section-enter">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white">Compliance & Approvals</h1>
          <p className="text-sm text-gray-500 mt-1">Approval workflows, risk management, and audit trails</p>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <AdminKPICard title="Compliance Score" value={`${kpis.complianceScore}%`} icon={ShieldCheck} color="#10B981" delay={0} />
        <AdminKPICard title="Pending Approvals" value={kpis.pending} icon={Clock} color="#F59E0B" delay={50} />
        <AdminKPICard title="Open Risk Flags" value={kpis.openRisks} icon={Flag} color="#EF4444" delay={100} />
        <AdminKPICard title="Critical Alerts" value={kpis.critical} icon={AlertTriangle} color="#DC2626" delay={150} />
        <AdminKPICard title="Audit Entries" value={kpis.auditEntries} icon={History} color="#3B82F6" delay={200} />
      </div>

      <div className="flex gap-1 p-1 bg-white/[0.03] rounded-xl border border-white/[0.06] w-fit">
        {COMPLIANCE_TABS.map(tab => {
          const Icon = tab.icon
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              onClick={() => handleTabClick(tab.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-all duration-300 ${
                isActive ? 'bg-brand-red/20 text-white border border-brand-red/30' : 'text-gray-300 hover:text-white hover:bg-white/[0.08]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          )
        })}
      </div>

      <div className="admin-tab-switch">
        {activeTab === 'kyc-queue' && <KYCQueueTab kycQueue={kycQueue} showToast={showToast} onRefresh={loadData} initialStatusFilter="pending" />}
        {/* 2026-05-12: status-scoped variants pre-set the queue filter. */}
        {activeTab === 'kyc-approved' && <KYCQueueTab kycQueue={kycQueue} showToast={showToast} onRefresh={loadData} initialStatusFilter="approved" />}
        {activeTab === 'kyc-rejected' && <KYCQueueTab kycQueue={kycQueue} showToast={showToast} onRefresh={loadData} initialStatusFilter="rejected" />}
        {activeTab === 'approvals' && <ApprovalsTab approvals={approvals} showToast={showToast} />}
        {activeTab === 'grievances' && <GrievancesTab showToast={showToast} />}
        {activeTab === 'risk-flags' && <RiskFlagsTab riskFlags={riskFlags} showToast={showToast} />}
        {activeTab === 'audit-trail' && <AuditTrailTab auditLog={auditLog} />}
        {activeTab === 'regulations' && <RegulationsTab />}
      </div>
    </div>
  )
}

// ── KYC Queue Tab ───────────────────────────────────────────────
function KYCQueueTab({ kycQueue, showToast, onRefresh, initialStatusFilter }: { kycQueue: any[]; showToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void; onRefresh: () => void; initialStatusFilter?: string }) {
  // 2026-05-12: when ComplianceModule routes us in via the kyc-approved /
  // kyc-rejected sub-tabs, we open with the matching status preset so the
  // user sees the filtered cohort immediately. The filter chips remain
  // interactive so admins can still pivot to "all" or other states.
  const [statusFilter, setStatusFilter] = useState<string>(initialStatusFilter || 'all')
  // Venture Dashboard Changes #13: search the KYC list by investor name,
  // email or GHL/client id. Works alongside the status chips.
  const [kycSearch, setKycSearch] = useState('')
  useEffect(() => { if (initialStatusFilter) setStatusFilter(initialStatusFilter) }, [initialStatusFilter])
  const [selectedKYC, setSelectedKYC] = useState<any | null>(null)
  const [viewingKYC, setViewingKYC] = useState<any | null>(null)
  // Edit a single KYC step from its card (change list 03-11-2026).
  const [editKYC, setEditKYC] = useState<{ clientId: string; clientName: string; userId: string | null; email: string; phone: string; stage: 'basic' | 'identity' | 'bank' | 'demat' | 'nominee'; type: string } | null>(null)
  const STEP_STAGE: Record<string, 'basic' | 'identity' | 'bank' | 'demat' | 'nominee'> = {
    'Basic Details': 'basic', 'Identity Details': 'identity', 'Bank Details': 'bank',
    'Demat Account': 'demat', 'Nominee Details': 'nominee',
  }
  const openEditKYC = async (group: any, item: any) => {
    const stage = STEP_STAGE[item.type]
    if (!stage) return
    let userId: string | null = null
    try {
      const { supabase } = await import('@/lib/supabase/client')
      const { data } = await (supabase as any).from('clients').select('user_id').eq('id', group.clientId).maybeSingle()
      userId = data?.user_id || null
    } catch { /* modal falls back to the KYC rows' own user_id */ }
    setEditKYC({ clientId: group.clientId, clientName: group.clientName, userId, email: group.clientEmail || '', phone: item.clientPhone || '', stage, type: item.type })
  }
  const [viewingDetail, setViewingDetail] = useState<any | null>(null)
  const [processing, setProcessing] = useState(false)
  const [rejectReason, setRejectReason] = useState('')

  // Fetch full KYC data for the View Details modal (bug #11).
  const openDetails = useCallback(async (clientId: string) => {
    setViewingKYC({ clientId })
    try {
      const { fetchClientKYCDetails } = await import('@/lib/supabase/adminDataService')
      const data = await fetchClientKYCDetails(clientId)
      setViewingDetail(data)
    } catch { setViewingDetail(null) }
  }, [])

  // Group KYC items by client (bug #1: list descending by most recent update).
  // Falls back to the client's updated_at so KYC approvals/rejections also
  // bubble the group to the top even if per-sub-row timestamps are older.
  const clientGroups = useMemo(() => {
    const map: Record<string, { clientId: string; clientName: string; clientEmail: string; items: any[]; latest: number }> = {}
    for (const item of kycQueue) {
      if (!map[item.clientId]) {
        map[item.clientId] = { clientId: item.clientId, clientName: item.clientName, clientEmail: item.clientEmail || '', items: [], latest: 0 }
      }
      map[item.clientId].items.push(item)
      const subTs = new Date(item.uploadDate || item.createdAt || item.created_at || 0).getTime()
      const clientTs = new Date(item.clientUpdatedAt || 0).getTime()
      const ts = Math.max(subTs, clientTs)
      if (ts > map[item.clientId].latest) map[item.clientId].latest = ts
    }
    return Object.values(map).sort((a, b) => b.latest - a.latest)
  }, [kycQueue])

  // 2026-12-01: one verdict per client, so Approved / Pending / Rejected
  // cannot overlap. A rejected step outranks everything; otherwise every step
  // has to be approved or skipped before a client counts as approved; anything
  // else is still pending. The parent client.kyc_status only breaks the tie
  // when no steps were captured at all. The old rule asked the parent status
  // and the sub-rows separately, which put the same client in two tabs.
  const verdictFor = (g: any): 'approved' | 'rejected' | 'pending' => {
    const items = (g?.items || []) as any[]
    const steps = items.map(i => String(i?.status || '').toLowerCase())
    if (steps.some(s => s === 'rejected')) return 'rejected'
    if (steps.length > 0 && steps.every(s => s === 'approved' || s === 'skipped')) return 'approved'
    if (steps.length === 0) {
      const cks = String((items[0] as any)?.clientKycStatus || '').toLowerCase()
      if (cks === 'approved' || cks === 'verified') return 'approved'
      if (cks === 'rejected') return 'rejected'
    }
    return 'pending'
  }

  // A tab shows only the steps it is about, so the Rejected tab stops printing
  // three 'submitted' cards beside the one step that was actually rejected.
  // The All tab still shows the whole picture.
  const stepsForTab = (g: any): any[] => {
    const items = (g?.items || []) as any[]
    if (statusFilter === 'all') return items
    const st = (i: any) => String(i?.status || '').toLowerCase()
    if (statusFilter === 'approved') return items.filter(i => st(i) === 'approved' || st(i) === 'skipped')
    if (statusFilter === 'rejected') return items.filter(i => st(i) === 'rejected')
    if (statusFilter === 'submitted') return items.filter(i => st(i) === 'submitted')
    return items.filter(i => !['approved', 'skipped', 'rejected'].includes(st(i)))
  }

  const stepSummary = (g: any): string => {
    const total = ((g?.items || []) as any[]).length
    const label = total === 1 ? 'KYC step' : 'KYC steps'
    switch (verdictFor(g)) {
      case 'approved': return `${total} ${label} \u00b7 all approved`
      case 'rejected': return `${total} ${label} \u00b7 rejected`
      default: return `${total} ${label} \u00b7 awaiting review`
    }
  }

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return clientGroups
    return clientGroups.filter(g => {
      const verdict = verdictFor(g)
      if (statusFilter === 'approved') return verdict === 'approved'
      if (statusFilter === 'rejected') return verdict === 'rejected'
      if (statusFilter === 'pending') return verdict === 'pending'
      if (statusFilter === 'submitted') {
        return verdict === 'pending'
          && (g.items as any[]).some(i => String(i?.status || '').toLowerCase() === 'submitted')
      }
      return verdict === statusFilter
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, clientGroups])

  const searched = useMemo(() => {
    const q = kycSearch.trim().toLowerCase()
    if (!q) return filtered
    return filtered.filter(g => {
      const extra = (g.items[0] as any) || {}
      return [g.clientName, g.clientEmail, g.clientId, extra.clientCode, extra.ghlId, extra.ghl_id, extra.clientPhone, extra.phone]
        .some(v => typeof v === 'string' && v.toLowerCase().includes(q))
    })
  }, [filtered, kycSearch])

  // CSV export of the clients shown (status tab + search applied): one row
  // per client with every KYC step's status and the key KYC details.
  const handleExport = () => {
    if (searched.length === 0) { showToast('Nothing to export', 'warning'); return }
    const step = (g: any, type: string) => g.items.find((i: any) => i.type === type)
    const val = (g: any, type: string, ...keys: string[]) => {
      const d = step(g, type)?.data || {}
      for (const k of keys) if (d[k]) return String(d[k])
      return ''
    }
    const txt = (v: string) => (v ? `'${v}` : '')   // keep as text in Excel
    const headers = ['GHL ID', 'Name', 'Email', 'Phone', 'Overall KYC', 'Basic Details', 'Identity Details',
      'Bank Details', 'Demat Account', 'Nominee Details', 'PAN', 'Aadhaar', 'Bank Name', 'Account No', 'IFSC', 'Last Updated']
    const rows = searched.map((g: any) => {
      const first: any = g.items[0] || {}
      return [
        first.clientCode || '', g.clientName, g.clientEmail || first.clientEmail || '', txt(first.clientPhone || ''),
        first.clientKycStatus || '',
        step(g, 'Basic Details')?.status || '-',
        step(g, 'Identity Details')?.status || '-',
        step(g, 'Bank Details')?.status || '-',
        step(g, 'Demat Account')?.status || '-',
        step(g, 'Nominee Details')?.status || '-',
        val(g, 'Identity Details', 'pan_number', 'pan'),
        txt(val(g, 'Identity Details', 'aadhar_number', 'aadhaar_number')),
        val(g, 'Bank Details', 'bank_name'),
        txt(val(g, 'Bank Details', 'account_number')),
        val(g, 'Bank Details', 'ifsc_code', 'ifsc'),
        g.latest ? new Date(g.latest).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '',
      ]
    })
    const cell = (c: unknown) => `"${String(c ?? '').replace(/"/g, '""')}"`
    const csv = [headers, ...rows].map(r => r.map(cell).join(',')).join('\n')
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `kyc_${statusFilter}_${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    showToast(`Exported ${searched.length} client${searched.length === 1 ? '' : 's'}`, 'success')
  }

  const pendingCount = kycQueue.filter(k => k.status === 'submitted' || k.status === 'pending').length
  // 2026-05-16: the badge labels the cohort that's awaiting decisions, so it only
  // belongs on the unfiltered "All" view or the explicit "Pending/Submitted"
  // filters. Suppress it on KYC Approved / KYC Rejected (which use this same
  // component with initialStatusFilter='approved'|'rejected') so an approved
  // client never appears under a "32 pending review" header.
  const showPendingBadge = statusFilter === 'all' || statusFilter === 'pending' || statusFilter === 'submitted'

  const handleApproveAll = async (clientId: string) => {
    setProcessing(true)
    try {
      const { supabase } = await import('@/lib/supabase/client')
      const { data: { user } } = await supabase.auth.getUser()
      const ok = await approveClientKYC(clientId, user?.id || '')
      if (ok) {
        showToast('KYC approved successfully! Investor has been notified.', 'success')
        onRefresh()
      } else {
        showToast('Failed to approve KYC', 'error')
      }
    } catch { showToast('Failed to approve KYC', 'error') }
    setProcessing(false)
    setSelectedKYC(null)
  }

  const handleRejectAll = async (clientId: string) => {
    setProcessing(true)
    try {
      const { supabase } = await import('@/lib/supabase/client')
      const { data: { user } } = await supabase.auth.getUser()
      const ok = await rejectClientKYC(clientId, user?.id || '', rejectReason || 'KYC documents rejected by admin.')
      if (ok) {
        showToast('KYC rejected. Investor has been notified.', 'info')
        onRefresh()
      } else {
        showToast('Failed to reject KYC', 'error')
      }
    } catch { showToast('Failed to reject KYC', 'error') }
    setProcessing(false)
    setSelectedKYC(null)
    setRejectReason('')
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex flex-wrap gap-2">
          {(['all', 'submitted', 'pending', 'approved', 'rejected'] as const).map(status => (
            <button
              key={status}
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                statusFilter === status
                  ? 'bg-brand-red/20 text-white border-brand-red/30'
                  : 'bg-white/[0.03] text-gray-500 border-white/[0.06] hover:bg-white/[0.06]'
              }`}
            >
              {status === 'all' ? `All (${clientGroups.length})` : `${status.charAt(0).toUpperCase() + status.slice(1)}`}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={kycSearch}
              onChange={e => setKycSearch(e.target.value)}
              placeholder="Search name, GHL ID, email, phone..."
              className="w-56 pl-9 pr-8 py-1.5 rounded-lg text-xs bg-white/[0.03] border border-white/[0.06] text-white placeholder-gray-500 focus:outline-none focus:border-brand-red/40"
            />
            {kycSearch && (
              <button onClick={() => setKycSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white text-xs" title="Clear">x</button>
            )}
          </div>
          <button
            onClick={handleExport}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-gray-400 bg-white/[0.03] border border-white/[0.06] hover:bg-white/[0.08] hover:text-white transition-colors"
            title="Export the clients shown (tab + search) as CSV"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </button>
        {showPendingBadge && pendingCount > 0 && (
          <span className="px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/20 text-amber-400 border border-amber-500/30">
            {pendingCount} pending review
          </span>
        )}
        </div>
      </div>

      {searched.length === 0 ? (
        <AdminGlass>
          <AdminEmptyState
            title={kycSearch ? 'No matching investors' : 'No KYC submissions'}
            description={kycSearch ? `No KYC records match "${kycSearch}". Try a different name, email or ID.` : 'When investors submit KYC documents, they will appear here for your review and approval.'}
          />
        </AdminGlass>
      ) : (
        <div className="space-y-4">
          {searched.map(group => (
            <AdminGlass key={group.clientId} padding="p-5">
              <div className="flex items-start justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-500/20 flex items-center justify-center">
                    <User className="w-5 h-5 text-blue-400" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-white">{group.clientName}</h3>
                    {((group.items[0] as any)?.clientCode || group.clientEmail) && (
                      <p className="text-[11px] text-gray-400">
                        {(group.items[0] as any)?.clientCode && <span className="font-mono text-gray-300">{(group.items[0] as any).clientCode}</span>}
                        {(group.items[0] as any)?.clientCode && group.clientEmail && ' · '}
                        {group.clientEmail}
                      </p>
                    )}
                    <p className="text-[11px] text-gray-500">{stepSummary(group)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {/* Bug #11: View the full KYC details submitted by the investor */}
                  <button
                    onClick={() => openDetails(group.clientId)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-500/20 text-blue-400 border border-blue-500/30 hover:bg-blue-500/30 transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    View Details
                  </button>
                  <button
                    disabled={processing}
                    onClick={() => handleApproveAll(group.clientId)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/30 transition-colors disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Approve All
                  </button>
                  <button
                    onClick={() => setSelectedKYC(group)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-red-500/20 text-red-400 border border-red-500/30 hover:bg-red-500/30 transition-colors"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Reject
                  </button>
                </div>
              </div>

              {/* KYC Steps Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {stepsForTab(group).map((item: any) => (
                  <div
                    key={item.id}
                    className="px-3 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06]"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-medium text-white">{item.type}</span>
                      <div className="flex items-center gap-1.5">
                        {STEP_STAGE[item.type] && (
                          <button
                            onClick={() => openEditKYC(group, item)}
                            className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-gray-400 hover:text-white hover:bg-white/[0.08] transition-colors"
                            title={`Edit ${item.type}`}
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                        )}
                        <AdminBadge
                          label={item.status}
                          variant={item.status === 'approved' ? 'success' : item.status === 'rejected' ? 'error' : item.status === 'submitted' ? 'warning' : 'neutral'}
                          size="sm"
                          dot
                        />
                      </div>
                    </div>
                    <p className="text-[10px] text-gray-500">{item.fileName}</p>
                    {item.uploadDate && <p className="text-[10px] text-gray-600 mt-0.5">{formatDate(item.uploadDate)}</p>}
                    {item.notes && <p className="text-[10px] text-amber-400 mt-1">Note: {item.notes}</p>}
                    {/* View Proof links — extract doc URLs from full data */}
                    {item.data && (() => {
                      // Nominee items store data as an array of nominees (bug #8).
                      // For each nominee, extract proof_url along with the nominee's name
                      // as the label; for other KYC tables, keep existing object-key handling.
                      let urls: { label: string; url: string }[] = []
                      if (Array.isArray(item.data)) {
                        urls = (item.data as any[])
                          .map((nom, i) => {
                            const u = nom?.proof_url
                            if (u && typeof u === 'string' && u.startsWith('http')) {
                              const label = nom?.name ? `${nom.name} proof` : `Nominee ${i + 1} proof`
                              return { label, url: u as string }
                            }
                            return null
                          })
                          .filter(Boolean) as { label: string; url: string }[]
                      } else {
                        urls = Object.entries(item.data)
                          .filter(([k, v]) => k.endsWith('_url') && v && typeof v === 'string' && (v as string).startsWith('http'))
                          .map(([k, v]) => ({ label: k.replace(/_url$/, '').replace(/_/g, ' '), url: v as string }))
                      }
                      if (urls.length === 0) return null
                      return (
                        <div className="flex flex-wrap gap-1 mt-1.5">
                          {urls.map(u => (
                            <a key={u.label} href={u.url} target="_blank" rel="noopener noreferrer"
                              className="text-[9px] px-2 py-0.5 rounded bg-blue-500/20 text-blue-400 hover:bg-blue-500/30 transition-colors">
                              View {u.label}
                            </a>
                          ))}
                        </div>
                      )
                    })()}
                    {/* Nominee roster preview (bug #8) — show name / relation / share so
                        admins can cross-check against proof docs above. */}
                    {Array.isArray(item.data) && item.data.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {(item.data as any[]).map((nom, i) => (
                          <div key={nom.id || i} className="text-[10px] text-gray-400">
                            <span className="text-gray-300">{nom.name || 'Unnamed'}</span>
                            {nom.relationship && <span> · {nom.relationship}</span>}
                            {nom.percentage != null && <span> · {nom.percentage}%</span>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </AdminGlass>
          ))}
        </div>
      )}

      {/* Reject Modal */}
      <AdminModal
        isOpen={!!selectedKYC}
        onClose={() => { setSelectedKYC(null); setRejectReason('') }}
        title="Reject KYC"
        maxWidth="max-w-md"
      >
        {selectedKYC && (
          <div className="space-y-4">
            <p className="text-sm text-gray-300">
              Rejecting KYC for <strong className="text-white">{selectedKYC.clientName}</strong>.
              The investor will be notified to update their documents.
            </p>
            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1.5">Reason for rejection *</label>
              <textarea
                rows={3}
                value={rejectReason}
                onChange={e => setRejectReason(e.target.value)}
                placeholder="Please provide a reason (e.g. blurry document, mismatch in name, etc.)"
                className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-brand-red/40 focus:ring-1 focus:ring-brand-red/20 resize-none"
              />
            </div>
            <div className="flex justify-end gap-3 pt-4 border-t border-white/[0.06]">
              <button onClick={() => { setSelectedKYC(null); setRejectReason('') }} className="px-4 py-2 rounded-xl text-sm font-medium text-gray-400 hover:text-white hover:bg-white/[0.06] transition-colors">Cancel</button>
              <button
                disabled={processing || !rejectReason.trim()}
                onClick={() => handleRejectAll(selectedKYC.clientId)}
                className="px-5 py-2 rounded-xl text-sm font-medium text-white bg-red-600 hover:bg-red-700 transition-colors disabled:opacity-50"
              >
                {processing ? 'Rejecting...' : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        )}
      </AdminModal>

      {/* Bug #11: Full submitted KYC details modal */}
      <AdminModal
        isOpen={!!viewingKYC}
        onClose={() => { setViewingKYC(null); setViewingDetail(null) }}
        title="Submitted KYC Details"
        maxWidth="max-w-3xl"
      >
        {!viewingDetail ? (
          <p className="text-xs text-gray-500">Loading…</p>
        ) : (
          <div className="space-y-5 text-sm">
            {/* Basic Details */}
            <section>
              <h4 className="text-[11px] uppercase tracking-wider text-gray-400 mb-2">Basic Details</h4>
              {viewingDetail.basic ? (
                <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-white/[0.03] border border-white/[0.06]">
                  {Object.entries(viewingDetail.basic)
                    .filter(([k]) => !['id', 'client_id', 'user_id', 'created_at', 'updated_at'].includes(k))
                    .map(([k, v]) => (
                      <div key={k}>
                        <p className="text-[10px] uppercase tracking-wider text-gray-500">{k.replace(/_/g, ' ')}</p>
                        <p className="text-xs text-white break-words">{v == null || v === '' ? '—' : String(v)}</p>
                      </div>
                    ))}
                </div>
              ) : <p className="text-xs text-gray-600 italic">Not submitted</p>}
            </section>

            {/* Identity Details */}
            <section>
              <h4 className="text-[11px] uppercase tracking-wider text-gray-400 mb-2">Identity Details</h4>
              {viewingDetail.identity ? (
                <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-white/[0.03] border border-white/[0.06]">
                  {Object.entries(viewingDetail.identity)
                    .filter(([k]) => !['id', 'client_id', 'user_id', 'created_at', 'updated_at'].includes(k))
                    .map(([k, v]) => {
                      const isUrl = typeof v === 'string' && v.startsWith('http')
                      return (
                        <div key={k}>
                          <p className="text-[10px] uppercase tracking-wider text-gray-500">{k.replace(/_/g, ' ')}</p>
                          {isUrl ? (
                            <a href={v as string} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-400 hover:text-blue-300">View document ↗</a>
                          ) : (
                            <p className="text-xs text-white break-words">{v == null || v === '' ? '—' : String(v)}</p>
                          )}
                        </div>
                      )
                    })}
                </div>
              ) : <p className="text-xs text-gray-600 italic">Not submitted</p>}
            </section>

            {/* Bank Details */}
            <section>
              <h4 className="text-[11px] uppercase tracking-wider text-gray-400 mb-2">Bank Details</h4>
              {viewingDetail.bank ? (
                <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-white/[0.03] border border-white/[0.06]">
                  {Object.entries(viewingDetail.bank)
                    .filter(([k]) => !['id', 'client_id', 'user_id', 'created_at', 'updated_at'].includes(k))
                    .map(([k, v]) => {
                      const isUrl = typeof v === 'string' && v.startsWith('http')
                      return (
                        <div key={k}>
                          <p className="text-[10px] uppercase tracking-wider text-gray-500">{k.replace(/_/g, ' ')}</p>
                          {isUrl ? (
                            <a href={v as string} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-400 hover:text-blue-300">View document ↗</a>
                          ) : (
                            <p className="text-xs text-white break-words">{v == null || v === '' ? '—' : String(v)}</p>
                          )}
                        </div>
                      )
                    })}
                </div>
              ) : <p className="text-xs text-gray-600 italic">Not submitted</p>}
            </section>

            {/* Demat */}
            <section>
              <h4 className="text-[11px] uppercase tracking-wider text-gray-400 mb-2">Demat Account</h4>
              {viewingDetail.demat ? (
                <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-white/[0.03] border border-white/[0.06]">
                  {Object.entries(viewingDetail.demat)
                    .filter(([k]) => !['id', 'client_id', 'user_id', 'created_at', 'updated_at'].includes(k))
                    .map(([k, v]) => {
                      const isUrl = typeof v === 'string' && v.startsWith('http')
                      return (
                        <div key={k}>
                          <p className="text-[10px] uppercase tracking-wider text-gray-500">{k.replace(/_/g, ' ')}</p>
                          {isUrl ? (
                            <a href={v as string} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-400 hover:text-blue-300">View document ↗</a>
                          ) : (
                            <p className="text-xs text-white break-words">{v == null || v === '' ? '—' : String(v)}</p>
                          )}
                        </div>
                      )
                    })}
                </div>
              ) : <p className="text-xs text-gray-600 italic">Not submitted</p>}
            </section>

            {/* Nominees (bug #9) */}
            <section>
              <h4 className="text-[11px] uppercase tracking-wider text-gray-400 mb-2">Nominees</h4>
              {viewingDetail.nominees && viewingDetail.nominees.length > 0 ? (
                <div className="space-y-2">
                  {viewingDetail.nominees.map((nom: any) => (
                    <div key={nom.id} className="p-3 rounded-lg bg-white/[0.03] border border-white/[0.06] grid grid-cols-2 gap-3">
                      <div><p className="text-[10px] uppercase text-gray-500">Name</p><p className="text-xs text-white">{nom.name || '—'}</p></div>
                      <div><p className="text-[10px] uppercase text-gray-500">Relationship</p><p className="text-xs text-white">{nom.relationship || '—'}</p></div>
                      <div><p className="text-[10px] uppercase text-gray-500">DOB</p><p className="text-xs text-white">{nom.dob || '—'}</p></div>
                      <div><p className="text-[10px] uppercase text-gray-500">Phone</p><p className="text-xs text-white">{nom.phone || '—'}</p></div>
                      <div><p className="text-[10px] uppercase text-gray-500">Share %</p><p className="text-xs text-white">{nom.percentage != null ? `${nom.percentage}%` : '—'}</p></div>
                      <div>
                        <p className="text-[10px] uppercase text-gray-500">Proof</p>
                        {nom.proof_url ? (
                          <a href={nom.proof_url} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-400 hover:text-blue-300">View proof ↗</a>
                        ) : <p className="text-xs text-gray-500 italic">Not uploaded</p>}
                      </div>
                    </div>
                  ))}
                </div>
              ) : <p className="text-xs text-gray-600 italic">No nominees added</p>}
            </section>

            <div className="flex justify-end pt-4 border-t border-white/[0.06]">
              <button
                onClick={() => { setViewingKYC(null); setViewingDetail(null) }}
                className="px-4 py-2 rounded-xl text-sm font-medium text-gray-300 bg-white/[0.06] hover:bg-white/[0.1] transition-colors"
              >Close</button>
            </div>
          </div>
        )}
      </AdminModal>

      {/* Edit one KYC step — same form as Users → Update KYC, opened on
          that step. Saving keeps the step's current review status. */}
      {editKYC && (
        <AdminModal
          isOpen={!!editKYC}
          onClose={() => { setEditKYC(null); onRefresh() }}
          title={`Edit ${editKYC.type} — ${editKYC.clientName}`}
          subtitle="Correct the details and click Save on this step. The step's approval status is kept."
          maxWidth="max-w-4xl"
          footer={<ModalButton onClick={() => { setEditKYC(null); onRefresh() }}>Close</ModalButton>}
        >
          <AdminAddKYCModal
            key={`${editKYC.clientId}-${editKYC.stage}`}
            clientId={editKYC.clientId}
            userId={editKYC.userId}
            initialName={editKYC.clientName}
            initialEmail={editKYC.email}
            initialPhone={editKYC.phone}
            initialStage={editKYC.stage}
            editMode
            showToast={showToast}
            onComplete={() => onRefresh()}
          />
        </AdminModal>
      )}
    </div>
  )
}

// ── Approvals Tab ───────────────────────────────────────────────
function ApprovalsTab({ approvals, showToast }: { approvals: any[]; showToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void }) {
  const [statusFilter, setStatusFilter] = useState<ApprovalStatus | 'all'>('all')
  const [reviewApproval, setReviewApproval] = useState<Approval | null>(null)
  const [reviewAction, setReviewAction] = useState<'approve' | 'reject' | null>(null)
  const [reviewerNotes, setReviewerNotes] = useState('')

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return approvals
    return approvals.filter(a => a.status === statusFilter)
  }, [statusFilter, approvals])

  const getTypeIcon = (type: string) => {
    switch (type) {
      case 'kyc': return ShieldCheck
      case 'investment': return ArrowUpRight
      case 'document': return FileText
      case 'payout': return Calendar
      default: return CheckCircle2
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(['all', 'pending', 'approved', 'rejected', 'escalated'] as const).map(status => (
          <button
            key={status}
            onClick={() => setStatusFilter(status)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              statusFilter === status
                ? 'bg-brand-red/20 text-white border-brand-red/30'
                : 'bg-white/[0.03] text-gray-500 border-white/[0.06] hover:bg-white/[0.06]'
            }`}
          >
            {status === 'all' ? `All (${approvals.length})` : `${status.charAt(0).toUpperCase() + status.slice(1)} (${approvals.filter(a => a.status === status).length})`}
          </button>
        ))}
      </div>

      <div className="space-y-3">
        {filtered.map(approval => {
          const TypeIcon = getTypeIcon(approval.type)
          return (
            <AdminGlass key={approval.id} padding="p-4">
              <div className="flex items-start justify-between">
                <div className="flex items-start gap-3">
                  <div className={`p-2 rounded-xl ${
                    approval.priority === 'critical' ? 'bg-red-500/15' :
                    approval.priority === 'high' ? 'bg-amber-500/15' :
                    'bg-blue-500/15'
                  }`}>
                    <TypeIcon className={`w-4 h-4 ${
                      approval.priority === 'critical' ? 'text-red-400' :
                      approval.priority === 'high' ? 'text-amber-400' :
                      'text-blue-400'
                    }`} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-sm font-medium text-white">{approval.description}</span>
                      <AdminBadge label={approval.type.toUpperCase()} variant="neutral" />
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-gray-500">
                      <span>Requested by {approval.requestedBy}</span>
                      <span>{formatDate(approval.date)}</span>
                      {approval.assignedReviewer && <span>Reviewer: {approval.assignedReviewer}</span>}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <AdminBadge label={approval.priority} variant={getSeverityBadgeVariant(approval.priority)} />
                  {approval.status === 'pending' ? (
                    <div className="flex gap-1">
                      <button
                        onClick={() => { setReviewApproval(approval); setReviewAction('approve') }}
                        className="p-1.5 rounded-lg hover:bg-emerald-500/10 text-gray-500 hover:text-emerald-400 transition-colors"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => { setReviewApproval(approval); setReviewAction('reject') }}
                        className="p-1.5 rounded-lg hover:bg-red-500/10 text-gray-500 hover:text-red-400 transition-colors"
                      >
                        <XCircle className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <AdminBadge
                      label={approval.status}
                      variant={approval.status === 'approved' ? 'success' : approval.status === 'rejected' ? 'error' : 'warning'}
                      dot
                    />
                  )}
                </div>
              </div>
            </AdminGlass>
          )
        })}
        {filtered.length === 0 && (
          <AdminGlass><AdminEmptyState title="No approvals" description="No approval requests match the selected filter." /></AdminGlass>
        )}
      </div>

      {/* ── Approval Review Confirmation Modal ── */}
      <AdminModal
        isOpen={!!reviewApproval && !!reviewAction}
        onClose={() => { setReviewApproval(null); setReviewAction(null) }}
        title={reviewAction === 'approve' ? 'Approve Request' : 'Reject Request'}
        maxWidth="max-w-md"
      >
        {reviewApproval && (
          <div className="space-y-4">
            <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs text-gray-500">{reviewApproval.id}</span>
                <AdminBadge label={reviewApproval.priority} variant={getSeverityBadgeVariant(reviewApproval.priority)} />
              </div>
              <h3 className="text-sm font-medium text-white">{reviewApproval.description}</h3>
              <p className="text-xs text-gray-500 mt-1">Requested by {reviewApproval.requestedBy} on {formatDate(reviewApproval.date)}</p>
              <div className="flex items-center gap-2 mt-2">
                <AdminBadge label={reviewApproval.type.toUpperCase()} variant="neutral" />
                {reviewApproval.assignedReviewer && (
                  <span className="text-xs text-gray-500">Reviewer: {reviewApproval.assignedReviewer}</span>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1.5">Reviewer Notes</label>
              <textarea
                rows={3}
                value={reviewerNotes}
                onChange={e => setReviewerNotes(e.target.value)}
                placeholder="Add notes about this decision..."
                className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-brand-red/40 focus:ring-1 focus:ring-brand-red/20 resize-none"
              />
            </div>

            <div className="flex justify-end gap-3 pt-4 border-t border-white/[0.06]">
              <button
                onClick={() => { setReviewApproval(null); setReviewAction(null); setReviewerNotes('') }}
                className="px-4 py-2 rounded-xl text-sm font-medium text-gray-400 hover:text-white hover:bg-white/[0.06] transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  // 2026-05-16: synthetic rows (id prefixed with `kyc-` /
                  // `inv-`) are aggregations from clients + investment_apps,
                  // not real rows in the `approvals` table. Route the action
                  // to the proper handler so the buttons actually work
                  // without falling back to a stale generic updateRow call.
                  const id: string = reviewApproval.id
                  const isKYC = id.startsWith('kyc-')
                  const isInv = id.startsWith('inv-')
                  let ok = false
                  try {
                    if (isKYC) {
                      const clientId = id.slice(4)
                      const { supabase } = await import('@/lib/supabase/client')
                      const { data: { user } } = await supabase.auth.getUser()
                      const { approveClientKYC, rejectClientKYC } = await import('@/lib/supabase/adminDataService')
                      ok = reviewAction === 'approve'
                        ? !!(await approveClientKYC(clientId, user?.id || ''))
                        : !!(await rejectClientKYC(clientId, user?.id || '', reviewerNotes || 'Rejected from Approvals queue.'))
                    } else if (isInv) {
                      const appId = id.slice(4)
                      if (reviewAction === 'approve') {
                        const { markInvestmentCreditGiven } = await import('@/lib/supabase/adminDataService')
                        const { supabase } = await import('@/lib/supabase/client')
                        const { data: { user } } = await supabase.auth.getUser()
                        const res = await markInvestmentCreditGiven(appId, user?.id || '')
                        ok = res === true
                      } else {
                        ok = await updateRow('investment_applications', appId, { status: 'rejected' })
                      }
                    } else {
                      const newStatus = reviewAction === 'approve' ? 'approved' : 'rejected'
                      ok = await updateRow('approvals', id, { status: newStatus, reviewer_notes: reviewerNotes })
                    }
                  } catch { ok = false }
                  showToast(
                    ok
                      ? (reviewAction === 'approve' ? 'Approved successfully' : 'Rejected')
                      : `Failed to ${reviewAction === 'approve' ? 'approve' : 'reject'}`,
                    ok ? (reviewAction === 'approve' ? 'success' : 'error') : 'error'
                  )
                  setReviewApproval(null)
                  setReviewAction(null)
                  setReviewerNotes('')
                }}
                className={`px-5 py-2 rounded-xl text-sm font-medium text-white transition-colors ${
                  reviewAction === 'approve'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {reviewAction === 'approve' ? 'Confirm Approval' : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        )}
      </AdminModal>
    </div>
  )
}

// ── Risk Flags Tab ──────────────────────────────────────────────
function RiskFlagsTab({ riskFlags, showToast }: { riskFlags: any[]; showToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void }) {
  const columns: Column<RiskFlag>[] = [
    {
      key: 'severity',
      label: 'Severity',
      render: (row) => <AdminBadge label={row.severity} variant={getSeverityBadgeVariant(row.severity)} dot />,
    },
    {
      key: 'title',
      label: 'Issue',
      render: (row) => (
        <div>
          <p className="text-sm font-medium text-white">{row.title}</p>
          <p className="text-[11px] text-gray-500 truncate max-w-[300px]">{row.description}</p>
        </div>
      ),
    },
    { key: 'affectedEntity', label: 'Affected', render: (row) => <span className="text-xs text-gray-300">{row.affectedEntity}</span> },
    {
      key: 'status',
      label: 'Status',
      render: (row) => (
        <AdminBadge
          label={row.status}
          variant={row.status === 'resolved' ? 'success' : row.status === 'investigating' ? 'warning' : row.status === 'escalated' ? 'error' : 'info'}
          dot
        />
      ),
    },
    { key: 'assignedTo', label: 'Assigned To', render: (row) => <span className="text-xs text-gray-400">{row.assignedTo || '—'}</span> },
    { key: 'createdDate', label: 'Created', render: (row) => <span className="text-xs text-gray-400">{formatDate(row.createdDate)}</span> },
    {
      key: 'actions',
      label: '',
      sortable: false,
      width: '80px',
      render: (row) => (
        <button
          onClick={(e) => { e.stopPropagation(); showToast(`Investigating ${row.title}`, 'info') }}
          className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-gray-400 bg-white/[0.04] border border-white/[0.06] hover:bg-white/[0.08] transition-colors"
        >
          Review
        </button>
      ),
    },
  ]

  return (
    <AdminGlass padding="p-4">
      <AdminDataTable<RiskFlag>
        columns={columns}
        data={riskFlags}
        searchKeys={['title', 'description', 'affectedEntity']}
        searchPlaceholder="Search risk flags..."
        title="Active Risk Flags"
      />
    </AdminGlass>
  )
}

// ── Audit Trail Tab ─────────────────────────────────────────────
// The live audit feed renders arbitrary payloads (including JSONB blobs)
// which was triggering React #31 ("objects are not valid as a child") for
// some rows. Showing a Coming Soon screen keeps the tab reachable and
// unblocks the rest of the compliance surface until the renderer is
// hardened to stringify object fields.
function AuditTrailTab({ auditLog: _auditLog }: { auditLog: any[] }) {
  return (
    <AdminGlass padding="p-10">
      <div className="flex flex-col items-center justify-center text-center py-8">
        <div className="w-16 h-16 rounded-2xl flex items-center justify-center mb-5"
          style={{
            background: 'linear-gradient(135deg, rgba(59,130,246,0.2), rgba(168,85,247,0.15))',
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.15), 0 8px 24px -8px rgba(59,130,246,0.4)',
          }}>
          <History className="w-7 h-7 text-blue-300" />
        </div>
        <h2 className="text-lg font-semibold text-white mb-2">Audit Trail — Coming Soon</h2>
        <p className="text-sm text-gray-400 max-w-md leading-relaxed">
          The full audit trail viewer with searchable, exportable activity
          history across every admin action is being finalised. It will be
          available in the next release.
        </p>
      </div>
    </AdminGlass>
  )
}

// ── Regulations Tab ─────────────────────────────────────────────
interface RegulationRow {
  id: string
  regulator: string
  title: string
  description: string
  cadence: string
  category: 'Reporting' | 'KYC / AML' | 'Governance' | 'Marketing' | 'Taxation'
}

const REGULATIONS: RegulationRow[] = [
  {
    id: 'sebi-aif-reg-3',
    regulator: 'SEBI',
    title: 'AIF Regulations, 2012 — Reg. 3 Registration',
    description: 'GHL India Ventures is registered as a Category II AIF. Registration certificate must be renewed before expiry and displayed on the firm\'s website.',
    cadence: 'Every 5 years',
    category: 'Governance',
  },
  {
    id: 'sebi-aif-q',
    regulator: 'SEBI',
    title: 'Quarterly Report — Form AIF-Q',
    description: 'Filed within 30 days of each quarter-end with SEBI\'s SI Portal. Covers AUM, investor count, fund performance, and concentration metrics.',
    cadence: 'Quarterly',
    category: 'Reporting',
  },
  {
    id: 'sebi-aif-ppm',
    regulator: 'SEBI',
    title: 'Private Placement Memorandum (PPM) — Reg. 11',
    description: 'Every investor must receive and sign the latest PPM before drawdown. Amendments require SEBI intimation within 7 days.',
    cadence: 'On change',
    category: 'Governance',
  },
  {
    id: 'pmla-kyc',
    regulator: 'FIU-IND (PMLA)',
    title: 'Investor KYC under PMLA Rules',
    description: 'PAN, Aadhaar, proof of address, and bank/demat details captured and verified for every client. Retained for 7 years after exit.',
    cadence: 'Per investor',
    category: 'KYC / AML',
  },
  {
    id: 'pmla-str',
    regulator: 'FIU-IND (PMLA)',
    title: 'Suspicious Transaction Reports (STR)',
    description: 'File within 7 days of transaction becoming suspicious. Tracked against the risk_flags queue.',
    cadence: 'As needed',
    category: 'KYC / AML',
  },
  {
    id: 'sebi-aif-mktg',
    regulator: 'SEBI',
    title: 'AIF marketing material — Reg. 12',
    description: 'No performance data in public ads; marketing must carry the "market risk" disclaimer. Compliance pre-approval required before publish.',
    cadence: 'Per asset',
    category: 'Marketing',
  },
  {
    id: 'sebi-aif-grievance',
    regulator: 'SEBI',
    title: 'Investor Grievance Redressal — SCORES',
    description: 'Acknowledge investor complaints within 3 business days; resolution within 30 days. Tracked in the Grievances tab.',
    cadence: 'Per complaint',
    category: 'Governance',
  },
  {
    id: 'sebi-aif-nav',
    regulator: 'SEBI',
    title: 'NAV calculation & disclosure',
    description: 'NAV published monthly on the client portal by the 5th. Any material deviation reported to the Trustee + SEBI.',
    cadence: 'Monthly',
    category: 'Reporting',
  },
  {
    id: 'cbdt-tds',
    regulator: 'CBDT',
    title: 'TDS on investor payouts — Sec. 194LBB',
    description: '10% TDS withheld on distributable income; deposited by the 7th of the next month; Form 16A issued quarterly.',
    cadence: 'Monthly / Quarterly',
    category: 'Taxation',
  },
  {
    id: 'cbdt-gst-aif',
    regulator: 'CBDT / GST Council',
    title: 'GST on management fee',
    description: '18% GST on fund management fee is collected and remitted monthly via GSTR-3B; GSTR-1 by the 11th.',
    cadence: 'Monthly',
    category: 'Taxation',
  },
  {
    id: 'sebi-aif-trustee',
    regulator: 'SEBI',
    title: 'Trustee oversight — Trust Deed',
    description: 'Quarterly trustee review meeting minutes filed; material adverse events notified to trustee within 24 hours.',
    cadence: 'Quarterly',
    category: 'Governance',
  },
  {
    id: 'sebi-audit',
    regulator: 'SEBI',
    title: 'Annual financial audit',
    description: 'Fund accounts audited by a SEBI-empaneled CA; audited financials filed within 180 days of FY-end.',
    cadence: 'Annual',
    category: 'Reporting',
  },
]

function RegulationsTab() {
  const [categoryFilter, setCategoryFilter] = useState<RegulationRow['category'] | 'All'>('All')
  const categories = useMemo(() => ['All', ...Array.from(new Set(REGULATIONS.map(r => r.category)))] as (RegulationRow['category'] | 'All')[], [])

  const filtered = useMemo(
    () => categoryFilter === 'All' ? REGULATIONS : REGULATIONS.filter(r => r.category === categoryFilter),
    [categoryFilter],
  )

  const categoryVariant = (c: RegulationRow['category']): 'success' | 'warning' | 'info' | 'purple' | 'error' => {
    switch (c) {
      case 'Reporting': return 'info'
      case 'KYC / AML': return 'error'
      case 'Governance': return 'success'
      case 'Marketing': return 'warning'
      case 'Taxation': return 'purple'
    }
  }

  return (
    <div className="space-y-4">
      <AdminGlass>
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Gavel className="w-4 h-4 text-brand-red" />
            Regulatory Compliance Checklist
          </h3>
          <span className="text-[10px] text-gray-500 ml-2">SEBI AIF (Cat II), PMLA, CBDT — for GHL India Ventures</span>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {categories.map(c => (
            <button
              key={c}
              onClick={() => setCategoryFilter(c)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                categoryFilter === c
                  ? 'bg-brand-red/20 text-white border-brand-red/30'
                  : 'bg-white/[0.03] text-gray-400 border-white/[0.06] hover:bg-white/[0.06]'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </AdminGlass>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {filtered.map(r => (
          <AdminGlass key={r.id} padding="p-4">
            <div className="flex items-start justify-between gap-3 mb-2">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap mb-1">
                  <AdminBadge label={r.category} variant={categoryVariant(r.category)} size="sm" />
                  <span className="text-[10px] text-gray-500">{r.regulator}</span>
                </div>
                <h4 className="text-sm font-semibold text-white mb-1">{r.title}</h4>
                <p className="text-xs text-gray-400 leading-relaxed">{r.description}</p>
              </div>
              <div className="text-right shrink-0">
                <p className="text-[10px] uppercase tracking-wider text-gray-500">Cadence</p>
                <p className="text-xs text-gray-200 font-medium">{r.cadence}</p>
              </div>
            </div>
          </AdminGlass>
        ))}
      </div>
    </div>
  )
}
