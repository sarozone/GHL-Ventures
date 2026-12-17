'use client'

import { useState, useMemo, useEffect, useCallback } from 'react'
import {
  Users, UserPlus, Eye, Phone, Mail, Calendar, IndianRupee,
  ShieldCheck, AlertTriangle, FileText, Filter, CheckCircle2,
  XCircle, Clock, MoreHorizontal, ArrowUpRight, ChevronRight,
  Search, UserCircle, FileSearch, PieChart, Activity, Building2, Upload, Trash2, KeyRound,
  Link2, RotateCcw, ArchiveX, ExternalLink, Pencil,
} from 'lucide-react'
import AdminGlass from '../shared/AdminGlass'
import AdminDataTable, { type Column } from '../shared/AdminDataTable'
import AdminBadge, { getKYCBadgeVariant, getAccountBadgeVariant } from '../shared/AdminBadge'
import AdminModal, { ModalButton } from '../shared/AdminModal'
import AdminEmptyState from '../shared/AdminEmptyState'
import AdminKPICard from '../shared/AdminKPICard'
import { fetchClients, fetchKYCDocuments, fetchKYCByClient, fetchClientKYCDetails, approveKYCStep, rejectKYCStep, approveClientKYC, rejectClientKYC, deleteUserComplete, deleteClientSafe, deleteClientKYCSafe, trashClient, restoreClient } from '@/lib/supabase/adminDataService'
import { getActiveRMs, assignRMToClient, type ActiveRM } from '@/lib/supabase/employeeService'
import { formatINR, formatDate } from '@/lib/admin/adminHooks'
import type { Client, KYCDocument, KYCStatus } from '@/lib/admin/adminTypes'
import UploadWithFolderPicker from '@/components/shared/UploadWithFolderPicker'
import AdminAddKYCModal from './AdminAddKYCModal'
import PasswordResetModal, { type PasswordResetTarget } from '../shared/PasswordResetModal'
import { supabase } from '@/lib/supabase/client'

// ── Sub-tabs ─────────────────────────────────────────────────────
// 2026-05-12: `channel-partners` added per the Super-Admin menu spec.
// It reuses ClientListTab with a filter so the Channel-Partner cohort
// is surfaced via the same row layout (and the same View / Edit /
// Delete actions) as the rest of the client base.
// Partner cohorts live on clients.ghl_id (clients.referral_code is unused):
//   CPLGHL*** / CPGHL***  -> Channel Partner
//   MCPGHL***             -> Master Channel Partner
const partnerCode = (c: any) =>
  String(c?.ghlId || c?.ghl_id || c?.clientCode || c?.client_code || '').trim().toUpperCase()
const isMcpClient = (c: any) => partnerCode(c).startsWith('MCPGHL')
const isCpClient = (c: any) => {
  const k = partnerCode(c)
  return !k.startsWith('MCPGHL') && (k.startsWith('CPLGHL') || k.startsWith('CPGHL'))
}

const CLIENT_TABS = [
  { id: 'list', label: 'Client List', icon: Users },
  { id: 'channel-partners', label: 'Channel Partners', icon: Users },
  { id: 'master-channel-partners', label: 'Master Channel Partners', icon: Users },
  { id: 'kyc-queue', label: 'KYC Queue', icon: ShieldCheck },
  { id: 'trash', label: 'Trash', icon: Trash2 },
  { id: 'analytics', label: 'Client Analytics', icon: PieChart },
] as const

type ClientTab = typeof CLIENT_TABS[number]['id']

interface ClientModuleProps {
  subTab: string | null
  navigate: (path: string) => void
  showToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void
}

export default function ClientModule({ subTab, navigate, showToast }: ClientModuleProps) {
  const activeTab = (CLIENT_TABS.some(t => t.id === subTab) ? subTab : 'list') as ClientTab
  const [selectedClient, setSelectedClient] = useState<Client | null>(null)
  const [profileModalOpen, setProfileModalOpen] = useState(false)
  const [kycFilter, setKycFilter] = useState<KYCStatus | 'all'>('all')
  // GHL ID editor: the human ID is denormalised onto monthly_payouts, so the
  // change goes through admin_change_ghl_id() which updates clients.ghl_id,
  // clients.client_code and every payout row inside one transaction.
  const [ghlEditClient, setGhlEditClient] = useState<any | null>(null)
  const [ghlEditValue, setGhlEditValue] = useState('')
  const [ghlSaving, setGhlSaving] = useState(false)
  const openEditGhlId = useCallback((c: any) => {
    setGhlEditClient(c)
    setGhlEditValue(String(c?.ghlId || ''))
  }, [])
  const [addClientOpen, setAddClientOpen] = useState(false)
  const [folderPickerOpen, setFolderPickerOpen] = useState(false)
  const [editingClient, setEditingClient] = useState<Client | null>(null)
  // Tests 28-04-2026 #2: admin can now set/update the referral code
  // (`clients.referred_by`) for users that signed up without one. The
  // referrer is linked back through the same column the dashboard uses.
  const [clientForm, setClientForm] = useState({ full_name: '', email: '', phone: '', pan: '', risk_profile: 'moderate', assigned_rm: '', total_invested: '', referred_by: '', joined_at: '' })
  // Add KYC on behalf of an existing client created without KYC.
  // addKYCTarget holds the client + resolved user_id (looked up on open).
  // userId may be null for leads/imported clients who have no auth account
  // yet — KYC is keyed on client_id and the admin_insert_kyc_* RLS policies
  // are role-gated, so the admin can still complete KYC in that case.
  const [addKYCTarget, setAddKYCTarget] = useState<{ client: Client; userId: string | null } | null>(null)
  const [resolvingKYCTarget, setResolvingKYCTarget] = useState(false)

  const [clients, setClients] = useState<any[]>([])
  const [trashedClients, setTrashedClients] = useState<any[]>([])
  const [kycDocs, setKycDocs] = useState<any[]>([])
  const [kycByClient, setKycByClient] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [activeRMs, setActiveRMs] = useState<ActiveRM[]>([])
  const [assigningRM, setAssigningRM] = useState(false)
  // Password-reset target. Holds the auth user_id once resolved (clients.user_id),
  // resolved lazily on click so the list query stays untouched.
  const [resetTarget, setResetTarget] = useState<PasswordResetTarget | null>(null)
  const [resolvingResetTarget, setResolvingResetTarget] = useState(false)

  // Pending Testing 30-04-2026 #5: dedicated quick-set referrer modal so
  // admin doesn't need to open the full Edit Client form to back-fill a
  // referral code on an existing investor.
  const [referrerTarget, setReferrerTarget] = useState<{ id: string; name: string; current: string } | null>(null)
  const [referrerDraft, setReferrerDraft] = useState('')
  const [referrerSaving, setReferrerSaving] = useState(false)

  const openSetReferrer = useCallback(async (row: any) => {
    // Pull the current referred_by from the DB so admin sees what's
    // already there. Best-effort; if it fails we still open the modal
    // with an empty draft.
    let current = ''
    try {
      const sb: any = supabase
      const { data } = await sb.from('clients').select('referred_by').eq('id', row.id).maybeSingle()
      current = data?.referred_by || ''
    } catch { /* non-fatal */ }
    setReferrerTarget({ id: row.id, name: row.name || row.full_name || 'Investor', current })
    setReferrerDraft(current)
  }, [])

  const saveReferrer = useCallback(async () => {
    if (!referrerTarget) return
    const code = referrerDraft.trim()
    if (!code) { showToast('Referrer code cannot be empty', 'warning'); return }
    setReferrerSaving(true)
    try {
      const { setClientReferrer } = await import('@/lib/supabase/adminDataService')
      const res = await setClientReferrer(referrerTarget.id, code)
      if (res.ok) {
        showToast(`Referrer set to ${code}`, 'success')
        setReferrerTarget(null)
        setReferrerDraft('')
      } else {
        showToast(res.error || 'Failed to set referrer', 'error')
      }
    } finally { setReferrerSaving(false) }
  }, [referrerTarget, referrerDraft, showToast])

  const removeReferrer = useCallback(async () => {
    if (!referrerTarget) return
    if (typeof window !== 'undefined'
      && !window.confirm('Remove the referrer from this investor? Commission attribution stops immediately.')) return
    setReferrerSaving(true)
    try {
      const { removeClientReferrer } = await import('@/lib/supabase/adminDataService')
      const res = await removeClientReferrer(referrerTarget.id)
      if (res.ok) {
        showToast('Referrer removed', 'success')
        setReferrerTarget(null)
        setReferrerDraft('')
      } else {
        showToast(res.error || 'Failed to remove referrer', 'error')
      }
    } finally { setReferrerSaving(false) }
  }, [referrerTarget, showToast])

  // Weekly report 17-12-2026: per-investor exception rate. Overrides the
  // Referral Settings slab table for this one client; clearing it puts
  // them back on the slabs.
  const [exceptionTarget, setExceptionTarget] = useState<{ id: string; name: string; current: string } | null>(null)
  const [exceptionDraft, setExceptionDraft] = useState('')
  const [exceptionSaving, setExceptionSaving] = useState(false)

  const openException = useCallback(async (row: any) => {
    let current = ''
    try {
      const sb: any = supabase
      const { data } = await sb
        .from('clients')
        .select('commission_override_pct')
        .eq('id', row.id)
        .maybeSingle()
      const v = data?.commission_override_pct
      current = v === null || v === undefined ? '' : String(v)
    } catch { /* non-fatal */ }
    setExceptionTarget({ id: row.id, name: row.name || row.full_name || 'Investor', current })
    setExceptionDraft(current)
  }, [])

  const writeException = useCallback(async (value: number | null) => {
    if (!exceptionTarget) return
    setExceptionSaving(true)
    try {
      const sb: any = supabase
      const { error } = await sb
        .from('clients')
        .update({ commission_override_pct: value })
        .eq('id', exceptionTarget.id)
      if (error) {
        showToast(error.message || 'Could not save the exception rate', 'error')
        return
      }
      showToast(
        value === null ? 'Exception cleared \u2014 the slab applies again' : 'Exception rate set to ' + value + '%',
        'success',
      )
      setExceptionTarget(null)
      setExceptionDraft('')
    } finally { setExceptionSaving(false) }
  }, [exceptionTarget, showToast])

  const loadData = useCallback(async () => {
    setLoading(true)
    const [c, trashed, k, byClient, rms] = await Promise.all([
      fetchClients(),
      fetchClients({ trashedOnly: true }),
      fetchKYCDocuments(),
      fetchKYCByClient(),
      getActiveRMs(),
    ])
    setClients(c)
    setTrashedClients(trashed)
    setKycDocs(k)
    setKycByClient(byClient)
    setActiveRMs(rms)
    setLoading(false)
  }, [])

  useEffect(() => { loadData() }, [loadData])

  // 2026-05-16: refetch whenever the user switches into Client List or Trash.
  // Without this, a user who navigates Trash → Client List → Trash sees the
  // same in-memory `trashedClients` array that loadData() set on mount, and
  // the row they just restored elsewhere lingers in the Trash UI even though
  // the DB no longer flags it. Refetching on tab focus guarantees fresh
  // state regardless of how aggressive their browser is about caching the JS
  // bundle (the trashed list comes from a fresh Supabase call each time).
  useEffect(() => {
    if (activeTab === 'list' || activeTab === 'trash') {
      loadData()
    }
  }, [activeTab, loadData])

  // ── Trash client (soft-delete) — recoverable from the Trash tab.
  // 2026-05-15 (Admin Command Center): "Delete" now sends the client to
  // Trash instead of purging immediately. Permanent purge lives on the
  // Trash tab itself (Permanent Delete button) so an accidental click can
  // always be undone via Restore.
  const handleDeleteClient = useCallback(async (client: Client) => {
    if (!window.confirm(`Send client "${client.name}" to Trash? You can restore them later from the Trash tab.`)) return
    const res = await trashClient(client.id, 'admin_trash_from_list')
    if (res.ok) {
      showToast(`Client "${client.name}" moved to Trash`, 'success')
      if (selectedClient?.id === client.id) { setProfileModalOpen(false); setSelectedClient(null) }
      // 2026-05-16: drop the row from the in-memory clients list immediately
      // so the All Clients table updates without waiting for the loadData()
      // round-trip. loadData() still runs so the Trash tab picks up the new
      // entry.
      setClients(prev => prev.filter((c: any) => c.id !== client.id))
      loadData()
    } else {
      showToast(res.error || 'Failed to trash client', 'error')
      // If the RPC reported "Already trashed", our in-memory clients list is
      // the stale party (the row was trashed in another tab or earlier in
      // this session before a refetch). Drop the row and refresh.
      if (/already trashed/i.test(res.error || '')) {
        if (selectedClient?.id === client.id) { setProfileModalOpen(false); setSelectedClient(null) }
        setClients(prev => prev.filter((c: any) => c.id !== client.id))
        loadData()
      }
    }
  }, [selectedClient, showToast, loadData])

  // ── Restore a trashed client (Trash tab → Restore button).
  // 2026-05-16: optimistically drop the row from `trashedClients` the instant
  // the RPC reports success, so the Trash tab updates without waiting for
  // the loadData() refetch round-trip. loadData() still runs to refresh
  // the main clients list (so the restored client reappears in Client List).
  // If the RPC returns "Restore returned false" (already restored elsewhere),
  // refresh anyway to clear the stale row.
  const handleRestoreClient = useCallback(async (client: any) => {
    const res = await restoreClient(client.id)
    if (res.ok) {
      showToast(`Restored "${client.full_name || client.name}"`, 'success')
      setTrashedClients(prev => prev.filter((c: any) => c.id !== client.id))
      loadData()
    } else {
      showToast(res.error || 'Failed to restore client', 'error')
      if (/restore returned false|not found/i.test(res.error || '')) {
        setTrashedClients(prev => prev.filter((c: any) => c.id !== client.id))
        loadData()
      }
    }
  }, [showToast, loadData])

  // ── Permanent delete from Trash (super-admin destructive action).
  // Same optimistic-removal pattern as Restore.
  const handlePermanentDelete = useCallback(async (client: any) => {
    const name = client.full_name || client.name || 'this client'
    if (!window.confirm(`PERMANENTLY delete "${name}"? This cannot be undone — all data, files, and auth records will be erased.`)) return
    const res = await deleteClientSafe(client.id, client.user_id || null)
    if (res.ok) {
      showToast(`"${name}" permanently deleted`, 'success')
      setTrashedClients(prev => prev.filter((c: any) => c.id !== client.id))
      loadData()
    } else {
      showToast(res.error || 'Failed to delete permanently', 'error')
      if (/not found/i.test(res.error || '')) {
        setTrashedClients(prev => prev.filter((c: any) => c.id !== client.id))
        loadData()
      }
    }
  }, [showToast, loadData])

  // ── Delete KYC submission — blocks when already approved/verified.
  const handleDeleteKYC = useCallback(async (row: { clientId: string; clientName: string; overallStatus: string }) => {
    if (row.overallStatus === 'approved' || row.overallStatus === 'verified') {
      showToast('KYC is approved and cannot be deleted.', 'warning')
      return
    }
    if (!window.confirm(`Delete KYC submission for "${row.clientName}"? The client will need to resubmit.`)) return
    const res = await deleteClientKYCSafe(row.clientId)
    if (res.ok) {
      showToast(`KYC deleted for ${row.clientName}`, 'success')
      loadData()
    } else {
      showToast(res.error || 'Failed to delete KYC', 'error')
    }
  }, [showToast, loadData])

  const handleAssignRM = async (clientId: string, rmStaffId: string) => {
    setAssigningRM(true)
    const result = await assignRMToClient(clientId, rmStaffId)
    setAssigningRM(false)
    if (result.success) {
      showToast('Relationship Manager assigned successfully', 'success')
      loadData() // Refresh client data
    } else {
      showToast(result.error || 'Failed to assign RM', 'error')
    }
  }

  // ── Open Password Reset modal. Resolve clients.user_id (auth.users.id)
  //    so the Netlify function can target the correct auth user. Falls back
  //    to email if no user_id is linked yet (legacy/imported clients).
  const openResetForClient = useCallback(async (client: Client) => {
    if (!client.email && !(client as any).user_id) {
      showToast('This client has no email or auth link — cannot reset.', 'error')
      return
    }
    setResolvingResetTarget(true)
    try {
      let userId: string | null = (client as any).user_id || null
      if (!userId) {
        const { data } = await (supabase
          .from('clients')
          .select('user_id')
          .eq('id', client.id)
          .maybeSingle() as any)
        userId = data?.user_id || null
      }
      setResetTarget({ userId, email: client.email || '', name: client.name })
    } finally {
      setResolvingResetTarget(false)
    }
  }, [showToast])

  // ── Open Add-KYC modal for a client. Client.id is the clients.id UUID;
  // we need clients.user_id for the KYC rows (RLS uses auth.uid and the
  // KYC services want it to link the KYC back to the investor's auth user).
  const openAddKYCFor = useCallback(async (client: Client) => {
    setResolvingKYCTarget(true)
    try {
      // Prefer the linked auth user on the clients row.
      let userId: string | null = (client as any).user_id || null
      if (!userId) {
        const { data } = await (supabase
          .from('clients')
          .select('user_id')
          .eq('id', client.id)
          .maybeSingle() as any)
        userId = data?.user_id || null
      }
      // Some clients rows were created (public registration / auto-trigger path)
      // without a user_id even though a matching auth user exists. The browser
      // can't read auth.users, so resolve (and best-effort link) server-side via
      // the admin_resolve_client_user RPC before giving up.
      if (!userId) {
        const { data: resolved, error: rpcErr } = await (supabase as any)
          .rpc('admin_resolve_client_user', { p_client_id: client.id })
        if (!rpcErr && resolved) userId = resolved as string
      }
      // No auth account linked yet (e.g. a lead / imported client who never
      // registered, so no auth.users row exists for their email). Previously
      // this aborted with "Could not locate the auth user", blocking the
      // admin entirely. KYC rows are keyed on client_id and the
      // admin_insert_kyc_* / admin_update_kyc_* RLS policies are role-gated
      // (they do NOT require the client's auth.uid), and kyc_*.user_id is
      // nullable — so the admin can still complete KYC on the client's
      // behalf. We save the rows with a null user_id; the client's dashboard
      // reads KYC by client_id, so it stays visible to them once they get a
      // login (admin can provision one via the key / reset icon).
      if (!userId) {
        showToast('No login account is linked to this client yet — saving KYC to the client record. Use the key icon to create their login when ready.', 'info')
      }
      // Close the profile modal first to avoid stacked-modal backdrop issues,
      // then open the KYC modal on the next tick.
      setProfileModalOpen(false)
      setSelectedClient(null)
      setTimeout(() => setAddKYCTarget({ client, userId }), 60)
    } finally {
      setResolvingKYCTarget(false)
    }
  }, [showToast])

  // ── KPIs ──────────────────────────────────────────────────────
  const kpis = useMemo(() => {
    const active = clients.filter(c => c.accountStatus === 'active').length
    const totalAUM = clients.reduce((s, c) => s + c.aum, 0)
    // ADMIN-2 (25-04-2026 testing): Pending KYC must count UNIQUE USERS,
    // not per-step rows. Previously we filtered kycDocs (which has up to
    // 5 step rows per investor), so 2 pending users showed as 9.
    const pendingKYC = kycByClient.filter(g =>
      g.overallStatus === 'pending' || g.overallStatus === 'submitted' || g.overallStatus === 'under-review'
    ).length
    const avgAUM = active > 0 ? totalAUM / active : 0
    return { total: clients.length, active, totalAUM, pendingKYC, avgAUM }
  }, [clients, kycByClient])

  // ── Tab Navigation ────────────────────────────────────────────
  const handleTabClick = (tabId: string) => {
    navigate(tabId === 'list' ? 'clients' : `clients/${tabId}`)
  }

  const saveGhlId = async () => {
    if (!ghlEditClient) return
    const next = ghlEditValue.trim().toUpperCase()
    if (!next) return
    setGhlSaving(true)
    try {
      const { supabase } = await import('@/lib/supabase/client')
      const { data, error } = await (supabase as any).rpc('admin_change_ghl_id', {
        p_client_id: ghlEditClient.id,
        p_new_ghl_id: next,
      })
      if (error) { showToast(error.message || 'Update failed', 'error'); return }
      if (!data || data.ok !== true) { showToast((data && data.error) || 'Update failed', 'error'); return }
      showToast('GHL ID changed to ' + data.new + ' (' + (data.payout_rows || 0) + ' payout rows synced)', 'success')
      setGhlEditClient(null)
      loadData()
    } catch (e: any) {
      showToast(e?.message || 'Update failed', 'error')
    } finally { setGhlSaving(false) }
  }

  return (
    <div className="space-y-6 admin-section-enter">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white">Client Management</h1>
          <p className="text-sm text-gray-500 mt-1">Manage investors, KYC verification, and client relationships</p>
        </div>
        <button
          onClick={() => { setEditingClient(null); setClientForm({ full_name: '', email: '', phone: '', pan: '', risk_profile: 'moderate', assigned_rm: '', total_invested: '', referred_by: '', joined_at: '' }); setAddClientOpen(true) }}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-white bg-brand-red/20 border border-brand-red/30 hover:bg-brand-red/30 transition-colors self-start admin-btn-press"
        >
          <UserPlus className="w-4 h-4" />
          Add Client
        </button>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <AdminKPICard title="Total Clients" value={kpis.total} icon={Users} color="#3B82F6" delay={0} />
        <AdminKPICard title="Active Clients" value={kpis.active} icon={CheckCircle2} color="#10B981" delay={50} />
        <AdminKPICard title="Total AUM" value={formatINR(kpis.totalAUM)} icon={IndianRupee} color="#DC2626" delay={100} />
        <AdminKPICard title="Avg AUM / Client" value={formatINR(kpis.avgAUM)} icon={ArrowUpRight} color="#8B5CF6" delay={150} />
        <AdminKPICard title="Pending KYC" value={kpis.pendingKYC} icon={AlertTriangle} color="#F59E0B" delay={200} />
      </div>

      {/* Sub-tab Navigation */}
      <div className="flex gap-1 p-1 bg-white/[0.03] rounded-xl border border-white/[0.06] w-fit">
        {CLIENT_TABS.map(tab => {
          const Icon = tab.icon
          const isActive = activeTab === tab.id
          return (
            <button
              key={tab.id}
              onClick={() => handleTabClick(tab.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-all duration-300 ${
                isActive
                  ? 'bg-brand-red/20 text-white border border-brand-red/30'
                  : 'text-gray-300 hover:text-white hover:bg-white/[0.08]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          )
        })}
      </div>

      {/* Tab Content */}
      <div className="admin-tab-switch">
        {subTab === 'invested' && activeTab === 'list' && (
          <div className="mb-3 flex items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-300">Showing invested users only</span>
            <button type="button" onClick={() => navigate('clients')} className="text-gray-400 hover:text-white underline underline-offset-2">Show all</button>
          </div>
        )}
        {activeTab === 'list' && (
          <ClientListTab
            clients={subTab === 'invested' ? clients.filter((c: any) => Number(c.investedAmount || 0) > 0) : clients}
            onViewClient={(c) => { setSelectedClient(c); setProfileModalOpen(true) }}
            onDeleteClient={handleDeleteClient}
            onResetPassword={openResetForClient}
            onSetReferrer={openSetReferrer}
            onSetException={openException}
            onEditGhlId={openEditGhlId}
            resolvingReset={resolvingResetTarget}
            showToast={showToast}
          />
        )}
        {/* 2026-05-12: Channel Partner cohort — same row UI as the
            All Users list, but narrowed to clients flagged as channel
            partners. The filter spans a few legacy schemas: an explicit
            `role` / `user_type`, a `referrer_code` starting with cp_,
            or a non-empty `channel_partner_id`. */}
        {activeTab === 'channel-partners' && (
          <ClientListTab
            clients={clients.filter((c: any) => isCpClient(c))}
            onViewClient={(c) => { setSelectedClient(c); setProfileModalOpen(true) }}
            onDeleteClient={handleDeleteClient}
            onResetPassword={openResetForClient}
            onSetReferrer={openSetReferrer}
            onSetException={openException}
            onEditGhlId={openEditGhlId}
            resolvingReset={resolvingResetTarget}
            showToast={showToast}
          />
        )}
        {activeTab === 'master-channel-partners' && (
          <ClientListTab
            clients={clients.filter((c: any) => isMcpClient(c))}
            onViewClient={(c) => { setSelectedClient(c); setProfileModalOpen(true) }}
            onDeleteClient={handleDeleteClient}
            onResetPassword={openResetForClient}
            onSetReferrer={openSetReferrer}
            onSetException={openException}
            onEditGhlId={openEditGhlId}
            resolvingReset={resolvingResetTarget}
            showToast={showToast}
          />
        )}
        {activeTab === 'kyc-queue' && (
          <KYCQueueTab
            kycDocs={kycDocs}
            kycByClient={kycByClient}
            filter={kycFilter}
            setFilter={setKycFilter}
            showToast={showToast}
            onRefresh={loadData}
            onDeleteKYC={handleDeleteKYC}
          />
        )}
        {activeTab === 'trash' && (
          <TrashedClientsTab
            trashed={trashedClients}
            onRestore={handleRestoreClient}
            onPermanentDelete={handlePermanentDelete}
          />
        )}
        {activeTab === 'analytics' && <ClientAnalyticsTab clients={clients} />}
      </div>

      {/* Client Profile Modal */}
      {selectedClient && (
        <AdminModal
          isOpen={profileModalOpen}
          onClose={() => { setProfileModalOpen(false); setSelectedClient(null) }}
          title={selectedClient.name}
          subtitle={`${partnerCode(selectedClient) || selectedClient.id} • Joined ${formatDate(selectedClient.joinDate)}`}
          maxWidth="max-w-3xl"
          footer={
            <>
              <ModalButton onClick={() => { setProfileModalOpen(false); setSelectedClient(null) }}>Close</ModalButton>
              <ModalButton variant="primary" onClick={() => {
                const c = selectedClient!
                setEditingClient(c)
                setClientForm({
                  full_name: c.name || '',
                  email: c.email || '',
                  phone: c.phone || '',
                  pan: (c as any).pan || '',
                  risk_profile: c.riskProfile || 'moderate',
                  assigned_rm: (c as any).assignedRMId || '',
                  total_invested: String(c.aum || ''),
                  referred_by: (c as any).referredBy || '',
                  // Re-Testing 30-04-2026 #6: editable joined date.
                  joined_at: ((c as any).joinedAt || c.joinDate || '').slice(0, 10),
                })
                // Close the profile modal first, then open the edit modal on the
                // next tick so the portal/overflow transitions cleanly. Previously
                // the edit modal was opening behind the profile modal's lingering
                // backdrop (body.overflow=hidden carry-over + same z-index).
                setProfileModalOpen(false)
                setSelectedClient(null)
                setTimeout(() => setAddClientOpen(true), 60)
              }}>Edit Client</ModalButton>
            </>
          }
        >
          <ClientProfileContent client={selectedClient} activeRMs={activeRMs} onAssignRM={handleAssignRM} onAddKYC={openAddKYCFor} addingKYC={resolvingKYCTarget} />
        </AdminModal>
      )}

      {/* Add KYC Modal — opens when admin clicks "Add KYC" on a client
          profile whose kyc_status is still pending. Renders the same
          5-step wizard used during account creation. */}
      {addKYCTarget && (
        <AdminModal
          isOpen={!!addKYCTarget}
          onClose={() => setAddKYCTarget(null)}
          title={`Add KYC — ${addKYCTarget.client.name}`}
          subtitle="Complete Know-Your-Customer on behalf of this client"
          maxWidth="max-w-4xl"
          footer={
            <div className="flex items-center justify-end w-full">
              <ModalButton onClick={() => setAddKYCTarget(null)}>Close</ModalButton>
            </div>
          }
        >
          <AdminAddKYCModal
            clientId={addKYCTarget.client.id}
            userId={addKYCTarget.userId}
            initialName={addKYCTarget.client.name}
            initialEmail={addKYCTarget.client.email}
            initialPhone={addKYCTarget.client.phone}
            showToast={showToast}
            onComplete={() => { loadData() }}
          />
        </AdminModal>
      )}

      {/* Add / Edit Client Modal */}
      {addClientOpen && (
        <AdminModal
          isOpen={addClientOpen}
          onClose={() => { setAddClientOpen(false); setEditingClient(null) }}
          title={editingClient ? 'Edit Client' : 'New Client'}
          subtitle={editingClient ? `Update ${editingClient.name}` : 'Register a new investment client'}
          maxWidth="max-w-xl"
          footer={
            <>
              <ModalButton onClick={() => setAddClientOpen(false)}>Cancel</ModalButton>
              <ModalButton variant="primary" onClick={async () => {
                if (!clientForm.full_name.trim() || !clientForm.email.trim()) { showToast('Name and email are required', 'info'); return }
                const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
                if (!emailRegex.test(clientForm.email.trim())) { showToast('Please enter a valid email address', 'error'); return }
                // Sanitize assigned_rm: send null if empty or non-UUID string like "Unassigned"
                const sanitizedRM = clientForm.assigned_rm && clientForm.assigned_rm !== 'Unassigned' && clientForm.assigned_rm !== 'Not assigned' ? clientForm.assigned_rm : null
                // Clamp risk_profile to the DB CHECK constraint values — anything
                // outside conservative/moderate/aggressive falls back to moderate.
                const allowedRisk = ['conservative', 'moderate', 'aggressive']
                const sanitizedRisk = allowedRisk.includes(clientForm.risk_profile) ? clientForm.risk_profile : 'moderate'
                try {
                  // Tests 28-04-2026 #2: include referral code in saves so
                  // admin-added codes flow through to clients.referred_by.
                  if (editingClient) {
                    // Update existing client
                    const { supabase } = await import('@/lib/supabase/client')
                    const sb = supabase as any
                    // Testing Report 2 (2026-04-25 #3): admin can back-fill
                    // a referral code on an existing client. Empty string
                    // sent as NULL so we don't accidentally lock a blank
                    // referrer in.
                    const referredBy = (clientForm.referred_by || '').trim() || null
                    // Re-Testing 30-04-2026 #6: persist editable joined_at.
                    // Empty string → leave existing value alone, otherwise
                    // anchor the date at midnight UTC.
                    const joinedAtValue = (clientForm.joined_at || '').trim()
                    const updatePayload: Record<string, any> = {
                      full_name: clientForm.full_name,
                      email: clientForm.email,
                      phone: clientForm.phone || null,
                      pan: clientForm.pan || null,
                      risk_profile: sanitizedRisk,
                      assigned_rm: sanitizedRM,
                      referred_by: referredBy,
                    }
                    if (joinedAtValue) {
                      // Send a date-only ISO so the column stores the chosen day.
                      updatePayload.joined_at = `${joinedAtValue}T00:00:00Z`
                    }
                    const { error } = await sb.from('clients').update(updatePayload).eq('id', editingClient.id)
                    if (error) throw error
                    // Best-effort: if the entered code matches a client's
                    // referral_code, ensure a referrals row links them so
                    // the referrer's commission tracking is in sync.
                    if (referredBy) {
                      try {
                        const { data: referrer } = await sb.from('clients')
                          .select('id, full_name, email, phone')
                          .eq('referral_code', referredBy)
                          .maybeSingle()
                        if (referrer && referrer.id !== editingClient.id) {
                          // Insert a referrals row (status 'won' since the
                          // referee is already a registered client). Skip
                          // duplicates by checking existing first.
                          const { data: existing } = await sb.from('referrals')
                            .select('id')
                            .eq('referrer_email', referrer.email || '')
                            .eq('referee_email', clientForm.email)
                            .maybeSingle()
                          if (!existing) {
                            await sb.from('referrals').insert({
                              referrer_name: referrer.full_name || '',
                              referrer_email: referrer.email || '',
                              referrer_phone: referrer.phone || '',
                              referee_name: clientForm.full_name,
                              referee_email: clientForm.email,
                              referee_phone: clientForm.phone || '',
                              status: 'won',
                              admin_notes: `Back-filled by admin via client edit · code ${referredBy}`,
                            })
                          }
                        }
                      } catch (e) { console.warn('[admin] referral link non-fatal:', e) }
                    }
                    setAddClientOpen(false)
                    setEditingClient(null)
                    setClientForm({ full_name: '', email: '', phone: '', pan: '', risk_profile: 'moderate', assigned_rm: '', total_invested: '', referred_by: '', joined_at: '' })
                    showToast(`Client ${clientForm.full_name} updated successfully`, 'success')
                    loadData()
                  } else {
                    // Create new client
                    const { insertRow } = await import('@/lib/supabase/adminDataService')
                    const clientCode = `GHL-C-${Date.now().toString(36).toUpperCase()}`
                    const result = await insertRow('clients', {
                      full_name: clientForm.full_name,
                      email: clientForm.email,
                      phone: clientForm.phone || null,
                      pan: clientForm.pan || null,
                      risk_profile: sanitizedRisk,
                      assigned_rm: sanitizedRM,
                      referred_by: (clientForm.referred_by || '').trim() || null,
                      client_code: clientCode,
                      kyc_status: 'pending',
                      is_active: true,
                    })
                    if (result) {
                      setAddClientOpen(false)
                      setClientForm({ full_name: '', email: '', phone: '', pan: '', risk_profile: 'moderate', assigned_rm: '', total_invested: '', referred_by: '', joined_at: '' })
                      showToast(`Client ${clientForm.full_name} registered (${clientCode})`, 'success')
                      loadData()
                    } else {
                      showToast('Database error — check if email already exists or contact support.', 'error')
                    }
                  }
                } catch (err: any) {
                  console.error('[admin] Save client error:', err)
                  showToast(err?.message || 'Failed to save client', 'error')
                }
              }}>{editingClient ? 'Update Client' : 'Save Client'}</ModalButton>
            </>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1.5">Full Name *</label>
                <input type="text" placeholder="Enter full name" value={clientForm.full_name} onChange={e => setClientForm(f => ({ ...f, full_name: e.target.value }))} className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-brand-red/40 focus:ring-1 focus:ring-brand-red/20" />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1.5">Email *</label>
                <input type="email" placeholder="email@example.com" value={clientForm.email} onChange={e => setClientForm(f => ({ ...f, email: e.target.value }))} className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-brand-red/40 focus:ring-1 focus:ring-brand-red/20" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1.5">Phone *</label>
                <input type="tel" placeholder="+91 98765 43210" value={clientForm.phone} onChange={e => setClientForm(f => ({ ...f, phone: e.target.value }))} className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-brand-red/40 focus:ring-1 focus:ring-brand-red/20" />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1.5">PAN Number *</label>
                <input type="text" placeholder="ABCDE1234F" maxLength={10} value={clientForm.pan} onChange={e => setClientForm(f => ({ ...f, pan: e.target.value.toUpperCase() }))} className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-brand-red/40 focus:ring-1 focus:ring-brand-red/20 uppercase" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1.5">Risk Profile</label>
                <select value={clientForm.risk_profile} onChange={e => setClientForm(f => ({ ...f, risk_profile: e.target.value }))} className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-brand-red/40 focus:ring-1 focus:ring-brand-red/20">
                  {/* Values must match the DB CHECK constraint on clients.risk_profile */}
                  <option value="conservative">Conservative</option>
                  <option value="moderate">Moderate</option>
                  <option value="aggressive">Aggressive</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1.5">Assigned RM</label>
                <select value={clientForm.assigned_rm} onChange={e => setClientForm(f => ({ ...f, assigned_rm: e.target.value }))} className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-brand-red/40 focus:ring-1 focus:ring-brand-red/20">
                  <option value="" className="bg-neutral-900">Auto-assign (least loaded)</option>
                  {activeRMs.map(rm => (
                    <option key={rm.staff_id} value={rm.staff_id} className="bg-neutral-900">
                      {rm.full_name} — {rm.designation} ({rm.client_count} clients)
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1.5">Initial Investment Amount (₹)</label>
                {/* Read-only: this figure is summed from the client's approved
                    investment applications. It used to be a free-text column an
                    admin could set, which is how one client came to read 3.30 Cr
                    against 10 L of actual applications. */}
                <div className="w-full bg-white/[0.02] border border-white/[0.06] rounded-xl px-3 py-2.5 text-sm text-gray-300">
                  {'\u20B9'}{Number(clientForm.total_invested || 0).toLocaleString('en-IN')}
                  <span className="block text-[10px] text-gray-600 mt-0.5">
                    Summed from approved investments \u2014 not editable
                  </span>
                </div>
              </div>
              <div>
                {/* Testing Report 2 (2026-04-25 #3): admin can back-fill a
                    referral code if the user registered without one. */}
                <label className="block text-xs font-medium text-gray-400 mb-1.5">Referral Code (Referred By)</label>
                <input type="text" placeholder="e.g. GHL-R-AB12CD" value={clientForm.referred_by} onChange={e => setClientForm(f => ({ ...f, referred_by: e.target.value.trim() }))} className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-brand-red/40 focus:ring-1 focus:ring-brand-red/20" />
                <p className="mt-1 text-[10px] text-gray-500">Enter the referrer&apos;s code. If it matches a registered client, the referral link is created automatically.</p>
              </div>
            </div>
            {/* Re-Testing 30-04-2026 #6: editable joined date. Useful when
                migrating legacy investors so the referrer&apos;s referral list
                doesn&apos;t show today&apos;s date as everyone&apos;s join date. */}
            {editingClient && (
              <div>
                <label className="block text-xs font-medium text-gray-400 mb-1.5">Joined Date</label>
                <input
                  type="date"
                  value={clientForm.joined_at}
                  onChange={e => setClientForm(f => ({ ...f, joined_at: e.target.value }))}
                  max={new Date().toISOString().split('T')[0]}
                  className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-brand-red/40 focus:ring-1 focus:ring-brand-red/20"
                />
                <p className="mt-1 text-[10px] text-gray-500">Override the displayed join date. Defaults to the original creation date if untouched.</p>
              </div>
            )}
            {/* Tests 28-04-2026 #2: admin-managed referral code. Empty = no referrer. */}
            <div>
              <label className="block text-xs font-medium text-gray-400 mb-1.5">Referral Code (optional)</label>
              <input
                type="text"
                placeholder="e.g. GHL-ABC123"
                value={clientForm.referred_by}
                onChange={e => setClientForm(f => ({ ...f, referred_by: e.target.value.trim() }))}
                className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-600 focus:outline-none focus:border-brand-red/40 focus:ring-1 focus:ring-brand-red/20 uppercase"
              />
              <p className="text-[10px] text-gray-600 mt-1">Use the referrer&apos;s code (visible in their Referrals tab). Updating it links this client to that referrer in the dashboard.</p>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-gray-400 mb-1.5">Attach KYC / Documents</label>
              <button
                type="button"
                onClick={() => setFolderPickerOpen(true)}
                className="flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm font-medium text-gray-400 bg-white/[0.04] border border-dashed border-white/[0.12] hover:bg-white/[0.08] hover:border-white/[0.2] transition-colors w-full justify-center"
              >
                <Upload className="w-4 h-4" />
                Upload KYC Documents & Images
              </button>
              <p className="text-[10px] text-gray-600 mt-1">PAN, Aadhaar, agreements — stored in File Repository &gt; Client Documents</p>
            </div>
          </div>
        </AdminModal>
      )}

      <UploadWithFolderPicker
        open={folderPickerOpen}
        onClose={() => setFolderPickerOpen(false)}
        defaultRoute="admin/clients"
        showToast={showToast as any}
        onUploadComplete={(results) => {
          const ok = results.filter(r => r.success).length
          if (ok > 0) showToast(`${ok} file(s) uploaded to Client Documents`, 'success')
        }}
        theme="dark"
        portal="admin"
      />

      {/* GHL ID editor */}
      {ghlEditClient && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#141420] p-6 shadow-2xl">
            <h3 className="text-base font-semibold text-white mb-1">Edit GHL ID</h3>
            <p className="text-xs text-gray-500 mb-4">{ghlEditClient.name}</p>
            <label className="block text-[11px] font-medium text-gray-400 mb-1.5">Current</label>
            <p className="font-mono text-sm text-gray-300 mb-4">{ghlEditClient.ghlId || '-'}</p>
            <label className="block text-[11px] font-medium text-gray-400 mb-1.5">New GHL ID</label>
            <input
              value={ghlEditValue}
              onChange={e => setGhlEditValue(e.target.value.toUpperCase())}
              placeholder="GHL123456"
              className="w-full bg-white/[0.04] border border-white/[0.08] rounded-lg px-3 py-2 font-mono text-sm text-white placeholder-gray-600 focus:outline-none focus:border-brand-red/40"
            />
            <p className="text-[10px] text-gray-500 mt-2">Updates clients.ghl_id, client_code and every monthly_payouts row in one transaction. PDFs already generated keep the old ID.</p>
            <div className="flex justify-end gap-2 mt-5">
              <button onClick={() => setGhlEditClient(null)} disabled={ghlSaving}
                className="px-4 py-2 rounded-lg text-xs font-medium text-gray-400 hover:text-white disabled:opacity-50">Cancel</button>
              <button onClick={saveGhlId} disabled={ghlSaving || !ghlEditValue.trim()}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-white bg-brand-red hover:bg-brand-red/80 disabled:opacity-50">
                {ghlSaving ? 'Saving...' : 'Update ID'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Password Reset Modal — admin chooses email-link or temp-password flow */}
      <PasswordResetModal
        isOpen={!!resetTarget}
        target={resetTarget}
        onClose={() => setResetTarget(null)}
        showToast={showToast}
      />

      {/* Pending Testing 30-04-2026 #5: Quick Set Referrer modal */}
      <AdminModal
        isOpen={!!referrerTarget}
        onClose={() => { if (!referrerSaving) { setReferrerTarget(null); setReferrerDraft('') } }}
        title="Set Referrer Code"
        subtitle={referrerTarget ? `Investor: ${referrerTarget.name}` : ''}
        maxWidth="max-w-md"
        footer={
          <>
            <ModalButton onClick={() => { if (!referrerSaving) { setReferrerTarget(null); setReferrerDraft('') } }}>Cancel</ModalButton>
            {referrerTarget?.current ? (
              <ModalButton onClick={removeReferrer} disabled={referrerSaving}>
                {referrerSaving ? 'Working…' : 'Remove Referrer'}
              </ModalButton>
            ) : null}
            <ModalButton
              variant="primary"
              onClick={saveReferrer}
              disabled={referrerSaving || !referrerDraft.trim() || referrerDraft.trim() === (referrerTarget?.current || '')}
            >
              {referrerSaving ? 'Saving…' : 'Save Referrer'}
            </ModalButton>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-gray-400">
            Enter the referrer&apos;s code (the <span className="font-mono text-purple-300">referral_code</span> on
            their <em>own</em> client record — usually starts with <span className="font-mono">GHL-</span>). When the
            code matches a registered investor we also create a <span className="font-mono">referrals</span> row so
            the referrer&apos;s commission tracking picks up this investor automatically.
          </p>
          <input
            type="text"
            value={referrerDraft}
            onChange={e => setReferrerDraft(e.target.value)}
            placeholder="e.g. GHL-R-AB12CD"
            className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white font-mono placeholder-gray-600 focus:outline-none focus:border-brand-red/40"
            autoFocus
          />
          {referrerTarget?.current ? (
            <p className="text-[10px] text-gray-500">
              Current value: <span className="font-mono text-gray-400">{referrerTarget.current}</span>
            </p>
          ) : (
            <p className="text-[10px] text-gray-500 italic">No referrer set yet for this investor.</p>
          )}
        </div>
      </AdminModal>

      {/* Weekly report 17-12-2026: exception rate modal */}
      <AdminModal
        isOpen={!!exceptionTarget}
        onClose={() => { if (!exceptionSaving) { setExceptionTarget(null); setExceptionDraft('') } }}
        title="Exception Rate"
        subtitle={exceptionTarget ? `Investor: ${exceptionTarget.name}` : ''}
        maxWidth="max-w-md"
        footer={
          <>
            <ModalButton onClick={() => { if (!exceptionSaving) { setExceptionTarget(null); setExceptionDraft('') } }}>Cancel</ModalButton>
            {exceptionTarget?.current ? (
              <ModalButton onClick={() => writeException(null)} disabled={exceptionSaving}>
                {exceptionSaving ? 'Working\u2026' : 'Clear Exception'}
              </ModalButton>
            ) : null}
            <ModalButton
              variant="primary"
              onClick={() => {
                const n = Number(exceptionDraft)
                if (!exceptionDraft.trim() || !Number.isFinite(n) || n < 0 || n > 100) {
                  showToast('Enter a percentage between 0 and 100', 'warning')
                  return
                }
                writeException(n)
              }}
              disabled={exceptionSaving || exceptionDraft.trim() === (exceptionTarget?.current || '')}
            >
              {exceptionSaving ? 'Saving\u2026' : 'Save Rate'}
            </ModalButton>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-xs text-gray-400">
            This percentage replaces the Referral Settings slab for this investor only — everyone
            else keeps following the slab table. Clear it to put them back on the slabs.
          </p>
          <div className="flex items-baseline gap-2">
            <input
              type="number"
              step="0.1"
              min="0"
              max="100"
              value={exceptionDraft}
              onChange={e => setExceptionDraft(e.target.value)}
              placeholder="e.g. 3.5"
              className="w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm text-white font-mono placeholder-gray-600 focus:outline-none focus:border-brand-red/40"
              autoFocus
            />
            <span className="text-sm text-gray-500">%</span>
          </div>
          {exceptionTarget?.current ? (
            <p className="text-[10px] text-gray-500">
              Current exception: <span className="font-mono text-gray-400">{exceptionTarget.current}%</span>
            </p>
          ) : (
            <p className="text-[10px] text-gray-500 italic">No exception set — the slab table applies.</p>
          )}
        </div>
      </AdminModal>
    </div>
  )
}

// ── Client List Tab ─────────────────────────────────────────────
function ClientListTab({
  clients,
  onViewClient,
  onDeleteClient,
  onResetPassword,
  onSetReferrer,
  onSetException,
  onEditGhlId,
  resolvingReset,
  showToast,
}: {
  clients: any[]
  onViewClient: (c: Client) => void
  onDeleteClient: (c: Client) => void
  onResetPassword: (c: Client) => void
  onSetReferrer: (c: any) => void
  onSetException: (c: any) => void
  onEditGhlId: (c: any) => void
  resolvingReset: boolean
  showToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void
}) {
  const columns: Column<Client>[] = [
    {
      key: 'name',
      label: 'Client',
      render: (row) => (
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-brand-red/30 to-purple-500/30 flex items-center justify-center text-xs font-bold text-white">
            {row.name.split(' ').map(n => n[0]).join('')}
          </div>
          <div>
            <p className="text-sm font-medium text-white">{row.name}</p>
            {/* Show the human GHL ID (clients.ghl_id) like the Investments
                table does — the row UUID is meaningless to the admin. Fall
                back to the UUID only if a row somehow has no GHL ID yet. */}
            <div className="flex items-center gap-1.5">
              <p className="text-[11px] text-gray-500 font-mono">{(row as any).ghlId || row.id}</p>
              <button onClick={(e) => { e.stopPropagation(); onEditGhlId(row) }} title="Edit GHL ID"
                className="p-0.5 rounded text-gray-600 hover:text-brand-red transition-colors">
                <Pencil className="w-3 h-3" />
              </button>
            </div>
            {/* Contact line + referrer, so admin can identify an investor
                without opening the profile drawer. */}
            <p className="text-[11px] text-gray-500 truncate max-w-[280px]">
              {[(row as any).email, (row as any).phone].filter(Boolean).join(' · ') || '—'}
            </p>
            {(() => {
              // referralCode = this investor's own code; referredBy = the code
              // that brought them in. Both matter to the referral team.
              const own = (row as any).referralCode || (row as any).referral_code
              const via = (row as any).referredBy || (row as any).referred_by
              if (!own && !via) return null
              return (
                <p className="text-[10px] text-gray-600">
                  {own ? (<>Ref: <span className="font-mono text-gray-500">{String(own)}</span></>) : null}
                  {own && via ? ' \u00b7 ' : ''}
                  {via ? (<>Via: <span className="font-mono text-gray-500">{String(via)}</span></>) : null}
                </p>
              )
            })()}
          </div>
        </div>
      ),
    },
    {
      key: 'kycStatus',
      label: 'KYC',
      render: (row) => <AdminBadge label={row.kycStatus.replace('-', ' ')} variant={getKYCBadgeVariant(row.kycStatus)} dot />,
    },
    {
      key: 'accountStatus',
      label: 'Account',
      render: (row) => <AdminBadge label={row.accountStatus} variant={getAccountBadgeVariant(row.accountStatus)} />,
    },
    {
      key: 'aum',
      label: 'AUM',
      render: (row) => <span className="text-white font-medium">{formatINR(row.aum)}</span>,
    },
    {
      key: 'riskProfile',
      label: 'Risk Profile',
      render: (row) => (
        <span className={`text-xs font-medium capitalize ${
          row.riskProfile === 'conservative' ? 'text-emerald-400' :
          row.riskProfile === 'moderate' ? 'text-blue-400' :
          row.riskProfile === 'aggressive' ? 'text-amber-400' : 'text-red-400'
        }`}>
          {row.riskProfile}
        </span>
      ),
    },
    {
      key: 'assignedRM',
      label: 'Relationship Manager',
      render: (row) => <span className="text-xs text-gray-400">{row.assignedRM}</span>,
    },
    {
      key: 'actions',
      label: '',
      sortable: false,
      width: '140px',
      render: (row) => {
        const ks = row.kycStatus as string
        const isApproved = ks === 'approved' || ks === 'verified'
        return (
          <div className="flex items-center gap-1">
            <button
              onClick={(e) => { e.stopPropagation(); onViewClient(row) }}
              className="p-1.5 rounded-lg hover:bg-white/[0.06] text-gray-500 hover:text-white transition-colors"
              title="View"
            >
              <Eye className="w-4 h-4" />
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); onResetPassword(row) }}
              disabled={resolvingReset}
              className="p-1.5 rounded-lg hover:bg-amber-500/10 text-gray-500 hover:text-amber-400 transition-colors disabled:opacity-50"
              title="Reset password"
            >
              <KeyRound className="w-4 h-4" />
            </button>
            {/* Investor Dashboard Correction #8: open this investor's own
                dashboard in a new tab. The dashboard verifies the admin role
                server-side before honouring ?as=. */}
            <button
              onClick={(e) => { e.stopPropagation(); window.open(`/dashboard?as=${row.id}`, '_blank', 'noopener') }}
              className="p-1.5 rounded-lg hover:bg-sky-500/10 text-gray-500 hover:text-sky-300 transition-colors"
              title="Open this investor's dashboard"
            >
              <ExternalLink className="w-4 h-4" />
            </button>
            {/* Pending Testing 30-04-2026 #5: quick Set Referrer
                action so admin doesn't need to open the full edit
                form just to back-fill a referral code. */}
            <button
              onClick={(e) => { e.stopPropagation(); onSetReferrer(row) }}
              className="p-1.5 rounded-lg hover:bg-purple-500/10 text-gray-500 hover:text-purple-300 transition-colors"
              title="Set / update referrer code"
            >
              <Link2 className="w-4 h-4" />
            </button>
            {/* 2026-05-15: Approved clients can now be sent to Trash too.
                The badge stays for at-a-glance status; the trash button
                routes to admin_trash_client (soft-delete, recoverable
                from the Trash tab) rather than the hard-delete purge. */}
            {isApproved && (
              <span
                className="px-2 py-1 rounded-lg text-[10px] font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20"
                title="KYC approved"
              >
                Approved
              </span>
            )}
            <button
              onClick={(e) => { e.stopPropagation(); onDeleteClient(row) }}
              className="p-1.5 rounded-lg hover:bg-red-500/10 text-gray-500 hover:text-red-400 transition-colors"
              title={isApproved ? 'Move approved client to Trash (recoverable)' : 'Move client to Trash (recoverable)'}
            >
              <Trash2 className="w-4 h-4" />
            </button>
            {/* Weekly report 17-12-2026: exception rate. Sits after delete per
                the spec and overrides the Referral Settings slab for this
                investor alone. */}
            <button
              onClick={(e) => { e.stopPropagation(); onSetException(row) }}
              className="p-1.5 rounded-lg hover:bg-amber-500/10 text-gray-500 hover:text-amber-300 transition-colors"
              title="Exception commission rate for this investor"
            >
              <span className="block w-4 h-4 text-[13px] font-bold leading-4 text-center">%</span>
            </button>
          </div>
        )
      },
    },
  ]

  return (
    <AdminGlass padding="p-4">
      <AdminDataTable<Client>
        columns={columns}
        data={clients}
        searchKeys={['name', 'email', 'phone', 'id', 'ghlId', 'pan', 'assignedRM']}
        searchPlaceholder="Search clients by name, ID, PAN..."
        onRowClick={onViewClient}
        exportable
        // Export with GHL ID, email and phone (they are not visible columns).
        // ' prefix keeps phone as text in Excel (leading 0 / +91 survive).
        exportColumns={[
          { label: 'GHL ID', value: (c) => partnerCode(c) },
          { label: 'Name', value: (c) => c.name },
          { label: 'Email', value: (c) => c.email || '' },
          { label: 'Phone', value: (c) => (c.phone ? `'${c.phone}` : '') },
          { label: 'PAN', value: (c) => c.pan || '' },
          { label: 'KYC Status', value: (c) => c.kycStatus || '' },
          { label: 'Account', value: (c) => c.accountStatus || '' },
          { label: 'AUM', value: (c) => c.aum ?? 0 },
          { label: 'Risk Profile', value: (c) => c.riskProfile || '' },
          { label: 'Relationship Manager', value: (c) => c.assignedRM || '' },
          { label: 'Joined', value: (c) => (c.joinDate ? formatDate(c.joinDate) : '') },
        ]}
        exportDateValue={(c) => (c as any).joinedAt || c.joinDate}
        exportFileName={`clients_${new Date().toISOString().slice(0, 10)}`}
        title="All Clients"
        emptyMessage="No clients found"
      />
    </AdminGlass>
  )
}

// ── KYC Queue Tab ───────────────────────────────────────────────
function KYCQueueTab({
  kycDocs,
  kycByClient,
  filter,
  setFilter,
  showToast,
  onRefresh,
  onDeleteKYC,
}: {
  kycDocs: any[]
  kycByClient: any[]
  filter: KYCStatus | 'all'
  setFilter: (f: KYCStatus | 'all') => void
  showToast: (msg: string, type?: 'success' | 'error' | 'info' | 'warning') => void
  onRefresh?: () => void
  onDeleteKYC: (row: { clientId: string; clientName: string; overallStatus: string }) => void
}) {
  const [previewDoc, setPreviewDoc] = useState<any | null>(null)
  const [selectedClientKYC, setSelectedClientKYC] = useState<any | null>(null)
  const [clientKYCDetails, setClientKYCDetails] = useState<any | null>(null)
  const [loadingDetails, setLoadingDetails] = useState(false)
  // KYC rejection modal — replaces window.prompt so the admin types a proper
  // manual reason that also renders in the investor dashboard banner.
  const [rejectTarget, setRejectTarget] = useState<{ clientId: string; clientName: string } | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [rejectSaving, setRejectSaving] = useState(false)
  // When ON, after recording the rejection we also call the full-purge
  // path (storage objects + every client-linked table + auth user). Off
  // by default so the existing "ask client to resubmit" flow still works.
  const [rejectAndPurge, setRejectAndPurge] = useState(false)
  const submitRejection = async () => {
    if (!rejectTarget) return
    const trimmed = rejectReason.trim()
    if (!trimmed) { showToast('Rejection reason is required', 'warning'); return }
    setRejectSaving(true)
    const ok = await rejectClientKYC(rejectTarget.clientId, 'admin', trimmed)
    if (!ok) {
      setRejectSaving(false)
      showToast('Rejection failed', 'error')
      return
    }
    if (rejectAndPurge) {
      const purge = await deleteClientSafe(rejectTarget.clientId, null)
      setRejectSaving(false)
      if (purge.ok) {
        showToast(`Client "${rejectTarget.clientName}" rejected and permanently removed`, 'success')
      } else {
        // The rejection itself succeeded — surface the purge error so the
        // admin knows the soft-rejection took effect but data wasn't wiped.
        showToast(`Rejected. Purge failed: ${purge.error || 'unknown error'}`, 'warning')
      }
      setRejectTarget(null); setRejectReason(''); setRejectAndPurge(false)
      setSelectedClientKYC(null); setClientKYCDetails(null)
      onRefresh?.()
      return
    }
    setRejectSaving(false)
    showToast(`KYC rejected for ${rejectTarget.clientName}`, 'success')
    setRejectTarget(null); setRejectReason(''); setRejectAndPurge(false)
    setSelectedClientKYC(null); setClientKYCDetails(null)
    onRefresh?.()
  }

  // View detailed KYC for a client
  const handleViewClient = async (clientGroup: any) => {
    setSelectedClientKYC(clientGroup)
    setLoadingDetails(true)
    const details = await fetchClientKYCDetails(clientGroup.clientId)
    setClientKYCDetails(details)
    setLoadingDetails(false)
  }

  // Filter consolidated client rows
  const filteredClients = useMemo(() => {
    if (filter === 'all') return kycByClient
    if (filter === 'pending') return kycByClient.filter(g => g.overallStatus === 'pending' || g.overallStatus === 'submitted')
    return kycByClient.filter(g => g.overallStatus === filter)
  }, [filter, kycByClient])

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: kycByClient.length }
    kycByClient.forEach(g => { counts[g.overallStatus] = (counts[g.overallStatus] || 0) + 1 })
    return counts
  }, [kycByClient])

  // Consolidated per-client columns (Bug #8 fix)
  const columns: Column<any>[] = [
    {
      key: 'clientName',
      label: 'Client',
      render: (row) => (
        <div>
          <p className="text-sm font-medium text-white">{row.clientName}</p>
          <p className="text-[11px] text-gray-500 font-mono">{row.clientId?.slice(0, 8)}</p>
        </div>
      ),
    },
    {
      key: 'docs',
      label: 'KYC Steps',
      render: (row) => {
        const steps = row.docs?.length || 0
        const approved = row.docs?.filter((d: any) => d.status === 'approved').length || 0
        return <span className="text-xs text-gray-400">{approved}/{steps} steps completed</span>
      },
    },
    {
      key: 'overallStatus',
      label: 'Status',
      render: (row) => {
        const variant = row.overallStatus === 'submitted' ? 'warning' as const : getKYCBadgeVariant(row.overallStatus)
        return (
          <div className="flex flex-col gap-1 min-w-0">
            <AdminBadge label={row.overallStatus} variant={variant} dot />
            {row.overallStatus === 'rejected' && row.kyc_rejection_reason && (
              <span
                className="text-[10px] text-red-400 max-w-[220px] truncate cursor-help"
                title={row.kyc_rejection_reason}
              >
                Reason: {row.kyc_rejection_reason}
              </span>
            )}
          </div>
        )
      },
    },
    {
      key: 'uploadDate',
      label: 'Submitted',
      render: (row) => {
        const latestDate = row.docs?.map((d: any) => d.uploadDate).filter(Boolean).sort().pop()
        return <span className="text-xs text-gray-400">{formatDate(latestDate)}</span>
      },
    },
    {
      key: 'actions',
      label: 'Actions',
      sortable: false,
      width: '220px',
      render: (row) => {
        const isApproved = row.overallStatus === 'approved' || row.overallStatus === 'verified'
        return (
          <div className="flex items-center gap-1">
            <button
              onClick={(e) => { e.stopPropagation(); handleViewClient(row) }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-gray-300 hover:text-white text-xs transition-colors"
              title="View Details"
            >
              <Eye className="w-3.5 h-3.5" /> View
            </button>
            {(row.overallStatus === 'submitted' || row.overallStatus === 'pending') && (
              <>
                <button
                  onClick={async (e) => {
                    e.stopPropagation()
                    const ok = await approveClientKYC(row.clientId, 'admin')
                    if (ok) { showToast(`KYC approved for ${row.clientName}`, 'success'); onRefresh?.() }
                    else showToast('Approval failed', 'error')
                  }}
                  className="p-1.5 rounded-lg hover:bg-emerald-500/10 text-gray-500 hover:text-emerald-400 transition-colors"
                  title="Approve All"
                >
                  <CheckCircle2 className="w-4 h-4" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    setRejectReason('')
                    setRejectTarget({ clientId: row.clientId, clientName: row.clientName })
                  }}
                  className="p-1.5 rounded-lg hover:bg-red-500/10 text-gray-500 hover:text-red-400 transition-colors"
                  title="Reject"
                >
                  <XCircle className="w-4 h-4" />
                </button>
              </>
            )}
            {isApproved ? (
              <span
                className="px-2 py-1 rounded-lg text-[10px] font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20"
                title="Approved KYC cannot be deleted"
              >
                Approved
              </span>
            ) : (
              <button
                onClick={(e) => { e.stopPropagation(); onDeleteKYC(row) }}
                className="p-1.5 rounded-lg hover:bg-red-500/10 text-gray-500 hover:text-red-400 transition-colors"
                title="Delete KYC"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        )
      },
    },
  ]

  const filters: { id: KYCStatus | 'all'; label: string }[] = [
    { id: 'all', label: `All (${statusCounts.all || 0})` },
    { id: 'pending', label: `Pending (${(statusCounts.pending || 0) + (statusCounts.submitted || 0)})` },
    { id: 'approved', label: `Approved (${statusCounts.approved || 0})` },
    { id: 'rejected', label: `Rejected (${statusCounts.rejected || 0})` },
  ]

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        {filters.map(f => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              filter === f.id
                ? 'bg-brand-red/20 text-white border-brand-red/30'
                : 'bg-white/[0.03] text-gray-500 border-white/[0.06] hover:bg-white/[0.06] hover:text-gray-300'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Consolidated client list — one row per client */}
      <AdminGlass padding="p-4">
        <AdminDataTable<any>
          columns={columns}
          data={filteredClients}
          searchKeys={['clientName']}
          searchPlaceholder="Search clients..."
          emptyMessage="No KYC submissions match the selected filter"
        />
      </AdminGlass>

      {/* Detailed KYC View Modal — opens when "View" is clicked */}
      {selectedClientKYC && (
        <AdminModal
          isOpen={true}
          onClose={() => { setSelectedClientKYC(null); setClientKYCDetails(null) }}
          title={`KYC Details — ${selectedClientKYC.clientName}`}
          maxWidth="max-w-4xl"
          footer={
            <>
              {(selectedClientKYC.overallStatus === 'submitted' || selectedClientKYC.overallStatus === 'pending') && (
                <>
                  <ModalButton variant="primary" onClick={async () => {
                    const ok = await approveClientKYC(selectedClientKYC.clientId, 'admin')
                    if (ok) { showToast('KYC approved', 'success'); onRefresh?.() }
                    else showToast('Approval failed', 'error')
                    setSelectedClientKYC(null); setClientKYCDetails(null)
                  }}>Approve All</ModalButton>
                  <ModalButton variant="danger" onClick={() => {
                    setRejectReason('')
                    setRejectTarget({ clientId: selectedClientKYC.clientId, clientName: selectedClientKYC.clientName })
                  }}>Reject</ModalButton>
                </>
              )}
              <ModalButton onClick={() => { setSelectedClientKYC(null); setClientKYCDetails(null) }}>Close</ModalButton>
            </>
          }
        >
          {loadingDetails ? (
            <div className="text-center py-12 text-gray-400"><Clock className="w-8 h-8 mx-auto mb-2 animate-spin" /> Loading KYC details...</div>
          ) : clientKYCDetails ? (
            <div className="space-y-4 max-h-[70vh] overflow-y-auto">
              {/* Rejection banner — bug 2026-04-18 */}
              {selectedClientKYC?.kyc_rejection_reason && (
                <div className="border border-red-500/30 rounded-xl p-4 bg-red-500/5">
                  <div className="flex items-start gap-3">
                    <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-red-400 mb-1">
                        Rejected{selectedClientKYC.kyc_rejected_at ? ` · ${formatDate(selectedClientKYC.kyc_rejected_at)}` : ''}
                      </p>
                      <p className="text-sm text-gray-200 whitespace-pre-wrap">{selectedClientKYC.kyc_rejection_reason}</p>
                    </div>
                  </div>
                </div>
              )}
              {/* Basic Details */}
              {clientKYCDetails.basic && (
                <div className="border border-white/[0.08] rounded-xl p-4 bg-black/20">
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="text-sm font-semibold text-white">Basic Details</h4>
                    <AdminBadge label={clientKYCDetails.basic.status || 'pending'} variant={clientKYCDetails.basic.status === 'submitted' ? 'warning' : getKYCBadgeVariant(clientKYCDetails.basic.status)} dot />
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs">
                    <div><span className="text-gray-500">Name:</span> <span className="text-white ml-1">{clientKYCDetails.basic.investor_name}</span></div>
                    <div><span className="text-gray-500">Phone:</span> <span className="text-white ml-1">{clientKYCDetails.basic.phone}</span></div>
                    <div><span className="text-gray-500">Email:</span> <span className="text-white ml-1">{clientKYCDetails.basic.email}</span></div>
                    <div><span className="text-gray-500">Gender:</span> <span className="text-white ml-1">{clientKYCDetails.basic.gender}</span></div>
                    <div><span className="text-gray-500">Type:</span> <span className="text-white ml-1">{clientKYCDetails.basic.investor_type}</span></div>
                    <div><span className="text-gray-500">Resident:</span> <span className="text-white ml-1">{clientKYCDetails.basic.resident_type}</span></div>
                  </div>
                </div>
              )}
              {/* Identity Details */}
              {clientKYCDetails.identity && (
                <div className="border border-white/[0.08] rounded-xl p-4 bg-black/20">
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="text-sm font-semibold text-white">Identity Details</h4>
                    <AdminBadge label={clientKYCDetails.identity.status || 'pending'} variant={clientKYCDetails.identity.status === 'submitted' ? 'warning' : getKYCBadgeVariant(clientKYCDetails.identity.status)} dot />
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs">
                    <div><span className="text-gray-500">PAN:</span> <span className="text-white ml-1">{clientKYCDetails.identity.pan_number || '-'}</span></div>
                    <div><span className="text-gray-500">Aadhaar:</span> <span className="text-white ml-1">{clientKYCDetails.identity.aadhar_number || '-'}</span></div>
                    <div><span className="text-gray-500">Name:</span> <span className="text-white ml-1">{clientKYCDetails.identity.name_on_document}</span></div>
                    <div><span className="text-gray-500">Father:</span> <span className="text-white ml-1">{clientKYCDetails.identity.father_name}</span></div>
                    <div><span className="text-gray-500">DOB:</span> <span className="text-white ml-1">{clientKYCDetails.identity.dob}</span></div>
                    <div><span className="text-gray-500">City:</span> <span className="text-white ml-1">{clientKYCDetails.identity.city}</span></div>
                    <div><span className="text-gray-500">State:</span> <span className="text-white ml-1">{clientKYCDetails.identity.state}</span></div>
                    <div><span className="text-gray-500">Pincode:</span> <span className="text-white ml-1">{clientKYCDetails.identity.pincode}</span></div>
                    <div className="col-span-2"><span className="text-gray-500">Address:</span> <span className="text-white ml-1">{clientKYCDetails.identity.address}</span></div>
                  </div>
                  <div className="flex gap-3 mt-3">
                    {clientKYCDetails.identity.aadhar_doc_url && <a href={clientKYCDetails.identity.aadhar_doc_url} target="_blank" rel="noopener noreferrer" className="text-xs text-brand-red hover:underline inline-flex items-center gap-1"><Eye className="w-3 h-3" /> Aadhaar Doc</a>}
                    {clientKYCDetails.identity.pan_doc_url && <a href={clientKYCDetails.identity.pan_doc_url} target="_blank" rel="noopener noreferrer" className="text-xs text-brand-red hover:underline inline-flex items-center gap-1"><Eye className="w-3 h-3" /> PAN Doc</a>}
                    {clientKYCDetails.identity.passport_doc_url && <a href={clientKYCDetails.identity.passport_doc_url} target="_blank" rel="noopener noreferrer" className="text-xs text-brand-red hover:underline inline-flex items-center gap-1"><Eye className="w-3 h-3" /> Passport Doc</a>}
                  </div>
                </div>
              )}
              {/* Bank Details */}
              {clientKYCDetails.bank && (
                <div className="border border-white/[0.08] rounded-xl p-4 bg-black/20">
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="text-sm font-semibold text-white">Bank Details</h4>
                    <AdminBadge label={clientKYCDetails.bank.status || 'pending'} variant={clientKYCDetails.bank.status === 'submitted' ? 'warning' : getKYCBadgeVariant(clientKYCDetails.bank.status)} dot />
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-2 text-xs">
                    <div><span className="text-gray-500">Holder:</span> <span className="text-white ml-1">{clientKYCDetails.bank.account_holder_name}</span></div>
                    <div><span className="text-gray-500">Bank:</span> <span className="text-white ml-1">{clientKYCDetails.bank.bank_name}</span></div>
                    <div><span className="text-gray-500">A/C No:</span> <span className="text-white ml-1">{clientKYCDetails.bank.account_number}</span></div>
                    <div><span className="text-gray-500">Type:</span> <span className="text-white ml-1">{clientKYCDetails.bank.account_type}</span></div>
                    <div><span className="text-gray-500">IFSC:</span> <span className="text-white ml-1">{clientKYCDetails.bank.ifsc_code || '-'}</span></div>
                    <div><span className="text-gray-500">Branch:</span> <span className="text-white ml-1">{clientKYCDetails.bank.branch_name || '-'}</span></div>
                  </div>
                  {clientKYCDetails.bank.bank_doc_url && <a href={clientKYCDetails.bank.bank_doc_url} target="_blank" rel="noopener noreferrer" className="text-xs text-brand-red hover:underline inline-flex items-center gap-1 mt-3"><Eye className="w-3 h-3" /> Bank Proof</a>}
                </div>
              )}
              {/* Demat Details */}
              {clientKYCDetails.demat && (
                <div className="border border-white/[0.08] rounded-xl p-4 bg-black/20">
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="text-sm font-semibold text-white">Demat Account</h4>
                    <AdminBadge label={clientKYCDetails.demat.status || 'pending'} variant={clientKYCDetails.demat.status === 'skipped' ? 'info' : clientKYCDetails.demat.status === 'submitted' ? 'warning' : getKYCBadgeVariant(clientKYCDetails.demat.status)} dot />
                  </div>
                  <div className="text-xs">
                    {clientKYCDetails.demat.skipped ? <span className="text-gray-400">Skipped — No demat account</span> :
                      <div><span className="text-gray-500">Demat No:</span> <span className="text-white ml-1">{clientKYCDetails.demat.demat_account_number}</span></div>}
                  </div>
                  {clientKYCDetails.demat.demat_doc_url && <a href={clientKYCDetails.demat.demat_doc_url} target="_blank" rel="noopener noreferrer" className="text-xs text-brand-red hover:underline inline-flex items-center gap-1 mt-2"><Eye className="w-3 h-3" /> Demat Statement</a>}
                </div>
              )}
              {/* Nominees */}
              {clientKYCDetails.nominees && clientKYCDetails.nominees.length > 0 && (
                <div className="border border-white/[0.08] rounded-xl p-4 bg-black/20">
                  <h4 className="text-sm font-semibold text-white mb-3">Nominees ({clientKYCDetails.nominees.length})</h4>
                  <div className="space-y-2">
                    {clientKYCDetails.nominees.map((n: any, i: number) => (
                      <div key={n.id || i} className="border-b border-white/5 pb-2 last:border-0">
                        <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
                          <div><span className="text-gray-500">Name:</span> <span className="text-white ml-1">{n.name}</span></div>
                          <div><span className="text-gray-500">DOB:</span> <span className="text-white ml-1">{n.dob || '-'}</span></div>
                          <div><span className="text-gray-500">Phone:</span> <span className="text-white ml-1">{n.phone || '-'}</span></div>
                          <div><span className="text-gray-500">Relation:</span> <span className="text-white ml-1">{n.relationship}</span></div>
                          <div><span className="text-gray-500">Share:</span> <span className="text-white ml-1">{n.percentage}%</span></div>
                        </div>
                        <div className="mt-1.5 text-xs">
                          <span className="text-gray-500">Proof:</span>{' '}
                          {n.proof_url ? (
                            <a href={n.proof_url} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:text-blue-300 underline">
                              View document
                            </a>
                          ) : (
                            <span className="text-gray-600 italic ml-1">Not uploaded</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="text-center py-8 text-gray-400">No KYC data found</div>
          )}
        </AdminModal>
      )}

      {/* Old preview modal removed — replaced by consolidated per-client detail view above */}

      {/* KYC Rejection Modal — manual reason required.
          Bug 2026-04-18: replaces window.prompt so the admin types a proper
          reason that persists to clients.kyc_rejection_reason and renders
          in both the admin KYC row and the investor dashboard banner. */}
      {rejectTarget && (
        <AdminModal
          isOpen={!!rejectTarget}
          onClose={() => { if (!rejectSaving) { setRejectTarget(null); setRejectReason(''); setRejectAndPurge(false) } }}
          title={rejectAndPurge ? 'Disapprove & Permanently Remove' : 'Reject KYC'}
          subtitle={rejectTarget.clientName}
          maxWidth="max-w-lg"
          footer={
            <>
              <ModalButton onClick={() => { setRejectTarget(null); setRejectReason(''); setRejectAndPurge(false) }} disabled={rejectSaving}>Cancel</ModalButton>
              <ModalButton variant="danger" onClick={submitRejection} disabled={rejectSaving || !rejectReason.trim()}>
                {rejectSaving
                  ? (rejectAndPurge ? 'Disapproving & purging…' : 'Rejecting…')
                  : (rejectAndPurge ? 'Disapprove & Remove' : 'Reject KYC')}
              </ModalButton>
            </>
          }
        >
          <div className="space-y-3">
            <p className="text-xs text-gray-400">
              The reason is saved on the client record and shown to the investor on their dashboard and in their notification. Be specific so they know exactly what to fix.
            </p>
            <label className="block text-[11px] font-medium uppercase tracking-wide text-gray-500">Rejection reason <span className="text-red-400">*</span></label>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              rows={4}
              autoFocus
              placeholder="e.g. PAN card image is blurred — please upload a clearer scan. Also bank statement is older than 3 months."
              className="w-full px-3 py-2.5 text-sm text-gray-200 rounded-lg bg-white/[0.04] border border-white/[0.08] focus:outline-none focus:border-red-500/50"
            />
            <p className="text-[11px] text-gray-500">{rejectReason.trim().length} / 500 characters</p>

            {/* Optional: full-purge after rejection */}
            <div className="pt-2 border-t border-white/[0.06]">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rejectAndPurge}
                  onChange={(e) => setRejectAndPurge(e.target.checked)}
                  disabled={rejectSaving}
                  className="mt-0.5 rounded border-gray-600 bg-white/[0.04] text-red-500 focus:ring-red-500/40"
                />
                <span className="text-xs text-gray-300">
                  <span className="font-medium text-red-300">Also permanently remove this client</span>
                  <span className="block text-[11px] text-gray-500 mt-0.5">
                    Wipes all KYC documents, investment docs, profile, account record, and the auth login from every repository — cannot be undone. Use only when the application is genuinely invalid (fake / fraudulent / duplicate). Approved KYC and credited investments still block this.
                  </span>
                </span>
              </label>
            </div>
          </div>
        </AdminModal>
      )}
    </div>
  )
}

// ── Client Analytics Tab ────────────────────────────────────────
function ClientAnalyticsTab({ clients: _clients }: { clients: any[] }) {
  // Intentionally parked: a proper breakdown (risk profile, status,
  // AUM cohorts, retention) needs backing queries + charts that the
  // product team hasn't signed off yet. Show a clear Coming Soon state
  // instead of an inconsistent half-implementation.
  return (
    <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
      <div className="w-16 h-16 rounded-2xl bg-brand-red/10 border border-brand-red/20 flex items-center justify-center mb-5">
        <PieChart className="w-8 h-8 text-brand-red" />
      </div>
      <h3 className="text-xl font-bold text-white mb-2">Client Analytics — Coming Soon</h3>
      <p className="text-sm text-gray-400 max-w-md">
        Risk-profile breakdown, KYC status mix, AUM cohorts and retention insights
        will land here in the next release.
      </p>
    </div>
  )
}

// ── Client Profile Modal Content ────────────────────────────────
function ClientProfileContent({ client, activeRMs, onAssignRM, onAddKYC, addingKYC }: { client: Client; activeRMs: ActiveRM[]; onAssignRM: (clientId: string, rmStaffId: string) => void; onAddKYC?: (client: Client) => void; addingKYC?: boolean }) {
  const returns = client.investedAmount > 0
    ? ((client.currentValue - client.investedAmount) / client.investedAmount * 100).toFixed(1)
    : '0'

  // KYC status handling (per product spec):
  // - 'pending'     → Not started. Show "Add KYC" button.
  // - 'submitted' / 'under-review' → Show "KYC Submitted" badge, no action.
  // - 'approved' / 'verified-ish' → Show "KYC Completed" badge.
  // - 'rejected'    → Existing reject flow handles it; no "Add KYC" here
  //                   to avoid creating a duplicate entry (business rule:
  //                   "Once KYC is submitted, prevent duplicate creation").
  const kycNotStarted = client.kycStatus === 'pending'
  const kycInReview = client.kycStatus === 'submitted' || client.kycStatus === 'under-review'
  const kycCompleted = client.kycStatus === 'approved'

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <div className="w-14 h-14 rounded-full bg-gradient-to-br from-brand-red/40 to-purple-500/40 flex items-center justify-center text-lg font-bold text-white">
          {client.name.split(' ').map(n => n[0]).join('')}
        </div>
        <div className="flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <AdminBadge
              label={kycNotStarted ? 'KYC not started' : kycInReview ? 'KYC Submitted' : kycCompleted ? 'KYC Completed' : client.kycStatus.replace('-', ' ')}
              variant={getKYCBadgeVariant(client.kycStatus)}
              dot
            />
            <AdminBadge label={client.accountStatus} variant={getAccountBadgeVariant(client.accountStatus)} />
            <AdminBadge label={client.riskProfile} variant={
              client.riskProfile === 'conservative' ? 'success' :
              client.riskProfile === 'moderate' ? 'info' :
              client.riskProfile === 'aggressive' ? 'warning' : 'error'
            } />
          </div>
        </div>
        {/* Manage KYC — Testing Report 2 (2026-04-25 #1):
            admin must always be able to update KYC details + documents
            even after the investor has submitted or been approved.
            The wizard pre-loads existing values so the admin can amend
            specific fields without restarting the flow. */}
        {onAddKYC && (
          <button
            type="button"
            onClick={() => onAddKYC(client)}
            disabled={addingKYC}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-brand-red/20 border border-brand-red/30 text-white hover:bg-brand-red/30 disabled:opacity-50 whitespace-nowrap"
            title={kycNotStarted ? 'Start KYC for this client' : 'Edit existing KYC details / documents'}
          >
            <ShieldCheck className="w-4 h-4" />
            {addingKYC
              ? 'Opening…'
              : kycNotStarted ? 'Add KYC' : kycCompleted ? 'Edit KYC' : 'Update KYC'}
          </button>
        )}
      </div>

      {/* Contact Info — Investor Contact Corrections 2026-05-14:
          shows primary email/phone plus a "+N more" pill when the investor
          has added additional contacts via Edit Profile. Expanding the pill
          reveals the full list inline. Empty values fall back to a clear
          "Not on file" hint so admins can act instead of seeing a blank box. */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.04]">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-gray-500 shrink-0" />
            <span className={`text-xs truncate ${client.email ? 'text-gray-300' : 'text-gray-600 italic'}`}>
              {client.email || 'Not on file'}
            </span>
            {(client.additionalEmails && client.additionalEmails.length > 0) && (
              <span className="ml-auto inline-flex items-center text-[10px] font-semibold text-brand-red bg-brand-red/10 border border-brand-red/20 rounded-full px-2 py-0.5">
                +{client.additionalEmails.length} more
              </span>
            )}
          </div>
          {(client.additionalEmails && client.additionalEmails.length > 0) && (
            <ul className="mt-2 space-y-1">
              {client.additionalEmails.map((e, i) => (
                <li key={i} className="text-[11px] text-gray-400 pl-6 truncate">{e}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.04]">
          <div className="flex items-center gap-2">
            <Phone className="w-4 h-4 text-gray-500 shrink-0" />
            <span className={`text-xs ${client.phone ? 'text-gray-300' : 'text-gray-600 italic'}`}>
              {client.phone || 'Not on file'}
            </span>
            {(client.additionalPhones && client.additionalPhones.length > 0) && (
              <span className="ml-auto inline-flex items-center text-[10px] font-semibold text-brand-red bg-brand-red/10 border border-brand-red/20 rounded-full px-2 py-0.5">
                +{client.additionalPhones.length} more
              </span>
            )}
          </div>
          {(client.additionalPhones && client.additionalPhones.length > 0) && (
            <ul className="mt-2 space-y-1">
              {client.additionalPhones.map((p, i) => (
                <li key={i} className="text-[11px] text-gray-400 pl-6">{p}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex items-center gap-2 p-3 rounded-xl bg-white/[0.03] border border-white/[0.04]">
          <FileText className="w-4 h-4 text-gray-500" />
          <span className="text-xs text-gray-300">PAN: {client.pan}</span>
        </div>
      </div>

      {/* Financial Summary */}
      <div>
        <h4 className="text-xs text-gray-500 uppercase tracking-wider font-medium mb-3">Financial Summary</h4>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: 'Total AUM', value: formatINR(client.aum), color: 'text-white' },
            { label: 'Invested', value: formatINR(client.investedAmount), color: 'text-gray-300' },
            { label: 'Current Value', value: formatINR(client.currentValue), color: 'text-white' },
            { label: 'Returns', value: `${Number(returns) >= 0 ? '+' : ''}${returns}%`, color: Number(returns) >= 0 ? 'text-emerald-400' : 'text-red-400' },
          ].map(item => (
            <div key={item.label} className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.04]">
              <p className="text-[11px] text-gray-500 uppercase tracking-wider">{item.label}</p>
              <p className={`text-lg font-bold mt-1 ${item.color}`}>{item.value}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Details */}
      <div className="grid grid-cols-2 gap-4 text-xs">
        <div className="col-span-2">
          <span className="text-gray-500">Relationship Manager</span>
          <p className="text-gray-300 mt-0.5 mb-1.5">{client.assignedRM || 'Not assigned'}</p>
          <select
            className="w-full bg-white/[0.04] border border-white/[0.08] rounded-lg px-2.5 py-1.5 text-xs text-gray-300 focus:outline-none focus:border-brand-red/40"
            value=""
            onChange={(e) => {
              if (e.target.value && client.id) {
                onAssignRM(client.id, e.target.value)
                // Reset to placeholder so the same row can be reassigned again
                e.target.value = ''
              }
            }}
          >
            <option value="" className="bg-neutral-900">— Reassign RM —</option>
            {activeRMs.length === 0 && (
              <option value="" disabled className="bg-neutral-900">No active RMs — add one in People & HR</option>
            )}
            {activeRMs.map((rm: ActiveRM) => (
              <option key={rm.staff_id} value={rm.staff_id} className="bg-neutral-900">
                {rm.full_name} — {rm.designation} ({rm.client_count} clients)
              </option>
            ))}
          </select>
          <p className="text-[10px] text-gray-600 mt-1">
            Need a new staff member?{' '}
            <a
              href="/admin/employees"
              className="text-blue-400 hover:text-blue-300 underline"
              onClick={(e) => { e.preventDefault(); window.location.href = '/admin/employees' }}
            >
              Add Employee in People &amp; HR →
            </a>
          </p>
        </div>
        <div>
          <span className="text-gray-500">Joined</span>
          <p className="text-gray-300 mt-0.5">{formatDate(client.joinDate)}</p>
        </div>
        <div>
          <span className="text-gray-500">Last Active</span>
          <p className="text-gray-300 mt-0.5">{formatDate(client.lastActive)}</p>
        </div>
        <div>
          <span className="text-gray-500">Risk Profile</span>
          <p className="text-gray-300 mt-0.5 capitalize">{client.riskProfile}</p>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────
// TrashedClientsTab — recovery/permanent-delete view for soft-deleted
// clients (2026-05-15 Admin Command Center).
// ─────────────────────────────────────────────────────────────────
function TrashedClientsTab({
  trashed,
  onRestore,
  onPermanentDelete,
}: {
  trashed: any[]
  onRestore: (c: any) => void
  onPermanentDelete: (c: any) => void
}) {
  if (!trashed || trashed.length === 0) {
    return (
      <AdminGlass>
        <AdminEmptyState
          icon={Trash2}
          title="Trash is empty"
          description="Deleted clients land here and can be restored within 30 days. Permanent delete only happens when an admin explicitly purges from this tab."
        />
      </AdminGlass>
    )
  }
  return (
    <AdminGlass>
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-base font-semibold text-white">Trashed Clients</h2>
          <p className="text-xs text-gray-500 mt-0.5">{trashed.length} client{trashed.length === 1 ? '' : 's'} pending restore or permanent delete</p>
        </div>
      </div>
      <div className="space-y-2">
        {trashed.map((c: any) => {
          // 2026-05-16: fetchClients() returns the mapped shape (name/email/phone),
          // not raw DB columns. Previously this list read c.full_name and the
          // trashed-at metadata which were never present in the mapped output,
          // so each row showed "Unknown" with no trashed date. Fall back to
          // raw columns too in case the shape changes again.
          const displayName = c.name || c.full_name || 'Unknown'
          const initials = String(c.name || c.full_name || c.email || '?')
            .split(' ').map((n: string) => n[0]).slice(0, 2).join('')
          return (
          <div key={c.id} className="flex items-center gap-3 p-3 rounded-xl bg-white/[0.02] border border-white/[0.06] hover:bg-white/[0.03] transition-colors">
            <div className="w-9 h-9 rounded-full bg-amber-500/15 flex items-center justify-center text-amber-300 text-xs font-bold flex-shrink-0">
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-white truncate">{displayName}</p>
              <p className="text-[11px] text-gray-500 truncate">
                {c.email || c.phone || '—'}
                {c.deleted_reason && <span className="ml-2 text-gray-600">· {c.deleted_reason}</span>}
              </p>
              {c.deleted_at && (
                <p className="text-[10px] text-amber-400 mt-0.5">
                  Trashed {formatDate(c.deleted_at)}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                onClick={() => onRestore(c)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20 transition-colors"
                title="Restore client"
              >
                <RotateCcw className="w-3 h-3" />
                Restore
              </button>
              <button
                onClick={() => onPermanentDelete(c)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-red-300 bg-red-500/10 border border-red-500/30 hover:bg-red-500/20 transition-colors"
                title="Permanently delete (cannot be undone)"
              >
                <ArchiveX className="w-3 h-3" />
                Purge
              </button>
            </div>
          </div>
          )
        })}
      </div>
    </AdminGlass>
  )
}
