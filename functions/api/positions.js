const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type"
};

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: jsonHeaders });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!isConfigured(env)) {
    return json({ ok: false, configured: false, error: "missing_supabase_env", positions: [] });
  }
  const url = new URL(request.url);
  const ownerKey = cleanText(url.searchParams.get("ownerKey") || "", 160);
  if (!validOwnerKey(ownerKey)) {
    return json({ ok: false, configured: true, error: "invalid_owner_key", positions: [] }, 400);
  }
  try {
    const table = env.SUPABASE_TABLE_POSITIONS || "aave_positions";
    const limit = clamp(Number(url.searchParams.get("limit") || env.POSITION_LIMIT || 20), 1, 100);
    const rows = await supabaseFetch(
      env,
      `${table}?owner_key=eq.${encodeURIComponent(ownerKey)}&order=updated_at.desc&limit=${limit}`
    );
    return json({ ok: true, configured: true, positions: rows.map(normalizePosition) });
  } catch (error) {
    return json(errorPayload(error, "supabase_read_failed"), 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!isConfigured(env)) {
    return json({ ok: false, configured: false, error: "missing_supabase_env" }, 200);
  }
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ ok: false, configured: true, error: "invalid_json" }, 400);
  }
  const validation = validatePayload(payload);
  if (!validation.ok) {
    return json({ ok: false, configured: true, error: "invalid_payload", detail: validation.detail }, 400);
  }

  try {
    const table = env.SUPABASE_TABLE_POSITIONS || "aave_positions";
    const input = validation.value;
    const body = {
      owner_key: input.ownerKey,
      label: input.label,
      market_key: input.marketKey,
      collateral_symbol: input.collateralSymbol,
      debt_symbol: input.debtSymbol,
      collateral_amount: input.collateralAmount,
      debt_amount: input.debtAmount,
      target_health_factor: input.targetHealthFactor,
      updated_at: new Date().toISOString()
    };
    let rows;
    if (input.positionId) {
      rows = await supabaseFetch(
        env,
        `${table}?id=eq.${encodeURIComponent(input.positionId)}&owner_key=eq.${encodeURIComponent(input.ownerKey)}`,
        { method: "PATCH", body, prefer: "return=representation" }
      );
      if (!rows.length) {
        rows = await supabaseFetch(env, table, { method: "POST", body, prefer: "return=representation" });
      }
    } else {
      rows = await supabaseFetch(env, table, { method: "POST", body, prefer: "return=representation" });
    }
    return json({ ok: true, configured: true, position: normalizePosition(rows[0]) });
  } catch (error) {
    return json(errorPayload(error, "supabase_write_failed"), 500);
  }
}

function validatePayload(payload) {
  const ownerKey = cleanText(payload.ownerKey, 160);
  const positionId = cleanText(payload.positionId, 80);
  const label = cleanText(payload.label || "Aave Position", 80);
  const marketKey = cleanText(payload.marketKey || "bnb-v3", 40);
  const collateralSymbol = cleanText(payload.collateralSymbol || "USDT", 24);
  const debtSymbol = cleanText(payload.debtSymbol || "USDC", 24);
  const collateralAmount = parseAmount(payload.collateralAmount);
  const debtAmount = parseAmount(payload.debtAmount);
  const targetHealthFactor = parseAmount(payload.targetHealthFactor || 1.25);

  if (!validOwnerKey(ownerKey)) return { ok: false, detail: "ownerKey is required" };
  if (positionId && !isUuid(positionId)) return { ok: false, detail: "positionId is invalid" };
  if (!label) return { ok: false, detail: "label is required" };
  if (!marketKey) return { ok: false, detail: "market is required" };
  if (!/^[a-zA-Z0-9]+$/.test(collateralSymbol) || !/^[a-zA-Z0-9]+$/.test(debtSymbol)) {
    return { ok: false, detail: "asset symbol is invalid" };
  }
  if (collateralAmount < 0 || debtAmount < 0) return { ok: false, detail: "amount must be non-negative" };
  if (targetHealthFactor < 1) return { ok: false, detail: "target health factor must be at least 1" };
  return {
    ok: true,
    value: {
      ownerKey,
      positionId,
      label,
      marketKey,
      collateralSymbol,
      debtSymbol,
      collateralAmount,
      debtAmount,
      targetHealthFactor
    }
  };
}

async function supabaseFetch(env, path, options = {}) {
  const url = `${env.SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${path}`;
  const headers = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    "content-type": "application/json"
  };
  if (options.prefer) headers.prefer = options.prefer;
  const response = await fetch(url, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`supabase_failed ${response.status}: ${body.slice(0, 300)}`);
  }
  if (response.status === 204) return [];
  const text = await response.text();
  return text ? JSON.parse(text) : [];
}

function normalizePosition(row) {
  return {
    id: row.id,
    label: row.label,
    marketKey: row.market_key,
    collateralSymbol: row.collateral_symbol,
    debtSymbol: row.debt_symbol,
    collateralAmount: Number(row.collateral_amount),
    debtAmount: Number(row.debt_amount),
    targetHealthFactor: Number(row.target_health_factor),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function errorPayload(error, code) {
  return {
    ok: false,
    configured: true,
    error: code,
    detail: String(error?.message || error).slice(0, 500)
  };
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: jsonHeaders });
}

function isConfigured(env) {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

function cleanText(value, maxLength) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, maxLength);
}

function validOwnerKey(value) {
  return value.length >= 16 && value.length <= 160;
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}

function parseAmount(value) {
  const number = Number(String(value || "0").replace(/,/g, "").trim());
  return Number.isFinite(number) ? number : -1;
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}
