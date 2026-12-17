import { supabase, isSupabaseConfigured } from './client'

/**
 * Commission is paid on up to three legs of a referral chain:
 *
 *   investor -> the CP/CPL who brought them in      : direct
 *            -> the CPL above that partner, if any  : parentCpl
 *            -> the MCP at the top of the chain     : mcp
 *
 * Until 2026-12 every screen carried its own numbers - the admin partner tabs
 * said 3%/4% on a 5 Cr slab with 0.5% for an MCP, while the investor dashboard
 * said 4.5% and 3.5% - so the same referral was worth different amounts
 * depending on who was looking at it. The rates live in site_settings now and
 * every screen reads them from here.
 */
export interface CommissionRates {
  /** Paid to the partner who brought the investor in. */
  direct: number
  /** Paid to the channel partner standing above that partner. */
  parentCpl: number
  /** Paid to the master channel partner at the top of the chain. */
  mcp: number
  /** Deducted from each commission before payout. */
  tds: number
}

export const DEFAULT_COMMISSION_RATES: CommissionRates = {
  direct: 3,
  parentCpl: 0.5,
  mcp: 1,
  tds: 2,
}

const KEYS: Record<keyof CommissionRates, string> = {
  direct: 'commission_direct_rate',
  parentCpl: 'commission_parent_cpl_rate',
  mcp: 'commission_mcp_rate',
  tds: 'commission_tds_rate',
}

const LABELS: Record<keyof CommissionRates, string> = {
  direct: 'Direct referrer commission %',
  parentCpl: 'Parent channel partner override %',
  mcp: 'Master channel partner override %',
  tds: 'TDS deducted from commission %',
}

/**
 * A blank, missing or out-of-range setting must never silently zero somebody's
 * payout, so anything that does not read as a percentage falls back to the
 * shipped default rather than to 0.
 */
const toRate = (raw: unknown, fallback: number): number => {
  const n = Number(String(raw ?? '').trim())
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : fallback
}

export async function fetchCommissionRates(client?: any): Promise<CommissionRates> {
  if (!isSupabaseConfigured()) return { ...DEFAULT_COMMISSION_RATES }
  try {
    const sb = (client || supabase) as any
    const { data } = await sb
      .from('site_settings')
      .select('key, value')
      .in('key', Object.values(KEYS))
    if (!Array.isArray(data)) return { ...DEFAULT_COMMISSION_RATES }
    const byKey = Object.fromEntries(data.map((r: any) => [r.key, r.value]))
    return {
      direct: toRate(byKey[KEYS.direct], DEFAULT_COMMISSION_RATES.direct),
      parentCpl: toRate(byKey[KEYS.parentCpl], DEFAULT_COMMISSION_RATES.parentCpl),
      mcp: toRate(byKey[KEYS.mcp], DEFAULT_COMMISSION_RATES.mcp),
      tds: toRate(byKey[KEYS.tds], DEFAULT_COMMISSION_RATES.tds),
    }
  } catch {
    return { ...DEFAULT_COMMISSION_RATES }
  }
}

export async function saveCommissionRates(rates: CommissionRates): Promise<boolean> {
  if (!isSupabaseConfigured()) return false
  try {
    const sb = supabase as any
    const { data: { user } } = await sb.auth.getUser()
    const now = new Date().toISOString()
    const rows = (Object.keys(KEYS) as (keyof CommissionRates)[]).map(k => ({
      key: KEYS[k],
      value: String(rates[k]),
      category: 'commission',
      label: LABELS[k],
      updated_by: user?.id || null,
      updated_at: now,
    }))
    const { error } = await sb.from('site_settings').upsert(rows, { onConflict: 'key' })
    return !error
  } catch {
    return false
  }
}
