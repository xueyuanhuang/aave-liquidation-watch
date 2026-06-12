import { createPublicClient, formatUnits, getAddress, getContract, http, isAddress } from "viem";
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
    name: "getUserReserveData",
    type: "function",
    stateMutability: "view",
    inputs: [
      { name: "asset", type: "address" },
      { name: "user", type: "address" }
    ],
    outputs: [
      { name: "currentATokenBalance", type: "uint256" },
      { name: "currentStableDebt", type: "uint256" },
      { name: "currentVariableDebt", type: "uint256" },
      { name: "principalStableDebt", type: "uint256" },
      { name: "scaledVariableDebt", type: "uint256" },
      { name: "stableBorrowRate", type: "uint256" },
      { name: "liquidityRate", type: "uint256" },
      { name: "stableRateLastUpdated", type: "uint40" },
      { name: "usageAsCollateralEnabled", type: "bool" }
    ]
  }
];

const POOL_ABI = [
  {
    name: "getUserAccountData",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "user", type: "address" }],
    outputs: [
      { name: "totalCollateralBase", type: "uint256" },
      { name: "totalDebtBase", type: "uint256" },
      { name: "availableBorrowsBase", type: "uint256" },
      { name: "currentLiquidationThreshold", type: "uint256" },
      { name: "ltv", type: "uint256" },
      { name: "healthFactor", type: "uint256" }
    ]
  }
];

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: jsonHeaders });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const address = url.searchParams.get("address") || "";
  if (!isAddress(address)) {
    return json({ ok: false, error: "invalid_address" }, 400);
  }

  try {
    const user = getAddress(address);
    const client = createPublicClient({
      chain: bsc,
      transport: http(env.BSC_RPC_URL || "https://bsc-dataseed.binance.org", { timeout: 15000 })
    });
    const [blockNumber, accountData, reserves] = await Promise.all([
      client.getBlockNumber(),
      readAccountData(client, user),
      readUserReserves(client, user)
    ]);
    const supplied = reserves.filter((reserve) => reserve.suppliedAmount > 0);
    const borrowed = reserves.filter((reserve) => reserve.borrowedAmount > 0);
    const suggested = suggestSinglePosition(supplied, borrowed);
    return json({
      ok: true,
      checkedAt: new Date().toISOString(),
      market: {
        key: "bnb-v3",
        label: "Aave V3 BNB Chain",
        chainId: 56,
        blockNumber: blockNumber.toString(),
        dataProvider: AaveV3BNB.AAVE_PROTOCOL_DATA_PROVIDER,
        pool: AaveV3BNB.POOL
      },
      address: user,
      account: accountData,
      supplied,
      borrowed,
      suggested
    }, 200, 10);
  } catch (error) {
    return json({
      ok: false,
      error: "account_read_failed",
      detail: String(error?.message || error).slice(0, 500)
    }, 500);
  }
}

async function readAccountData(client, user) {
  const pool = getContract({ address: AaveV3BNB.POOL, abi: POOL_ABI, client });
  const data = await pool.read.getUserAccountData([user]);
  return {
    totalCollateralUsd: Number(data[0]) / 1e8,
    totalDebtUsd: Number(data[1]) / 1e8,
    availableBorrowsUsd: Number(data[2]) / 1e8,
    currentLiquidationThresholdBps: Number(data[3]),
    ltvBps: Number(data[4]),
    healthFactor: Number(data[5]) / 1e18,
    raw: {
      totalCollateralBase: data[0].toString(),
      totalDebtBase: data[1].toString(),
      availableBorrowsBase: data[2].toString(),
      healthFactor: data[5].toString()
    }
  };
}

async function readUserReserves(client, user) {
  const dataProvider = getContract({
    address: AaveV3BNB.AAVE_PROTOCOL_DATA_PROVIDER,
    abi: DATA_PROVIDER_ABI,
    client
  });
  const rows = await Promise.all(Object.entries(AaveV3BNB.ASSETS).map(async ([symbol, asset]) => {
    const data = await dataProvider.read.getUserReserveData([asset.UNDERLYING, user]);
    const suppliedAmount = Number(formatUnits(data[0], asset.decimals));
    const stableDebt = Number(formatUnits(data[1], asset.decimals));
    const variableDebt = Number(formatUnits(data[2], asset.decimals));
    return {
      symbol,
      underlying: asset.UNDERLYING,
      decimals: asset.decimals,
      suppliedAmount,
      stableDebt,
      variableDebt,
      borrowedAmount: stableDebt + variableDebt,
      usageAsCollateralEnabled: Boolean(data[8])
    };
  }));
  return rows.filter((row) => row.suppliedAmount > 0 || row.borrowedAmount > 0);
}

function suggestSinglePosition(supplied, borrowed) {
  const collateralCandidates = supplied.filter((item) => item.usageAsCollateralEnabled && item.suppliedAmount > 0);
  if (collateralCandidates.length === 1 && borrowed.length === 1) {
    return {
      collateralSymbol: collateralCandidates[0].symbol,
      collateralAmount: collateralCandidates[0].suppliedAmount,
      debtSymbol: borrowed[0].symbol,
      debtAmount: borrowed[0].borrowedAmount
    };
  }
  const usdt = collateralCandidates.find((item) => item.symbol === "USDT");
  const usdc = borrowed.find((item) => item.symbol === "USDC");
  if (usdt && usdc) {
    return {
      collateralSymbol: "USDT",
      collateralAmount: usdt.suppliedAmount,
      debtSymbol: "USDC",
      debtAmount: usdc.borrowedAmount
    };
  }
  return null;
}

function json(payload, status = 200, cacheSeconds = 0) {
  const headers = { ...jsonHeaders };
  if (cacheSeconds > 0) headers["cache-control"] = `public, max-age=${cacheSeconds}`;
  return new Response(JSON.stringify(payload), { status, headers });
}
