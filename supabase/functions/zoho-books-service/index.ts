// zoho-books-service/index.ts
// Edge Function: Secure proxy to Zoho Books API (default India .in DC)
// Designed for MINIMUM Zoho API calls:
//   - Caches OAuth access token in memory (~55 min warm reuse)
//   - Syncs customers/items/taxes into Supabase billing_zoho_catalog_cache on explicit trigger only
//   - Creates invoices strictly in DRAFT status (never sent) with idempotency protection
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const LEVEL_RANK: Record<string, number> = {
  none: 0,
  viewer: 1,
  contributor: 2,
  editor: 3,
  admin: 4,
};

const MAX_PAGES_PER_CATALOG = 10;
const ALLOWED_ZOHO_DCS = new Set(["in", "com", "eu", "com.au", "jp", "ca", "sa"]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Warm-start in-memory cache + in-flight lock for short-lived Zoho OAuth access token
let cachedAccessToken: string | null = null;
let cachedTokenExpiry = 0;
let tokenRefreshInFlight: Promise<string> | null = null;

interface ZohoConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  orgId: string;
  dc: string;
}

interface VerticalAccessRow {
  vertical_id?: string | null;
  access_level?: string | null;
}

interface FeatureAccessRow {
  vertical_id?: string | null;
  feature_id?: string | null;
  access_level?: string | null;
}

function getZohoConfig(): ZohoConfig | null {
  const clientId = Deno.env.get("ZOHO_CLIENT_ID")?.trim() ?? "";
  const clientSecret = Deno.env.get("ZOHO_CLIENT_SECRET")?.trim() ?? "";
  const refreshToken = Deno.env.get("ZOHO_REFRESH_TOKEN")?.trim() ?? "";
  const orgId = Deno.env.get("ZOHO_ORG_ID")?.trim() ?? "";
  const rawDc = (Deno.env.get("ZOHO_DC")?.trim() || "in").toLowerCase();

  if (!clientId || !clientSecret || !refreshToken || !orgId || !ALLOWED_ZOHO_DCS.has(rawDc)) {
    return null;
  }
  return { clientId, clientSecret, refreshToken, orgId, dc: rawDc };
}

function isValidISODate(val: string): boolean {
  if (!ISO_DATE_RE.test(val)) return false;
  const [y, m, d] = val.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizeLevel(val: unknown): string {
  const s = String(val ?? "none").trim().toLowerCase();
  return s in LEVEL_RANK ? s : "none";
}

function minLevel(a: string, b: string): string {
  const rankA = LEVEL_RANK[normalizeLevel(a)] ?? 0;
  const rankB = LEVEL_RANK[normalizeLevel(b)] ?? 0;
  return rankA <= rankB ? normalizeLevel(a) : normalizeLevel(b);
}

/**
 * Computes effective permission level for BILLING / canAccessZohoInvoicing
 * from normalized vertical_access and feature_access tables, matching
 * PowerProject's frontend useRBAC intersection rules.
 */
function resolveBillingFeatureLevel(
  roleIdRaw: string | null | undefined,
  verticalAccessRows: VerticalAccessRow[],
  featureAccessRows: FeatureAccessRow[]
): string {
  const roleId = String(roleIdRaw ?? "").trim().toLowerCase();
  if (roleId.startsWith("master_")) {
    return normalizeLevel(roleId.replace("master_", ""));
  }

  const billingVertical = verticalAccessRows.find(
    (row) => String(row.vertical_id ?? "").trim().toUpperCase() === "BILLING"
  );
  const verticalLevel = billingVertical ? normalizeLevel(billingVertical.access_level) : "none";
  if (verticalLevel === "none") return "none";

  const billingFeature = featureAccessRows.find(
    (row) =>
      String(row.vertical_id ?? "").trim().toUpperCase() === "BILLING" &&
      String(row.feature_id ?? "").trim() === "canAccessZohoInvoicing"
  );

  if (billingFeature) {
    return minLevel(verticalLevel, normalizeLevel(billingFeature.access_level));
  }

  return verticalLevel;
}

async function getZohoAccessToken(config: ZohoConfig, forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedAccessToken && Date.now() < cachedTokenExpiry) {
    return cachedAccessToken;
  }

  if (tokenRefreshInFlight) {
    return tokenRefreshInFlight;
  }

  tokenRefreshInFlight = (async () => {
    try {
      const tokenUrl = `https://accounts.zoho.${config.dc}/oauth/v2/token`;
      const params = new URLSearchParams({
        refresh_token: config.refreshToken,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: "refresh_token",
      });

      const resp = await fetch(tokenUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params,
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.access_token) {
        cachedAccessToken = null;
        cachedTokenExpiry = 0;
        const errDetail = data.error || data.message || `HTTP ${resp.status}`;
        throw new Error(`Zoho OAuth refresh failed: ${errDetail}`);
      }

      cachedAccessToken = data.access_token;
      const expiresInSec = Number(data.expires_in) || 3600;
      // 5-minute safety buffer before expiry
      cachedTokenExpiry = Date.now() + Math.max(60, expiresInSec - 300) * 1000;
      return cachedAccessToken!;
    } finally {
      tokenRefreshInFlight = null;
    }
  })();

  return tokenRefreshInFlight;
}

async function zohoApiRequest(
  config: ZohoConfig,
  path: string,
  options: { method?: string; body?: unknown; retryOnAuth?: boolean } = {}
): Promise<Record<string, unknown>> {
  const { method = "GET", body, retryOnAuth = true } = options;
  const token = await getZohoAccessToken(config, false);
  const separator = path.includes("?") ? "&" : "?";
  const url = `https://www.zohoapis.${config.dc}/books/v3${path}${separator}organization_id=${encodeURIComponent(config.orgId)}`;

  const headers: Record<string, string> = {
    Authorization: `Zoho-oauthtoken ${token}`,
  };
  let serializedBody: string | undefined;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    serializedBody = JSON.stringify(body);
  }

  const resp = await fetch(url, { method, headers, body: serializedBody });
  const data = await resp.json().catch(() => ({}));

  // Retry once on expired/invalid OAuth token
  if ((resp.status === 401 || data?.code === 57) && retryOnAuth) {
    await getZohoAccessToken(config, true);
    return zohoApiRequest(config, path, { method, body, retryOnAuth: false });
  }

  if (!resp.ok || (typeof data?.code === "number" && data.code !== 0)) {
    const msg = data?.message || `Zoho Books API error (HTTP ${resp.status})`;
    throw new Error(msg);
  }

  return data;
}

async function fetchAllPaginated(
  config: ZohoConfig,
  basePath: string,
  listKey: string
): Promise<{ rows: Record<string, unknown>[]; apiCalls: number; truncated: boolean }> {
  const rows: Record<string, unknown>[] = [];
  let page = 1;
  let apiCalls = 0;
  let truncated = false;

  while (page <= MAX_PAGES_PER_CATALOG) {
    const sep = basePath.includes("?") ? "&" : "?";
    const res = await zohoApiRequest(config, `${basePath}${sep}page=${page}&per_page=200`);
    apiCalls += 1;

    const batch = Array.isArray(res[listKey]) ? (res[listKey] as Record<string, unknown>[]) : [];
    rows.push(...batch);

    const pageContext = res.page_context as { has_more_page?: boolean } | undefined;
    if (!pageContext?.has_more_page || batch.length === 0) {
      break;
    }
    if (page === MAX_PAGES_PER_CATALOG) {
      truncated = true;
      break;
    }
    page += 1;
  }

  return { rows, apiCalls, truncated };
}

function normalizeCustomer(c: Record<string, unknown>) {
  return {
    contact_id: String(c.contact_id ?? ""),
    contact_name: String(c.contact_name ?? ""),
    company_name: String(c.company_name ?? ""),
    email: String(c.email ?? ""),
    gst_no: String(c.gst_no ?? ""),
    gst_treatment: String(c.gst_treatment ?? ""),
    place_of_contact: String(c.place_of_contact ?? ""),
    currency_code: String(c.currency_code ?? "INR"),
    payment_terms: Number(c.payment_terms ?? 0) || 0,
  };
}

function normalizeItem(i: Record<string, unknown>) {
  return {
    item_id: String(i.item_id ?? ""),
    name: String(i.name ?? ""),
    description: String(i.description ?? ""),
    rate: Number(i.rate ?? 0) || 0,
    unit: String(i.unit ?? ""),
    sku: String(i.sku ?? ""),
    hsn_or_sac: String(i.hsn_or_sac ?? ""),
    tax_id: String(i.tax_id ?? ""),
    tax_name: String(i.tax_name ?? ""),
    tax_percentage: Number(i.tax_percentage ?? 0) || 0,
    product_type: String(i.product_type ?? ""),
  };
}

function normalizeTax(t: Record<string, unknown>) {
  return {
    tax_id: String(t.tax_id ?? ""),
    tax_name: String(t.tax_name ?? ""),
    tax_percentage: Number(t.tax_percentage ?? 0) || 0,
    tax_type: String(t.tax_type ?? "tax"),
    is_default_tax: Boolean(t.is_default_tax),
  };
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // 1. Authenticate caller JWT
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return jsonResponse({ success: false, error: "Missing Authorization header" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    const callerClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: authError } = await callerClient.auth.getUser();
    if (authError || !user) {
      return jsonResponse({ success: false, error: "Invalid or expired session token" }, 401);
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    // 2. Enforce server-side RBAC for BILLING / canAccessZohoInvoicing
    const [profileRes, verticalAccessRes, featureAccessRes] = await Promise.all([
      adminClient
        .from("user_profiles")
        .select("role_id, is_active, name, email")
        .eq("id", user.id)
        .single(),
      adminClient
        .from("vertical_access")
        .select("vertical_id, access_level")
        .eq("user_id", user.id),
      adminClient
        .from("feature_access")
        .select("vertical_id, feature_id, access_level")
        .eq("user_id", user.id),
    ]);

    const profile = profileRes.data;
    if (profileRes.error || !profile) {
      return jsonResponse({ success: false, error: "User profile not found" }, 403);
    }

    if (profile.is_active !== true) {
      return jsonResponse({ success: false, error: "Forbidden: User account is inactive" }, 403);
    }

    if (verticalAccessRes.error || featureAccessRes.error) {
      console.error("[zoho-books-service] Permission lookup failed:", verticalAccessRes.error || featureAccessRes.error);
      return jsonResponse({ success: false, error: "Failed to verify Billing permissions" }, 500);
    }

    const effectiveLevel = resolveBillingFeatureLevel(
      profile.role_id,
      verticalAccessRes.data ?? [],
      featureAccessRes.data ?? []
    );
    const effectiveRank = LEVEL_RANK[effectiveLevel] ?? 0;

    if (effectiveRank < LEVEL_RANK.viewer) {
      return jsonResponse(
        { success: false, error: "Forbidden: You do not have access to Billing / Zoho Invoicing" },
        403
      );
    }

    // 3. Hard kill-switch: guaranteed 0 Zoho API calls until explicitly enabled via Supabase Secret
    const isZohoEnabled = Deno.env.get("ZOHO_INTEGRATION_ENABLED")?.trim().toLowerCase() === "true";

    // 4. Verify Zoho Books secrets
    const config = getZohoConfig();
    const payload = await req.json().catch(() => ({}));
    const action = String(payload?.action ?? "");

    if (action === "healthCheck") {
      return jsonResponse({
        success: true,
        enabled: isZohoEnabled,
        configured: Boolean(config),
        dc: config?.dc ?? "in",
        organizationIdMasked: config ? `***${config.orgId.slice(-4)}` : null,
        apiCallsUsed: 0,
      });
    }

    if (!isZohoEnabled) {
      return jsonResponse(
        {
          success: false,
          error:
            "Zoho Books integration is currently paused (plugged out). Set ZOHO_INTEGRATION_ENABLED=true in Supabase Secrets when ready to activate.",
          apiCallsUsed: 0,
        },
        503
      );
    }

    if (!config) {
      return jsonResponse(
        {
          success: false,
          error:
            "Zoho Books integration is not configured. Add ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN, and ZOHO_ORG_ID to Supabase Edge Function Secrets.",
        },
        503
      );
    }

    // 4. Write-level actions require Contributor+ (rank >= 2)
    if (action === "syncCatalog") {
      if (effectiveRank < LEVEL_RANK.contributor) {
        return jsonResponse(
          { success: false, error: "Forbidden: Contributor or higher permission required to sync Zoho catalog" },
          403
        );
      }

      const requestedTypes: string[] = Array.isArray(payload?.types) && payload.types.length > 0
        ? payload.types.filter((t: string) => ["customers", "items", "taxes"].includes(t))
        : ["customers", "items", "taxes"];

      if (requestedTypes.length === 0) {
        return jsonResponse({ success: false, error: "No valid catalog types requested" }, 400);
      }

      const syncedData: Record<string, unknown[]> = {};
      const truncatedTypes: string[] = [];
      const syncedAt = new Date().toISOString();
      let totalApiCalls = 0;

      for (const catalogType of requestedTypes) {
        let normalized: Record<string, unknown>[] = [];
        if (catalogType === "customers") {
          const res = await fetchAllPaginated(
            config,
            "/contacts?contact_type=customer&status=active",
            "contacts"
          );
          totalApiCalls += res.apiCalls;
          if (res.truncated) truncatedTypes.push(catalogType);
          normalized = res.rows.map(normalizeCustomer).filter((c) => c.contact_id);
        } else if (catalogType === "items") {
          const res = await fetchAllPaginated(config, "/items?status=active", "items");
          totalApiCalls += res.apiCalls;
          if (res.truncated) truncatedTypes.push(catalogType);
          normalized = res.rows.map(normalizeItem).filter((i) => i.item_id);
        } else if (catalogType === "taxes") {
          const res = await fetchAllPaginated(config, "/settings/taxes", "taxes");
          totalApiCalls += res.apiCalls;
          if (res.truncated) truncatedTypes.push(catalogType);
          normalized = res.rows.map(normalizeTax).filter((t) => t.tax_id);
        }

        const { error: upsertError } = await adminClient
          .from("billing_zoho_catalog_cache")
          .upsert(
            {
              catalog_type: catalogType,
              payload: normalized,
              record_count: normalized.length,
              synced_at: syncedAt,
              synced_by: user.id,
            },
            { onConflict: "catalog_type" }
          );

        if (upsertError) {
          throw new Error(`Failed to cache Zoho ${catalogType}: ${upsertError.message}`);
        }

        syncedData[catalogType] = normalized;
      }

      const isTruncated = truncatedTypes.length > 0;
      return jsonResponse({
        success: true,
        syncedTypes: requestedTypes,
        syncedAt,
        counts: {
          customers: syncedData.customers?.length,
          items: syncedData.items?.length,
          taxes: syncedData.taxes?.length,
        },
        data: syncedData,
        apiCallsUsed: totalApiCalls,
        truncated: isTruncated,
        ...(isTruncated
          ? {
              truncatedTypes,
              warning: `Catalog sync reached the ${MAX_PAGES_PER_CATALOG}-page limit for: ${truncatedTypes.join(", ")}. Some records may be omitted.`,
            }
          : {}),
      });
    }

    if (action === "createDraftInvoice") {
      if (effectiveRank < LEVEL_RANK.contributor) {
        return jsonResponse(
          { success: false, error: "Forbidden: Contributor or higher permission required to create draft invoices" },
          403
        );
      }

      const customerId = String(payload?.customer_id ?? "").trim();
      const customerName = String(payload?.customer_name ?? "").trim();
      const invoiceDate = String(payload?.date ?? "").trim();
      const dueDate = String(payload?.due_date ?? "").trim();
      const referenceNumber = String(payload?.reference_number ?? "").trim();
      const placeOfSupply = String(payload?.place_of_supply ?? "").trim();
      const notes = String(payload?.notes ?? "").trim();
      const terms = String(payload?.terms ?? "").trim();
      const idempotencyKey = String(payload?.idempotency_key ?? "").trim() || null;
      const rawItems = Array.isArray(payload?.line_items) ? payload.line_items : [];

      if (!customerId) {
        return jsonResponse({ success: false, error: "Customer is required" }, 400);
      }
      if (!invoiceDate || !isValidISODate(invoiceDate)) {
        return jsonResponse({ success: false, error: "Invoice date must be a valid YYYY-MM-DD date" }, 400);
      }
      if (dueDate && !isValidISODate(dueDate)) {
        return jsonResponse({ success: false, error: "Due date must be a valid YYYY-MM-DD date" }, 400);
      }
      if (rawItems.length === 0) {
        return jsonResponse({ success: false, error: "At least one line item is required" }, 400);
      }

      const zohoLineItems: Record<string, unknown>[] = [];
      for (const item of rawItems) {
        const qty = Number(item?.quantity);
        const rate = Number(item?.rate);
        const itemId = String(item?.item_id ?? "").trim();
        const name = String(item?.name ?? "").trim();

        if ((!itemId && !name) || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(rate) || rate < 0) {
          return jsonResponse(
            { success: false, error: "Every line item must have an item/name, quantity > 0, and rate >= 0" },
            400
          );
        }

        const entry: Record<string, unknown> = {
          quantity: qty,
          rate,
        };
        if (itemId) entry.item_id = itemId;
        if (name) entry.name = name;
        if (item?.description) entry.description = String(item.description).trim();
        if (item?.tax_id) entry.tax_id = String(item.tax_id).trim();
        if (item?.hsn_or_sac) entry.hsn_or_sac = String(item.hsn_or_sac).trim();
        zohoLineItems.push(entry);
      }

      const createdByName = profile.name || profile.email || "PowerProject User";

      // Atomic idempotency reservation BEFORE calling Zoho (eliminates TOCTOU race & duplicate Zoho drafts)
      let reservedRowId: string | null = null;
      if (idempotencyKey) {
        const { data: reservedRow, error: reserveError } = await adminClient
          .from("billing_zoho_draft_invoices")
          .insert({
            idempotency_key: idempotencyKey,
            zoho_invoice_id: `pending:${idempotencyKey}`,
            zoho_invoice_number: "PENDING",
            zoho_customer_id: customerId,
            customer_name: customerName || "Unknown Customer",
            invoice_date: invoiceDate,
            due_date: dueDate || null,
            reference_number: referenceNumber || null,
            status: "pending",
            created_by: user.id,
            created_by_name: createdByName,
          })
          .select("id")
          .single();

        if (reserveError) {
          if (reserveError.code === "23505") {
            const { data: existingDraft } = await adminClient
              .from("billing_zoho_draft_invoices")
              .select("*")
              .eq("idempotency_key", idempotencyKey)
              .maybeSingle();

            if (existingDraft && existingDraft.status !== "pending") {
              return jsonResponse({
                success: true,
                deduplicated: true,
                invoice: existingDraft,
                zohoInvoiceNumber: existingDraft.zoho_invoice_number,
                zohoInvoiceUrl: existingDraft.zoho_invoice_url,
                apiCallsUsed: 0,
              });
            }

            return jsonResponse(
              {
                success: false,
                error: "Draft invoice creation is already in progress for this request. Please wait a moment.",
                apiCallsUsed: 0,
              },
              409
            );
          }

          throw new Error(`Failed to reserve draft idempotency lock: ${reserveError.message}`);
        }

        reservedRowId = reservedRow?.id ?? null;
      }

      const zohoPayload: Record<string, unknown> = {
        customer_id: customerId,
        date: invoiceDate,
        line_items: zohoLineItems,
      };
      if (dueDate) zohoPayload.due_date = dueDate;
      if (referenceNumber) zohoPayload.reference_number = referenceNumber;
      if (placeOfSupply) zohoPayload.place_of_supply = placeOfSupply;
      if (notes) zohoPayload.notes = notes;
      if (terms) zohoPayload.terms = terms;

      // Strictly 1 Zoho API call — omitting `send=true` guarantees DRAFT status in Zoho Books
      let zohoRes: Record<string, unknown>;
      try {
        zohoRes = await zohoApiRequest(config, "/invoices", {
          method: "POST",
          body: zohoPayload,
        });
      } catch (zohoErr) {
        if (reservedRowId) {
          await adminClient
            .from("billing_zoho_draft_invoices")
            .delete()
            .eq("id", reservedRowId)
            .eq("status", "pending");
        }
        throw zohoErr;
      }

      const created = (zohoRes.invoice ?? {}) as Record<string, unknown>;
      const zohoInvoiceId = String(created.invoice_id ?? "");
      const zohoInvoiceNumber = String(created.invoice_number ?? "");
      const zohoInvoiceUrl = zohoInvoiceId
        ? `https://books.zoho.${config.dc}/app/${config.orgId}#/invoices/${zohoInvoiceId}`
        : null;

      const auditRecord = {
        idempotency_key: idempotencyKey,
        zoho_invoice_id: zohoInvoiceId,
        zoho_invoice_number: zohoInvoiceNumber || "DRAFT",
        zoho_customer_id: customerId,
        customer_name: String(created.customer_name ?? customerName || "Unknown Customer"),
        invoice_date: String(created.date ?? invoiceDate),
        due_date: created.due_date ? String(created.due_date) : (dueDate || null),
        reference_number: referenceNumber || null,
        sub_total: Number(created.sub_total ?? 0) || 0,
        tax_total: Number(created.tax_total ?? 0) || 0,
        total_amount: Number(created.total ?? 0) || 0,
        currency_code: String(created.currency_code ?? "INR"),
        status: String(created.status ?? "draft"),
        notes: notes || null,
        terms: terms || null,
        line_items_summary: rawItems.map((it: Record<string, unknown>) => ({
          item_id: it.item_id || null,
          name: it.name || "",
          quantity: Number(it.quantity) || 0,
          rate: Number(it.rate) || 0,
          tax_name: it.tax_name || "",
          tax_percentage: Number(it.tax_percentage) || 0,
        })),
        zoho_invoice_url: zohoInvoiceUrl,
        created_by: user.id,
        created_by_name: createdByName,
      };

      const { data: savedRow, error: persistError } = reservedRowId
        ? await adminClient
            .from("billing_zoho_draft_invoices")
            .update(auditRecord)
            .eq("id", reservedRowId)
            .select("*")
            .single()
        : await adminClient
            .from("billing_zoho_draft_invoices")
            .insert(auditRecord)
            .select("*")
            .single();

      if (persistError) {
        console.error("[zoho-books-service] Audit persist failed:", persistError);
        return jsonResponse({
          success: true,
          invoice: auditRecord,
          zohoInvoiceNumber: auditRecord.zoho_invoice_number,
          zohoInvoiceUrl,
          apiCallsUsed: 1,
          auditWarning: "Draft created in Zoho Books, but saving local history failed.",
        });
      }

      return jsonResponse({
        success: true,
        invoice: savedRow,
        zohoInvoiceNumber: savedRow.zoho_invoice_number,
        zohoInvoiceUrl: savedRow.zoho_invoice_url,
        apiCallsUsed: 1,
      });
    }

    return jsonResponse({ success: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    console.error("[zoho-books-service] Error:", err);
    return jsonResponse(
      { success: false, error: err instanceof Error ? err.message : String(err) },
      500
    );
  }
});
