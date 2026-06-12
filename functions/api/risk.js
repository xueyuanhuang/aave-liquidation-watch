import { createPublicClient, formatUnits, getContract, http } from "viem";
import { bsc } from "viem/chains";
import { AaveV3BNB } from "@bgd-labs/aave-address-book";

const jsonHeaders = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "content-type"
};

const DATA_PROVIDER_ABI = [
  {
    name: "getReserveConfigurationData",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "asset", type: "address" }],
    outputs: [
      { name: "decimals", type: "uint256" },
      { name: "ltv", type: "uint256" },
      { name: "liquidationThreshold", type: "uint256" },
      { name: "liquidationBonus", type: "uint256" },
      { name: "reserveFactor", type: "uint256" },
      { name: "usageAsCollateralEnabled", type: "bool" },
      { name: "borrowingEnabled", type: "bool" },
      { name: "stableBorrowRateEnabled", type: "bool" },
      { name: "isActive", type: "bool" },
      { name: "isFrozen", type: "bool" }
    ]
  },
  {
    name: "getReserveCaps",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "asset", type: "address" }],
    outputs: [
      { name: "borrowCap", type: "uint256" },
      { name: "supplyCap", type: "uint256" }
    ]
  },
  {
    name: "getPaused",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "asset", type: "address" }],
    outputs: [{ name: "isPaused", type: "bool" }]
  },
  {
    name: "getLiquidationProtocolFee",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "asset", type: "address" }],
    outputs: [{ name: "fee", type: "uint256" }]
  },
  {
    name: "getReserveData",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "asset", type: "address" }],
    outputs: [
      { name: "unbacked", type: "uint256" },
      { name: "accruedToTreasuryScaled", type: "uint256" },
      { name: "totalAToken", type: "uint256" },
      { name: "totalStableDebt", type: "uint256" },
      { name: "totalVariableDebt", type: "uint256" },
      { name: "liquidityRate", type: "uint256" },
      { name: "variableBorrowRate", type: "uint256" },
      { name: "stableBorrowRate", type: "uint256" },
      { name: "averageStableBorrowRate", type: "uint256" },
      { name: "liquidityIndex", type: "uint256" },
      { name: "variableBorrowIndex", type: "uint256" },
      { name: "lastUpdateTimestamp", type: "uint40" }
    ]
  }
];

const ORACLE_ABI = [
  {
    name: "getAssetPrice",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "asset", type: "address" }],
    outputs: [{ name: "price", type: "uint256" }]
  }
];

const MARKETS = {
  "bnb-v3": {
    key: "bnb-v3",
    label: "Aave V3 BNB Chain",
    chainId: 56,
    chain: bsc,
    addressBook: AaveV3BNB,
    defaultRpcUrl: "https://bsc-dataseed.binance.org",
    priceDecimals: 8
  }
};

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: jsonHeaders });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const marketKey = url.searchParams.get("market") || env.DEFAULT_MARKET || "bnb-v3";
  const market = MARKETS[marketKey];
  if (!market) {
    return json({ ok: false, error: "unsupported_market", supportedMarkets: listMarkets() }, 400);
  }

  const collateralSymbol = normalizeSymbol(market, url.searchParams.get("collateral") || "USDT");
  const debtSymbol = normalizeSymbol(market, url.searchParams.get("debt") || "USDC");
  if (!collateralSymbol || !debtSymbol) {
    return json({
      ok: false,
      error: "unsupported_asset",
      assets: listAssets(market)
    }, 400);
  }

  const collateralAmount = parseAmount(url.searchParams.get("collateralAmount") || "0");
  const debtAmount = parseAmount(url.searchParams.get("debtAmount") || "0");
  const targetHealthFactor = parseAmount(url.searchParams.get("targetHealthFactor") || "1.25");
  const collateralPriceUsd = parseOptionalAmount(url.searchParams.get("collateralPriceUsd"));
  const debtPriceUsd = parseOptionalAmount(url.searchParams.get("debtPriceUsd"));
  if (collateralAmount < 0 || debtAmount < 0 || targetHealthFactor < 1) {
    return json({ ok: false, error: "invalid_amount" }, 400);
  }
  if (collateralPriceUsd != null && collateralPriceUsd <= 0) {
    return json({ ok: false, error: "invalid_collateral_price" }, 400);
  }
  if (debtPriceUsd != null && debtPriceUsd <= 0) {
    return json({ ok: false, error: "invalid_debt_price" }, 400);
  }

  try {
    const rpcUrl = env.BSC_RPC_URL || market.defaultRpcUrl;
    const client = createPublicClient({
      chain: market.chain,
      transport: http(rpcUrl, { timeout: 15000 })
    });
    const [blockNumber, reserves] = await Promise.all([
      client.getBlockNumber(),
      readReserves(client, market, [collateralSymbol, debtSymbol])
    ]);
    const collateral = withPriceOverride(reserves[collateralSymbol], collateralPriceUsd);
    const debt = withPriceOverride(reserves[debtSymbol], debtPriceUsd);
    const effectiveReserves = { ...reserves, [collateralSymbol]: collateral, [debtSymbol]: debt };
    const calculation = calculateRisk({
      collateral,
      debt,
      collateralAmount,
      debtAmount,
      targetHealthFactor
    });
    const checkedAt = new Date().toISOString();
    const responsePayload = {
      ok: true,
      checkedAt,
      market: {
        key: market.key,
        label: market.label,
        chainId: market.chainId,
        blockNumber: blockNumber.toString(),
        dataProvider: market.addressBook.AAVE_PROTOCOL_DATA_PROVIDER,
        oracle: market.addressBook.ORACLE
      },
      assets: listAssets(market),
      eModes: market.addressBook.E_MODES || {},
      input: {
        collateralSymbol,
        debtSymbol,
        collateralAmount,
        debtAmount,
        targetHealthFactor,
        collateralPriceUsd,
        debtPriceUsd
      },
      reserves: effectiveReserves,
      calculation,
      storage: {
        enabled: isConfigured(env),
        persisted: false
      }
    };

    const shouldPersist = url.searchParams.get("persist") === "1";
    if (shouldPersist && isConfigured(env)) {
      const ownerKey = cleanText(url.searchParams.get("ownerKey") || "", 160);
      const positionId = cleanText(url.searchParams.get("positionId") || "", 80);
      await persistSnapshots(env, {
        marketKey: market.key,
        blockNumber: blockNumber.toString(),
        checkedAt,
        collateral,
        debt,
        calculation,
        input: responsePayload.input,
        ownerKey,
        positionId
      });
      responsePayload.storage.persisted = true;
    }

    return json(responsePayload, 200, Number(env.RISK_CACHE_SECONDS || 10));
  } catch (error) {
    return json({
      ok: false,
      error: "aave_read_failed",
      detail: String(error?.message || error).slice(0, 500),
      supportedMarkets: listMarkets()
    }, 500);
  }
}

async function readReserves(client, market, symbols) {
  const dataProvider = getContract({
    address: market.addressBook.AAVE_PROTOCOL_DATA_PROVIDER,
    abi: DATA_PROVIDER_ABI,
    client
  });
  const oracle = getContract({
    address: market.addressBook.ORACLE,
    abi: ORACLE_ABI,
    client
  });
  const uniqueSymbols = [...new Set(symbols)];
  const entries = await Promise.all(uniqueSymbols.map(async (symbol) => {
    const asset = market.addressBook.ASSETS[symbol];
    const underlying = asset.UNDERLYING;
    const [config, caps, paused, protocolFee, reserveData, priceRaw] = await Promise.all([
      dataProvider.read.getReserveConfigurationData([underlying]),
      dataProvider.read.getReserveCaps([underlying]),
      dataProvider.read.getPaused([underlying]),
      dataProvider.read.getLiquidationProtocolFee([underlying]),
      dataProvider.read.getReserveData([underlying]),
      oracle.read.getAssetPrice([underlying])
    ]);
    const priceUsd = Number(priceRaw) / 10 ** market.priceDecimals;
    const reserve = {
      symbol,
      underlying,
      decimals: Number(config[0]),
      ltvBps: Number(config[1]),
      liquidationThresholdBps: Number(config[2]),
      liquidationBonusBps: Number(config[3]),
      reserveFactorBps: Number(config[4]),
      usageAsCollateralEnabled: Boolean(config[5]),
      borrowingEnabled: Boolean(config[6]),
      stableBorrowRateEnabled: Boolean(config[7]),
      isActive: Boolean(config[8]),
      isFrozen: Boolean(config[9]),
      borrowCap: Number(caps[0]),
      supplyCap: Number(caps[1]),
      isPaused: Boolean(paused),
      liquidationProtocolFeeBps: Number(protocolFee),
      oraclePriceRaw: priceRaw.toString(),
      priceUsd,
      totalAToken: formatUnits(reserveData[2], asset.decimals),
      totalVariableDebt: formatUnits(reserveData[4], asset.decimals),
      liquidityRatePct: rayToPct(reserveData[5]),
      variableBorrowRatePct: rayToPct(reserveData[6]),
      lastUpdateTimestamp: Number(reserveData[11])
    };
    return [symbol, reserve];
  }));
  return Object.fromEntries(entries);
}

function calculateRisk({ collateral, debt, collateralAmount, debtAmount, targetHealthFactor }) {
  const ltv = collateral.ltvBps / 10000;
  const liquidationThreshold = collateral.liquidationThresholdBps / 10000;
  const liquidationBonus = collateral.liquidationBonusBps / 10000 - 1;
  const collateralValueUsd = collateralAmount * collateral.priceUsd;
  const debtValueUsd = debtAmount * debt.priceUsd;
  const maxBorrowValueUsd = collateralValueUsd * ltv;
  const liquidationDebtValueUsd = collateralValueUsd * liquidationThreshold;
  const availableBorrowValueUsd = maxBorrowValueUsd - debtValueUsd;
  const healthFactor = debtValueUsd > 0 ? liquidationDebtValueUsd / debtValueUsd : null;
  const currentDebtToCollateralPrice = collateral.priceUsd > 0 ? debt.priceUsd / collateral.priceUsd : null;
  const currentCollateralToDebtPrice = debt.priceUsd > 0 ? collateral.priceUsd / debt.priceUsd : null;
  const liquidationDebtToCollateralPrice =
    debtAmount > 0 ? (collateralAmount * liquidationThreshold) / debtAmount : null;
  const liquidationCollateralToDebtPrice =
    liquidationDebtToCollateralPrice > 0 ? 1 / liquidationDebtToCollateralPrice : null;
  const debtRelativePriceBufferPct =
    currentDebtToCollateralPrice && liquidationDebtToCollateralPrice
      ? (liquidationDebtToCollateralPrice / currentDebtToCollateralPrice - 1) * 100
      : null;
  const collateralRelativePriceBufferPct =
    currentCollateralToDebtPrice && liquidationCollateralToDebtPrice
      ? (1 - liquidationCollateralToDebtPrice / currentCollateralToDebtPrice) * 100
      : null;
  const targetDebtValueUsd = targetHealthFactor > 0 ? liquidationDebtValueUsd / targetHealthFactor : null;
  const targetDebtAmount = targetDebtValueUsd != null && debt.priceUsd > 0 ? targetDebtValueUsd / debt.priceUsd : null;
  const maxBorrowAmount = debt.priceUsd > 0 ? maxBorrowValueUsd / debt.priceUsd : null;
  const availableBorrowAmount = debt.priceUsd > 0 ? availableBorrowValueUsd / debt.priceUsd : null;

  return {
    collateralValueUsd,
    debtValueUsd,
    maxBorrowValueUsd,
    maxBorrowAmount,
    liquidationDebtValueUsd,
    availableBorrowValueUsd,
    availableBorrowAmount,
    healthFactor,
    ltv,
    liquidationThreshold,
    liquidationBonus,
    targetHealthFactor,
    targetDebtValueUsd,
    targetDebtAmount,
    currentDebtToCollateralPrice,
    liquidationDebtToCollateralPrice,
    currentCollateralToDebtPrice,
    liquidationCollateralToDebtPrice,
    debtRelativePriceBufferPct,
    collateralRelativePriceBufferPct,
    status: riskStatus(healthFactor, debtAmount)
  };
}

async function persistSnapshots(env, payload) {
  const reservesTable = env.SUPABASE_TABLE_RESERVE_SNAPSHOTS || "aave_reserve_snapshots";
  const riskTable = env.SUPABASE_TABLE_RISK_SNAPSHOTS || "aave_risk_snapshots";
  const reserveRows = [payload.collateral, payload.debt].map((reserve) => ({
    market_key: payload.marketKey,
    block_number: payload.blockNumber,
    asset_symbol: reserve.symbol,
    underlying_address: reserve.underlying,
    price_usd: n(reserve.priceUsd),
    ltv_bps: reserve.ltvBps,
    liquidation_threshold_bps: reserve.liquidationThresholdBps,
    liquidation_bonus_bps: reserve.liquidationBonusBps,
    reserve_factor_bps: reserve.reserveFactorBps,
    liquidation_protocol_fee_bps: reserve.liquidationProtocolFeeBps,
    usage_as_collateral_enabled: reserve.usageAsCollateralEnabled,
    borrowing_enabled: reserve.borrowingEnabled,
    stable_borrow_rate_enabled: reserve.stableBorrowRateEnabled,
    is_active: reserve.isActive,
    is_frozen: reserve.isFrozen,
    is_paused: reserve.isPaused,
    supply_cap: reserve.supplyCap,
    borrow_cap: reserve.borrowCap,
    liquidity_rate_pct: n(reserve.liquidityRatePct),
    variable_borrow_rate_pct: n(reserve.variableBorrowRatePct),
    raw: reserve,
    captured_at: payload.checkedAt
  }));
  await supabaseFetch(env, reservesTable, {
    method: "POST",
    body: reserveRows,
    prefer: "return=minimal"
  });

  await supabaseFetch(env, riskTable, {
    method: "POST",
    body: {
      position_id: isUuid(payload.positionId) ? payload.positionId : null,
      owner_key: payload.ownerKey || null,
      market_key: payload.marketKey,
      collateral_symbol: payload.input.collateralSymbol,
      debt_symbol: payload.input.debtSymbol,
      collateral_amount: n(payload.input.collateralAmount),
      debt_amount: n(payload.input.debtAmount),
      collateral_price_usd: n(payload.collateral.priceUsd),
      debt_price_usd: n(payload.debt.priceUsd),
      ltv_bps: payload.collateral.ltvBps,
      liquidation_threshold_bps: payload.collateral.liquidationThresholdBps,
      liquidation_bonus_bps: payload.collateral.liquidationBonusBps,
      health_factor: n(payload.calculation.healthFactor),
      debt_value_usd: n(payload.calculation.debtValueUsd),
      collateral_value_usd: n(payload.calculation.collateralValueUsd),
      max_borrow_value_usd: n(payload.calculation.maxBorrowValueUsd),
      liquidation_debt_value_usd: n(payload.calculation.liquidationDebtValueUsd),
      available_borrow_value_usd: n(payload.calculation.availableBorrowValueUsd),
      current_debt_to_collateral_price: n(payload.calculation.currentDebtToCollateralPrice),
      liquidation_debt_to_collateral_price: n(payload.calculation.liquidationDebtToCollateralPrice),
      current_collateral_to_debt_price: n(payload.calculation.currentCollateralToDebtPrice),
      liquidation_collateral_to_debt_price: n(payload.calculation.liquidationCollateralToDebtPrice),
      debt_relative_price_buffer_pct: n(payload.calculation.debtRelativePriceBufferPct),
      collateral_relative_price_buffer_pct: n(payload.calculation.collateralRelativePriceBufferPct),
      captured_at: payload.checkedAt
    },
    prefer: "return=minimal"
  });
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

function json(payload, status = 200, cacheSeconds = 0) {
  const headers = { ...jsonHeaders };
  if (cacheSeconds > 0) headers["cache-control"] = `public, max-age=${cacheSeconds}`;
  return new Response(JSON.stringify(payload), { status, headers });
}

function listMarkets() {
  return Object.values(MARKETS).map((market) => ({
    key: market.key,
    label: market.label,
    chainId: market.chainId
  }));
}

function listAssets(market) {
  return Object.entries(market.addressBook.ASSETS).map(([symbol, asset]) => ({
    symbol,
    underlying: asset.UNDERLYING,
    decimals: asset.decimals
  }));
}

function normalizeSymbol(market, rawSymbol) {
  const clean = String(rawSymbol || "").trim().toLowerCase();
  return Object.keys(market.addressBook.ASSETS).find((symbol) => symbol.toLowerCase() === clean) || "";
}

function parseAmount(value) {
  const normalized = String(value || "0").replace(/,/g, "").trim();
  const number = Number(normalized);
  return Number.isFinite(number) ? number : -1;
}

function parseOptionalAmount(value) {
  const normalized = String(value || "").replace(/,/g, "").trim();
  if (!normalized) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : -1;
}

function withPriceOverride(reserve, priceUsd) {
  if (priceUsd == null) return { ...reserve, oraclePriceUsd: reserve.priceUsd, priceSource: "oracle" };
  return {
    ...reserve,
    oraclePriceUsd: reserve.priceUsd,
    priceUsd,
    priceSource: "manual"
  };
}

function rayToPct(value) {
  return Number(value) / 1e27 * 100;
}

function riskStatus(healthFactor, debtAmount) {
  if (!debtAmount) return "no-debt";
  if (healthFactor == null || !Number.isFinite(healthFactor)) return "unknown";
  if (healthFactor <= 1) return "liquidatable";
  if (healthFactor < 1.1) return "critical";
  if (healthFactor < 1.25) return "warning";
  return "healthy";
}

function isConfigured(env) {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

function cleanText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}

function n(value) {
  return Number.isFinite(value) ? value : null;
}
