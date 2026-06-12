# Aave Liquidation Watch

Mobile-first PWA for checking Aave liquidation risk, especially relative-price risk such as USDT collateral against USDC debt.

## Features

- Read live Aave V3 BNB Chain reserve parameters and Oracle prices
- Calculate health factor, max borrow, target-HF borrow, and liquidation relative price
- Import an Aave BNB Chain wallet address and prefill a single collateral / single debt position
- Simulate collateral and debt prices manually while preserving the Oracle default
- Save watched positions locally in the browser

## Stack

- Cloudflare Pages static frontend and Pages Functions
- GitHub Actions for build and Pages deployment
- Aave V3 BNB Chain data via Aave Address Book, Aave Protocol Data Provider, Aave Oracle, and BSC RPC

## GitHub Actions

Set these repository secrets for automatic deployment:

- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN`

## Local

```bash
npm install
npm run build
npm run dev
```
