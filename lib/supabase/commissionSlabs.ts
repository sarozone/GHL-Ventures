import { supabase, isSupabaseConfigured } from './client'

/* ================================================================
   COMMISSION SLABS — role based referral percentages
   ----------------------------------------------------------------
   Replaces the earlier flat global rate. A slab is picked from the
   referrer's total for the selected month, not their lifetime, and a
   per-client override on clients.commission_override_pct wins over
   the slab table when it is set.
   ================================================================ */

export type SlabRole = 'general_investor' | 'channel_partner' | 'master_channel_partner'

export interface CommissionSlab {
  id?: string
  role: SlabRole
  amount_from: number
  amount_to: number | null
  percentage: number
  sort_order: number
}

export interface TrailingSetting {
  role: SlabRole
  percentage: number
  due_month: number
}

export const SLAB_ROLES: { id: SlabRole; label: string }[] = [
  { id: 'general_investor', label: 'General Investor' },
  { id: 'channel_partner', label: 'Channel Partner' },
  { id: 'master_channel_partner', label: 'Master Channel Partner' },
]

const num = (v: any, fallback = 0): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

export async function fetchSlabs(): Promise<CommissionSlab[]> {
  if (!isSupabaseConfigured()) return []
  try {
    const sb = supabase as any
    const { data } = await sb
      .from('commission_slabs')
      .select('*')
      .order('role', { ascending: true })
      .order('amount_from', { ascending: true })
    return ((data as any[]) || []).map(r => ({
      id: r.id,
      role: r.role as SlabRole,
      amount_from: num(r.amount_from),
      amount_to: r.amount_to === null || r.amount_to === undefined ? null : num(r.amount_to),
      percentage: num(r.percentage),
      sort_order: num(r.sort_order),
    }))
  } catch {
    return []
  }
}

/** Returns a human readable problem, or null when the rows are sound. */
export function validateSlabs(rows: CommissionSlab[]): string | null {
  if (rows.length === 0) return null
  const sorted = [...rows].sort((a, b) => a.amount_from - b.amount_from)
  let openEnded = 0
  for (const r of sorted) {
    if (!(r.percentage >= 0 && r.percentage <= 100)) return 'Percentage must be between 0 and 100'
    if (r.amount_from < 0) return 'From amount cannot be negative'
    if (r.amount_to === null) { openEnded += 1; continue }
    if (r.amount_to < r.amount_from) return 'To amount must be higher than From amount'
  }
  if (openEnded > 1) return 'Only one slab can be left open ended (blank To)'
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]
    const cur = sorted[i]
    if (prev.amount_to === null) return 'The open ended slab has to be the last one'
    if (cur.amount_from <= prev.amount_to) return 'Two slabs overlap — check the From and To amounts'
    if (cur.amount_from > prev.amount_to + 1) return 'There is a gap between two slabs'
  }
  return null
}

export async function saveSlabs(
  role: SlabRole,
  rows: CommissionSlab[],
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured()) return { ok: false, error: 'Service unavailable' }
  const problem = validateSlabs(rows)
  if (problem) return { ok: false, error: problem }
  try {
    const sb = supabase as any
    const { error: delErr } = await sb.from('commission_slabs').delete().eq('role', role)
    if (delErr) return { ok: false, error: delErr.message }
    if (rows.length === 0) return { ok: true }
    const payload = [...rows]
      .sort((a, b) => a.amount_from - b.amount_from)
      .map((r, i) => ({
        role,
        amount_from: r.amount_from,
        amount_to: r.amount_to,
        percentage: r.percentage,
        sort_order: i + 1,
      }))
    const { error } = await sb.from('commission_slabs').insert(payload)
    if (error) return { ok: false, error: error.message }
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Save failed' }
  }
}

/** The percentage for one role at a given amount. 0 when nothing matches. */
export function rateFor(slabs: CommissionSlab[], role: SlabRole, amount: number): number {
  const list = slabs
    .filter(s => s.role === role)
    .sort((a, b) => a.amount_from - b.amount_from)
  for (const s of list) {
    const hi = s.amount_to === null ? Number.POSITIVE_INFINITY : s.amount_to
    if (amount >= s.amount_from && amount <= hi) return s.percentage
  }
  return 0
}

/** Per-client exception wins over the slab table when it is set. */
export function effectiveRate(
  slabs: CommissionSlab[],
  role: SlabRole,
  amount: number,
  overridePct?: number | null,
): number {
  if (overridePct !== null && overridePct !== undefined && Number.isFinite(Number(overridePct))) {
    return Number(overridePct)
  }
  return rateFor(slabs, role, amount)
}

export async function fetchTrailingSettings(): Promise<TrailingSetting[]> {
  if (!isSupabaseConfigured()) return []
  try {
    const sb = supabase as any
    const { data } = await sb.from('trailing_income_settings').select('*')
    const byRole = new Map<string, TrailingSetting>()
    for (const r of ((data as any[]) || [])) {
      byRole.set(r.role, {
        role: r.role as SlabRole,
        percentage: num(r.percentage),
        due_month: num(r.due_month, 12),
      })
    }
    return SLAB_ROLES.map(r => byRole.get(r.id) || { role: r.id, percentage: 0, due_month: 12 })
  } catch {
    return SLAB_ROLES.map(r => ({ role: r.id, percentage: 0, due_month: 12 }))
  }
}

export async function saveTrailingSettings(
  rows: TrailingSetting[],
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured()) return { ok: false, error: 'Service unavailable' }
  for (const r of rows) {
    if (!(r.percentage >= 0 && r.percentage <= 100)) return { ok: false, error: 'Percentage must be between 0 and 100' }
    if (!(r.due_month >= 1 && r.due_month <= 120)) return { ok: false, error: 'Due month must be between 1 and 120' }
  }
  try {
    const sb = supabase as any
    const { error } = await sb
      .from('trailing_income_settings')
      .upsert(
        rows.map(r => ({
          role: r.role,
          percentage: r.percentage,
          due_month: r.due_month,
          updated_at: new Date().toISOString(),
        })),
        { onConflict: 'role' },
      )
    if (error) return { ok: false, error: error.message }
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Save failed' }
  }
}
