const els = {
  refreshButton: document.querySelector("#refreshButton"),
  saveButton: document.querySelector("#saveButton"),
  loadButton: document.querySelector("#loadButton"),
  importAddressButton: document.querySelector("#importAddressButton"),
  resetPricesButton: document.querySelector("#resetPricesButton"),
  statusStrip: document.querySelector("#statusStrip"),
  statusText: document.querySelector("#statusText"),
  healthFactor: document.querySelector("#healthFactor"),
  riskLabel: document.querySelector("#riskLabel"),
  riskCanvas: document.querySelector("#riskCanvas"),
  relativePairLabel: document.querySelector("#relativePairLabel"),
  relativeDirectionButton: document.querySelector("#relativeDirectionButton"),
  liquidationDetailButton: document.querySelector("#liquidationDetailButton"),
  liquidationRelativePrice: document.querySelector("#liquidationRelativePrice"),
  currentRelativePrice: document.querySelector("#currentRelativePrice"),
  priceBuffer: document.querySelector("#priceBuffer"),
  positionLabel: document.querySelector("#positionLabel"),
  collateralSymbol: document.querySelector("#collateralSymbol"),
  debtSymbol: document.querySelector("#debtSymbol"),
  collateralAmount: document.querySelector("#collateralAmount"),
  debtAmount: document.querySelector("#debtAmount"),
  targetHealthFactor: document.querySelector("#targetHealthFactor"),
  maxBorrow: document.querySelector("#maxBorrow"),
  targetBorrow: document.querySelector("#targetBorrow"),
  debtValue: document.querySelector("#debtValue"),
  collateralValue: document.querySelector("#collateralValue"),
  ltv: document.querySelector("#ltv"),
  liquidationThreshold: document.querySelector("#liquidationThreshold"),
  liquidationBonus: document.querySelector("#liquidationBonus"),
  borrowRate: document.querySelector("#borrowRate"),
  blockNumber: document.querySelector("#blockNumber"),
  checkedAt: document.querySelector("#checkedAt"),
  collateralOracleLabel: document.querySelector("#collateralOracleLabel"),
  collateralOraclePrice: document.querySelector("#collateralOraclePrice"),
  debtOracleLabel: document.querySelector("#debtOracleLabel"),
  debtOraclePrice: document.querySelector("#debtOraclePrice"),
  positionsList: document.querySelector("#positionsList"),
  calculationDialog: document.querySelector("#calculationDialog"),
  closeCalculationDialog: document.querySelector("#closeCalculationDialog"),
  calculationDetail: document.querySelector("#calculationDetail")
};

els.accountAddress = document.querySelector("#accountAddress");
els.accountSummary = document.querySelector("#accountSummary");
els.collateralPriceUsd = document.querySelector("#collateralPriceUsd");
els.debtPriceUsd = document.querySelector("#debtPriceUsd");
els.collateralPriceLabel = document.querySelector("#collateralPriceLabel");
els.debtPriceLabel = document.querySelector("#debtPriceLabel");

const state = {
  ownerKey: getOwnerKey(),
  currentPositionId: "",
  relativeDirection: "debt-collateral",
  lastData: null,
  positions: loadLocalPositions(),
  assetOptions: ["Cake", "WBNB", "BTCB", "ETH", "USDC", "USDT", "FDUSD", "wstETH"]
};

init();

function init() {
  renderAssetOptions();
  hydrateLocalDraft();
  renderAssetOptions();
  renderPositions();
  bindEvents();
  refreshRisk();
  loadPositions();
  registerServiceWorker();
}

function bindEvents() {
  els.refreshButton.addEventListener("click", () => refreshRisk({ persist: true }));
  els.saveButton.addEventListener("click", savePosition);
  els.loadButton.addEventListener("click", loadPositions);
  els.importAddressButton.addEventListener("click", importAddressPosition);
  els.relativeDirectionButton.addEventListener("click", toggleRelativeDirection);
  els.liquidationDetailButton.addEventListener("click", openCalculationDialog);
  els.closeCalculationDialog.addEventListener("click", () => els.calculationDialog.close());
  els.calculationDialog.addEventListener("click", (event) => {
    if (event.target === els.calculationDialog) {
      els.calculationDialog.close();
    }
  });
  els.resetPricesButton.addEventListener("click", () => {
    els.collateralPriceUsd.value = "";
    els.debtPriceUsd.value = "";
    saveDraft();
    refreshRisk();
  });
  for (const input of [
    els.collateralSymbol,
    els.debtSymbol,
    els.collateralAmount,
    els.debtAmount,
    els.targetHealthFactor,
    els.collateralPriceUsd,
    els.debtPriceUsd
  ]) {
    input.addEventListener("input", debounce(() => {
      saveDraft();
      refreshRisk();
    }, 450));
  }
  els.positionLabel.addEventListener("input", saveDraft);
}

async function refreshRisk(options = {}) {
  setStatus("loading", "读取 Aave 参数和 Oracle 价格");
  const params = new URLSearchParams({
    market: "bnb-v3",
    collateral: els.collateralSymbol.value,
    debt: els.debtSymbol.value,
    collateralAmount: cleanNumberInput(els.collateralAmount.value),
    debtAmount: cleanNumberInput(els.debtAmount.value),
    targetHealthFactor: cleanNumberInput(els.targetHealthFactor.value)
  });
  if (els.collateralPriceUsd.value.trim()) {
    params.set("collateralPriceUsd", cleanNumberInput(els.collateralPriceUsd.value));
  }
  if (els.debtPriceUsd.value.trim()) {
    params.set("debtPriceUsd", cleanNumberInput(els.debtPriceUsd.value));
  }
  if (options.persist) {
    params.set("persist", "1");
    params.set("ownerKey", state.ownerKey);
    if (state.currentPositionId) params.set("positionId", state.currentPositionId);
  }

  try {
    const response = await fetch(`/api/risk?${params.toString()}`, {
      headers: { accept: "application/json" }
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      throw new Error(data.detail || data.error || "risk_api_failed");
    }
    state.lastData = data;
    if (Array.isArray(data.assets) && data.assets.length) {
      state.assetOptions = data.assets.map((asset) => asset.symbol);
      renderAssetOptions();
    }
    renderRisk(data);
    saveDraft();
  } catch (error) {
    console.error(error);
    setStatus("critical", "读取失败，稍后重试");
  }
}

function renderRisk(data) {
  const calc = data.calculation;
  const input = data.input;
  const collateral = data.reserves[input.collateralSymbol];
  const debt = data.reserves[input.debtSymbol];
  const relativeView = getRelativeView(data);
  const status = calc.status;
  document.body.dataset.risk = status;
  els.statusStrip.dataset.state = status;
  els.healthFactor.textContent = calc.healthFactor == null ? "∞" : formatNumber(calc.healthFactor, 3);
  els.riskLabel.textContent = riskLabel(calc.status, calc.healthFactor);
  els.relativePairLabel.textContent = `${relativeView.baseSymbol} / ${relativeView.quoteSymbol} 清算价`;
  els.liquidationRelativePrice.textContent = relativeView.liquidationRelative == null
    ? "--"
    : formatNumber(relativeView.liquidationRelative, 6);
  els.relativeDirectionButton.disabled = relativeView.liquidationRelative == null;
  els.relativeDirectionButton.setAttribute("aria-label", `切换为 ${relativeView.nextBaseSymbol} 对 ${relativeView.nextQuoteSymbol} 清算价`);
  els.liquidationDetailButton.disabled = relativeView.liquidationRelative == null;
  els.liquidationDetailButton.setAttribute("aria-label", `${relativeView.baseSymbol} 对 ${relativeView.quoteSymbol} 清算价计算过程`);
  els.currentRelativePrice.textContent = relativeView.currentRelative == null
    ? "--"
    : formatNumber(relativeView.currentRelative, 6);
  els.priceBuffer.textContent = relativeView.bufferPct == null
    ? "--"
    : `${formatNumber(relativeView.bufferPct, 2)}%`;
  els.maxBorrow.textContent = formatAsset(calc.maxBorrowAmount, input.debtSymbol);
  els.targetBorrow.textContent = formatAsset(calc.targetDebtAmount, input.debtSymbol);
  els.debtValue.textContent = formatUsd(calc.debtValueUsd);
  els.collateralValue.textContent = formatUsd(calc.collateralValueUsd);
  els.ltv.textContent = `${formatNumber(collateral.ltvBps / 100, 2)}%`;
  els.liquidationThreshold.textContent = `${formatNumber(collateral.liquidationThresholdBps / 100, 2)}%`;
  els.liquidationBonus.textContent = `${formatNumber(collateral.liquidationBonusBps / 100 - 100, 2)}%`;
  els.borrowRate.textContent = `${formatNumber(debt.variableBorrowRatePct, 2)}%`;
  els.blockNumber.textContent = `Block ${data.market.blockNumber}`;
  els.checkedAt.textContent = timeAgo(data.checkedAt);
  els.collateralOracleLabel.textContent = input.collateralSymbol;
  els.debtOracleLabel.textContent = input.debtSymbol;
  els.collateralOraclePrice.textContent = formatPriceSource(collateral);
  els.debtOraclePrice.textContent = formatPriceSource(debt);
  els.collateralPriceLabel.textContent = `${input.collateralSymbol} 模拟价格`;
  els.debtPriceLabel.textContent = `${input.debtSymbol} 模拟价格`;
  if (!els.collateralPriceUsd.value.trim() && collateral.oraclePriceUsd) {
    els.collateralPriceUsd.placeholder = formatNumber(collateral.oraclePriceUsd, 6);
  }
  if (!els.debtPriceUsd.value.trim() && debt.oraclePriceUsd) {
    els.debtPriceUsd.placeholder = formatNumber(debt.oraclePriceUsd, 6);
  }
  const stored = data.storage?.persisted ? "，已写入快照" : "";
  setStatus(status, `${data.market.label}${stored}`);
  renderCalculationDetails(data);
  drawRiskChart(calc);
}

function openCalculationDialog() {
  if (!state.lastData || els.liquidationDetailButton.disabled) return;
  renderCalculationDetails(state.lastData);
  if (typeof els.calculationDialog.showModal === "function") {
    els.calculationDialog.showModal();
  } else {
    els.calculationDialog.setAttribute("open", "");
  }
}

function toggleRelativeDirection() {
  state.relativeDirection = state.relativeDirection === "debt-collateral" ? "collateral-debt" : "debt-collateral";
  saveDraft();
  if (state.lastData) {
    renderRisk(state.lastData);
  }
}

function renderCalculationDetails(data) {
  const calc = data.calculation;
  const input = data.input;
  const collateral = data.reserves[input.collateralSymbol];
  const debt = data.reserves[input.debtSymbol];
  const relativeView = getRelativeView(data);
  const collateralAmount = Number(input.collateralAmount);
  const debtAmount = Number(input.debtAmount);
  const liquidationThreshold = collateral.liquidationThresholdBps / 10000;
  const liquidationRelative = relativeView.liquidationRelative;
  const currentRelative = relativeView.currentRelative;
  const healthFactor = calc.healthFactor;
  const buffer = relativeView.bufferPct;

  if (!Number.isFinite(debtAmount) || debtAmount <= 0 || liquidationRelative == null) {
    els.calculationDetail.innerHTML = `<p class="dialog-note">当前没有有效借款，暂时没有清算相对价。</p>`;
    return;
  }

  const collateralSymbol = escapeHtml(input.collateralSymbol);
  const debtSymbol = escapeHtml(input.debtSymbol);
  const baseSymbol = escapeHtml(relativeView.baseSymbol);
  const quoteSymbol = escapeHtml(relativeView.quoteSymbol);
  const formulaLine = relativeView.direction === "debt-collateral"
    ? `${formatFormulaNumber(collateralAmount)} × ${formatPercent(liquidationThreshold)} ÷ ${formatFormulaNumber(debtAmount)}`
    : `${formatFormulaNumber(debtAmount)} ÷ (${formatFormulaNumber(collateralAmount)} × ${formatPercent(liquidationThreshold)})`;
  const hfCheck = currentRelative == null || healthFactor == null
    ? "--"
    : `${relativeView.hfCheckLeft} = ${formatFormulaNumber(healthFactor, 6)}`;

  els.calculationDetail.innerHTML = `
    <div class="formula-box">
      <span>触发条件</span>
      <strong>HF = 抵押价值 × 清算阈值 ÷ 借款价值 = 1</strong>
    </div>
    <div class="formula-box">
      <span>${baseSymbol} / ${quoteSymbol} 清算价</span>
      <strong>${escapeHtml(relativeView.formulaText)}</strong>
    </div>
    <div class="calculation-rows">
      ${detailRow("抵押数量", `${formatFormulaNumber(collateralAmount)} ${collateralSymbol}`)}
      ${detailRow("借款数量", `${formatFormulaNumber(debtAmount)} ${debtSymbol}`)}
      ${detailRow("清算阈值", `${formatPercent(liquidationThreshold)}，来自 Aave ${collateralSymbol} 抵押参数`)}
      ${detailRow("代入公式", formulaLine)}
      ${detailRow("清算相对价", formatFormulaNumber(liquidationRelative, 6))}
      ${detailRow("当前相对价", `${formatFormulaNumber(currentRelative, 6)} = ${baseSymbol} Oracle ÷ ${quoteSymbol} Oracle`)}
      ${detailRow("当前缓冲", buffer == null ? "--" : `${formatFormulaNumber(buffer, 2)}%`)}
      ${detailRow("HF 校验", hfCheck)}
    </div>
    <p class="dialog-note">
      ${escapeHtml(relativeView.explanation)}清算奖励影响清算人的折价，不参与这条触发价公式。
    </p>
    <p class="dialog-note muted">
      当前价格来源：${collateralSymbol} ${escapeHtml(formatPriceSource(collateral))}，${debtSymbol} ${escapeHtml(formatPriceSource(debt))}。
    </p>
  `;
}

function getRelativeView(data) {
  const calc = data.calculation;
  const input = data.input;
  const useCollateralDebt = state.relativeDirection === "collateral-debt";
  const liquidationRelative = useCollateralDebt
    ? calc.liquidationCollateralToDebtPrice
    : calc.liquidationDebtToCollateralPrice;
  const currentRelative = useCollateralDebt
    ? calc.currentCollateralToDebtPrice
    : calc.currentDebtToCollateralPrice;
  const bufferPct = useCollateralDebt
    ? calc.collateralRelativePriceBufferPct
    : calc.debtRelativePriceBufferPct;
  const baseSymbol = useCollateralDebt ? input.collateralSymbol : input.debtSymbol;
  const quoteSymbol = useCollateralDebt ? input.debtSymbol : input.collateralSymbol;
  const nextBaseSymbol = useCollateralDebt ? input.debtSymbol : input.collateralSymbol;
  const nextQuoteSymbol = useCollateralDebt ? input.collateralSymbol : input.debtSymbol;
  return {
    direction: useCollateralDebt ? "collateral-debt" : "debt-collateral",
    baseSymbol,
    quoteSymbol,
    nextBaseSymbol,
    nextQuoteSymbol,
    liquidationRelative,
    currentRelative,
    bufferPct,
    formulaText: useCollateralDebt
      ? "借款数量 ÷ (抵押数量 × 清算阈值)"
      : "抵押数量 × 清算阈值 ÷ 借款数量",
    hfCheckLeft: useCollateralDebt
      ? `${formatFormulaNumber(currentRelative, 6)} ÷ ${formatFormulaNumber(liquidationRelative, 6)}`
      : `${formatFormulaNumber(liquidationRelative, 6)} ÷ ${formatFormulaNumber(currentRelative, 6)}`,
    explanation: useCollateralDebt
      ? `这个数表示 ${baseSymbol} 相对 ${quoteSymbol} 跌到 ${formatFormulaNumber(liquidationRelative, 6)} 时，HF 会到 1。`
      : `这个数表示 ${baseSymbol} 相对 ${quoteSymbol} 涨到 ${formatFormulaNumber(liquidationRelative, 6)} 时，HF 会到 1。`
  };
}

function detailRow(label, value) {
  return `
    <div>
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value)}</strong>
    </div>
  `;
}

async function importAddressPosition() {
  const address = els.accountAddress.value.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) {
    setStatus("warning", "请输入有效钱包地址");
    return;
  }
  setStatus("loading", "读取钱包 Aave 仓位");
  try {
    const params = new URLSearchParams({ address });
    const response = await fetch(`/api/account?${params.toString()}`);
    const data = await response.json();
    if (!response.ok || !data.ok) {
      throw new Error(data.detail || data.error || "account_api_failed");
    }
    renderAccountSummary(data);
    if (!data.suggested) {
      setStatus("warning", "已读取地址，但不是单一抵押/单一借款");
      return;
    }
    state.currentPositionId = "";
    els.positionLabel.value = `${data.suggested.collateralSymbol} 借 ${data.suggested.debtSymbol}`;
    els.collateralSymbol.value = data.suggested.collateralSymbol;
    els.debtSymbol.value = data.suggested.debtSymbol;
    els.collateralAmount.value = trimNumber(data.suggested.collateralAmount);
    els.debtAmount.value = trimNumber(data.suggested.debtAmount);
    els.collateralPriceUsd.value = "";
    els.debtPriceUsd.value = "";
    saveDraft();
    await refreshRisk();
  } catch (error) {
    console.error(error);
    setStatus("critical", "地址读取失败");
  }
}

function renderAccountSummary(data) {
  const supplied = data.supplied.map((item) => `${item.symbol} ${formatCompact(item.suppliedAmount)}`).join("，") || "无抵押";
  const borrowed = data.borrowed.map((item) => `${item.symbol} ${formatCompact(item.borrowedAmount)}`).join("，") || "无借款";
  els.accountSummary.textContent = `链上 HF ${formatNumber(data.account.healthFactor, 3)}，抵押 ${supplied}，借款 ${borrowed}`;
}

async function savePosition() {
  const position = currentPositionPayload();
  upsertLocalPosition({ ...position, id: state.currentPositionId || `local-${Date.now()}` });
  renderPositions();
  setStatus("loading", "保存仓位");
  try {
    const response = await fetch("/api/positions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(position)
    });
    const data = await response.json();
    if (data.ok && data.position) {
      state.currentPositionId = data.position.id;
      upsertLocalPosition(data.position);
      renderPositions();
      await refreshRisk({ persist: true });
      setStatus("healthy", "已保存到 Supabase");
      return;
    }
    setStatus("warning", "已保存到本机");
  } catch (error) {
    console.error(error);
    setStatus("warning", "已保存到本机");
  }
}

async function loadPositions() {
  renderPositions();
  try {
    const params = new URLSearchParams({ ownerKey: state.ownerKey });
    const response = await fetch(`/api/positions?${params.toString()}`);
    const data = await response.json();
    if (data.ok && Array.isArray(data.positions)) {
      state.positions = mergePositions(data.positions, state.positions);
      saveLocalPositions(state.positions);
      renderPositions();
    }
  } catch (error) {
    console.warn(error);
  }
}

function currentPositionPayload() {
  return {
    ownerKey: state.ownerKey,
    positionId: state.currentPositionId,
    label: els.positionLabel.value.trim() || "Aave Position",
    marketKey: "bnb-v3",
    collateralSymbol: els.collateralSymbol.value,
    debtSymbol: els.debtSymbol.value,
    collateralAmount: Number(cleanNumberInput(els.collateralAmount.value)),
    debtAmount: Number(cleanNumberInput(els.debtAmount.value)),
    targetHealthFactor: Number(cleanNumberInput(els.targetHealthFactor.value))
  };
}

function renderPositions() {
  if (!state.positions.length) {
    els.positionsList.innerHTML = `<p class="metric-sub">暂无保存仓位</p>`;
    return;
  }
  els.positionsList.innerHTML = "";
  for (const position of state.positions.slice(0, 20)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "position-row";
    button.innerHTML = `
      <span>
        <strong>${escapeHtml(position.label || "Aave Position")}</strong>
        <span>${escapeHtml(position.collateralSymbol)} ${formatCompact(position.collateralAmount)} / ${escapeHtml(position.debtSymbol)} ${formatCompact(position.debtAmount)}</span>
      </span>
      <span class="pill">${escapeHtml(position.marketKey || "bnb-v3")}</span>
    `;
    button.addEventListener("click", () => applyPosition(position));
    els.positionsList.appendChild(button);
  }
}

function applyPosition(position) {
  state.currentPositionId = position.id?.startsWith("local-") ? "" : position.id || "";
  els.positionLabel.value = position.label || "Aave Position";
  els.collateralSymbol.value = position.collateralSymbol || "USDT";
  els.debtSymbol.value = position.debtSymbol || "USDC";
  els.collateralAmount.value = String(position.collateralAmount ?? 1000);
  els.debtAmount.value = String(position.debtAmount ?? 650);
  els.targetHealthFactor.value = String(position.targetHealthFactor ?? 1.2);
  saveDraft();
  refreshRisk();
}

function renderAssetOptions() {
  const currentCollateral = els.collateralSymbol.value || "USDT";
  const currentDebt = els.debtSymbol.value || "USDC";
  for (const select of [els.collateralSymbol, els.debtSymbol]) {
    const selected = select === els.collateralSymbol ? currentCollateral : currentDebt;
    select.innerHTML = "";
    for (const symbol of state.assetOptions) {
      const option = document.createElement("option");
      option.value = symbol;
      option.textContent = symbol;
      select.appendChild(option);
    }
    select.value = state.assetOptions.includes(selected) ? selected : state.assetOptions[0];
  }
}

function drawRiskChart(calc) {
  const canvas = els.riskCanvas;
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "#f5f0e5";
  ctx.fillRect(0, 0, width, height);
  const pad = 24;
  const barY = 76;
  const barH = 26;
  const barW = width - pad * 2;
  const maxHf = 2;
  const hf = calc.healthFactor == null ? maxHf : Math.max(0, Math.min(maxHf, calc.healthFactor));
  const xLiquidation = pad + barW * (1 / maxHf);
  const xCurrent = pad + barW * (hf / maxHf);
  const gradient = ctx.createLinearGradient(pad, 0, pad + barW, 0);
  gradient.addColorStop(0, "#c7433e");
  gradient.addColorStop(0.5, "#a86f00");
  gradient.addColorStop(0.72, "#0f8f67");
  gradient.addColorStop(1, "#3167a8");
  roundRect(ctx, pad, barY, barW, barH, 13);
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.fillStyle = "rgba(23, 26, 31, 0.72)";
  ctx.fillRect(xLiquidation - 1, barY - 14, 2, barH + 28);
  ctx.fillStyle = "#171a1f";
  ctx.beginPath();
  ctx.arc(xCurrent, barY + barH / 2, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fffefa";
  ctx.beginPath();
  ctx.arc(xCurrent, barY + barH / 2, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#686f78";
  ctx.font = "700 13px system-ui, sans-serif";
  ctx.fillText("HF 1.00", xLiquidation - 22, barY - 22);
  ctx.textAlign = "right";
  ctx.fillText(calc.healthFactor == null ? "无债务" : `当前 ${formatNumber(calc.healthFactor, 3)}`, Math.min(width - pad, xCurrent + 64), barY + 58);
  ctx.textAlign = "left";
  ctx.fillText("清算线", pad, barY + 58);
}

function roundRect(ctx, x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

function setStatus(stateName, text) {
  els.statusStrip.dataset.state = stateName;
  els.statusText.textContent = text;
}

function riskLabel(status, healthFactor) {
  if (status === "no-debt") return "没有债务";
  if (status === "liquidatable") return "已经低于清算线";
  if (status === "critical") return "接近清算线";
  if (status === "warning") return "缓冲偏薄";
  if (status === "healthy") return healthFactor >= 1.5 ? "缓冲充足" : "保持观察";
  return "等待计算";
}

function getOwnerKey() {
  const key = localStorage.getItem("aave-liquidation-owner-key");
  if (key) return key;
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const created = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  localStorage.setItem("aave-liquidation-owner-key", created);
  return created;
}

function hydrateLocalDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem("aave-liquidation-draft") || "{}");
    if (draft.label) els.positionLabel.value = draft.label;
    if (draft.accountAddress) els.accountAddress.value = draft.accountAddress;
    if (draft.collateralSymbol) els.collateralSymbol.value = draft.collateralSymbol;
    if (draft.debtSymbol) els.debtSymbol.value = draft.debtSymbol;
    if (draft.collateralAmount != null) els.collateralAmount.value = draft.collateralAmount;
    if (draft.debtAmount != null) els.debtAmount.value = draft.debtAmount;
    if (draft.targetHealthFactor != null) els.targetHealthFactor.value = draft.targetHealthFactor;
    if (draft.collateralPriceUsd != null) els.collateralPriceUsd.value = draft.collateralPriceUsd;
    if (draft.debtPriceUsd != null) els.debtPriceUsd.value = draft.debtPriceUsd;
    if (draft.relativeDirection === "debt-collateral" || draft.relativeDirection === "collateral-debt") {
      state.relativeDirection = draft.relativeDirection;
    }
    if (draft.positionId) state.currentPositionId = draft.positionId;
  } catch {
    localStorage.removeItem("aave-liquidation-draft");
  }
}

function saveDraft() {
  localStorage.setItem("aave-liquidation-draft", JSON.stringify({
    positionId: state.currentPositionId,
    label: els.positionLabel.value,
    accountAddress: els.accountAddress.value,
    collateralSymbol: els.collateralSymbol.value,
    debtSymbol: els.debtSymbol.value,
    collateralAmount: els.collateralAmount.value,
    debtAmount: els.debtAmount.value,
    targetHealthFactor: els.targetHealthFactor.value,
    collateralPriceUsd: els.collateralPriceUsd.value,
    debtPriceUsd: els.debtPriceUsd.value,
    relativeDirection: state.relativeDirection
  }));
}

function loadLocalPositions() {
  try {
    const parsed = JSON.parse(localStorage.getItem("aave-liquidation-positions") || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalPositions(positions) {
  localStorage.setItem("aave-liquidation-positions", JSON.stringify(positions.slice(0, 30)));
}

function upsertLocalPosition(position) {
  state.positions = mergePositions([position], state.positions);
  saveLocalPositions(state.positions);
}

function mergePositions(primary, fallback) {
  const map = new Map();
  for (const position of [...primary, ...fallback]) {
    const key = position.id || `${position.label}-${position.collateralSymbol}-${position.debtSymbol}`;
    if (!map.has(key)) map.set(key, position);
  }
  return [...map.values()].sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
}

function cleanNumberInput(value) {
  const number = Number(String(value || "0").replace(/,/g, "").trim());
  return Number.isFinite(number) ? String(number) : "0";
}

function formatNumber(value, digits = 2) {
  if (value == null || !Number.isFinite(Number(value))) return "--";
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: value < 1 && value > 0 ? Math.min(digits, 2) : 0
  }).format(Number(value));
}

function formatFormulaNumber(value, digits = 8) {
  if (value == null || !Number.isFinite(Number(value))) return "--";
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0
  }).format(Number(value));
}

function formatPercent(value) {
  if (value == null || !Number.isFinite(Number(value))) return "--";
  return `${formatFormulaNumber(Number(value) * 100, 4)}%`;
}

function formatUsd(value, digits = 2) {
  if (value == null || !Number.isFinite(Number(value))) return "--";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: digits
  }).format(Number(value));
}

function formatAsset(value, symbol) {
  if (value == null || !Number.isFinite(Number(value))) return "--";
  return `${formatNumber(value, 4)} ${symbol}`;
}

function formatPriceSource(reserve) {
  const price = formatUsd(reserve.priceUsd, 6);
  if (reserve.priceSource === "manual") return `${price} 手动`;
  return `${price} Oracle`;
}

function formatCompact(value) {
  if (value == null || !Number.isFinite(Number(value))) return "--";
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 2
  }).format(Number(value));
}

function trimNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  return number.toFixed(8).replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
}

function timeAgo(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "--";
  const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return `${seconds}s 前`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m 前`;
  return date.toLocaleString("zh-CN", { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function debounce(fn, wait) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[char]);
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/service-worker.js").catch(() => {});
  }
}
