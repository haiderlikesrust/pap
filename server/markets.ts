import { existsSync } from "node:fs";
import type { Market, MarketKind } from "../shared/markets.ts";

const NAMES: Record<string, string> = Object.fromEntries(`BTC Bitcoin|ETH Ethereum|SOL Solana|HYPE Hyperliquid|ZEC Zcash|XMR Monero|PUMP Pump.fun|NEAR NEAR Protocol|STRK Starknet|LIT Lighter|ENA Ethena|VVV Venice|TAO Bittensor|AAVE Aave|DOGE Dogecoin|kPEPE Pepe, per 1,000|WLD Worldcoin|UNI Uniswap|AERO Aerodrome|MON Monad|INIT Initia|LINK Chainlink|SUI Sui|ONDO Ondo|CRV Curve|ADA Cardano|SUPER SuperVerse|PENDLE Pendle|LTC Litecoin|WLFI World Liberty|INJ Injective|ZRO LayerZero|JUP Jupiter|ARB Arbitrum|TRUMP Official Trump|ALGO Algorand|TRX Tron|FARTCOIN Fartcoin|AVAX Avalanche|FET Fetch.ai|ICP Internet Computer|GALA Gala|XPL Plasma|CC Canton|LDO Lido|XLM Stellar|BCH Bitcoin Cash|ETHFI ether.fi|ASTER Aster|APT Aptos|PURR Purr|WIF dogwifhat|KAS Kaspa|MORPHO Morpho|DASH Dash|DOT Polkadot|EIGEN EigenLayer|ATOM Cosmos|ZETA ZetaChain|kSHIB Shiba Inu, per 1,000|HBAR Hedera|FIL Filecoin|RUNE THORChain|KAITO Kaito|STX Stacks|GRASS Grass|SKY Sky|PENGU Pudgy Penguins|PAXG PAX Gold|OP Optimism|TIA Celestia|VIRTUAL Virtuals|FOGO Fogo|JTO Jito|PYTH Pyth|MNT Mantle|2Z DoubleZero|RENDER Render|SPX SPX6900|ZK ZKsync|MET Meteora|MEME Memecoin|BABY Babylon|APE ApeCoin|kBONK Bonk, per 1,000|W Wormhole|SEI Sei|POL Polygon|COMP Compound|IMX Immutable|MOVE Movement|SOPH Sophon|RESOLV Resolv|GRIFFAIN Griffain|AR Arweave|0G 0G|BERA Berachain|SAND The Sandbox|SUSHI Sushi|BSV Bitcoin SV|USUAL Usual|LAYER Solayer|BLUR Blur|ETC Ethereum Classic|CFX Conflux|SYRUP Maple|XAI Xai|LINEA Linea|NOT Notcoin|MELANIA Melania|POLYX Polymesh|GOAT Goatseus Maximus|SNX Synthetix|S Sonic|AXS Axie Infinity|POPCAT Popcat|CAKE PancakeSwap|IOTA IOTA|MEGA MegaETH|AZTEC Aztec|BOME Book of Meme|AVNT Avantis|NIL Nillion|ZEN Horizen|BIO Bio Protocol|MINA Mina|kFLOKI Floki, per 1,000|ZORA Zora|CELO Celo|BRETT Brett|MOODENG Moo Deng|ENS Ethereum Name Service|TRB Tellor|PROVE Succinct|DYM Dymension|HEMI Hemi|REZ Renzo|ORDI Ordinals|ME Magic Eden|TNSR Tensor|kLUNC Terra Classic, per 1,000|IO io.net|SAGA Saga|ALT AltLayer|AIXBT aixbt|GMX GMX|MERL Merlin Chain|BANANA Banana Gun|GMT STEPN|DYDX dYdX|STABLE Stable|UMA UMA|BIGTIME Big Time|TURBO Turbo|NEO Neo|ANIME Animecoin|MANTA Manta|WCT WalletConnect|RSR Reserve Rights|PEOPLE ConstitutionDAO|HYPER Hyperlane|HMSTR Hamster Kombat|YGG Yield Guild|GAS Gas|kNEIRO Neiro, per 1,000
xyz:XYZ100 Nasdaq 100|xyz:SP500 S&P 500|xyz:ANT Anthropic|xyz:COIN Coinbase|xyz:SILVER Silver|xyz:NVDA NVIDIA|xyz:SPCX SpaceX|xyz:UNITREE Unitree Robotics|xyz:GOLD Gold|xyz:CL WTI crude oil|xyz:SOXL Semiconductors bull 3x|xyz:SKHX SK Hynix|xyz:GOOGL Alphabet|xyz:CRCL Circle|xyz:MU Micron|xyz:SMSN Samsung|xyz:MSTR Strategy|xyz:SNDK Sandisk|xyz:BRENTOIL Brent crude oil|xyz:CXMT CXMT|xyz:META Meta|xyz:AAPL Apple|xyz:KORU South Korea bull 3x|xyz:KIOXIA Kioxia|xyz:GIGADEV GigaDevice|xyz:PLATINUM Platinum|xyz:AMZN Amazon|xyz:EWY South Korea ETF|xyz:SOXS Semiconductors bear 3x|xyz:NBIS Nebius|xyz:EUR Euro|xyz:IREN IREN|xyz:TSLA Tesla|xyz:HOOD Robinhood|xyz:INTC Intel|xyz:USAR USA Rare Earth|xyz:MINIMAX MiniMax|xyz:SMH Semiconductor ETF|xyz:AMD AMD|xyz:ZHIPU Zhipu AI|xyz:KALSHI Kalshi|xyz:ORCL Oracle|xyz:JPY Japanese yen|xyz:CRWV CoreWeave|xyz:STRIPE Stripe|xyz:MSFT Microsoft|xyz:SOFTBANK SoftBank|xyz:COPPER Copper|xyz:NATGAS Natural gas|xyz:NET Cloudflare|xyz:ANDURIL Anduril|xyz:DELL Dell|xyz:TSM TSMC|xyz:GBP British pound|xyz:MRNA Moderna|xyz:MRVL Marvell|xyz:LLY Eli Lilly|xyz:LITE Lumentum|xyz:OPENAI OpenAI|xyz:CBRS Cerebras|xyz:NFLX Netflix|xyz:AVGO Broadcom|xyz:PLTR Palantir|xyz:RKLB Rocket Lab|xyz:POLY Polymarket|xyz:STRC Strategy preferred|xyz:BMNR BitMine|xyz:AAOI Applied Optoelectronics|xyz:TLT 20+ year Treasuries|xyz:KRAKEN Kraken|xyz:BE Bloom Energy|xyz:WDC Western Digital|xyz:JP225 Nikkei 225|xyz:ARM Arm|xyz:RAMP Ramp|xyz:BABA Alibaba|xyz:TQQQ Nasdaq 100 bull 3x|xyz:BB BlackBerry|xyz:GME GameStop|xyz:HIMS Hims & Hers|xyz:LRCX Lam Research|xyz:PALLADIUM Palladium|xyz:EWT Taiwan ETF|xyz:XLE Energy sector ETF|xyz:ASML ASML|xyz:CRWD CrowdStrike|xyz:QCOM Qualcomm|xyz:PANW Palo Alto Networks|xyz:TTWO Take-Two|xyz:IBM IBM|xyz:SHEIN Shein|xyz:HYUNDAI Hyundai|xyz:AMAT Applied Materials|xyz:KR200 KOSPI 200|xyz:QNT Quantinuum|xyz:COST Costco|xyz:COHR Coherent|xyz:IBIDEN Ibiden|xyz:TWST Twist Bioscience|xyz:HO Heating oil|xyz:URNM Uranium miners ETF|xyz:CAMBRICON Cambricon|xyz:SMCI Supermicro|xyz:EBAY eBay|xyz:EWZ Brazil ETF|xyz:RDDT Reddit|xyz:XBI Biotech ETF|xyz:MAGS Magnificent Seven ETF|xyz:EWJ Japan ETF|xyz:GEV GE Vernova|xyz:NOW ServiceNow|xyz:GLW Corning|xyz:TENCENT Tencent|xyz:NOK Nokia|xyz:ZM Zoom|xyz:STX Seagate|xyz:KRE Regional banks ETF|xyz:RIVN Rivian|xyz:ADVANTEST Advantest|xyz:RBLX Roblox|xyz:WULF TeraWulf|xyz:UMC UMC|xyz:CVX Chevron|xyz:RELIANCE Reliance|xyz:NU Nubank|xyz:DKNG DraftKings|xyz:JIO Jio|xyz:U Unity|xyz:ICE Intercontinental Exchange|xyz:BX Blackstone|xyz:NIFTY Nifty 50|xyz:SNOW Snowflake|xyz:MELI MercadoLibre|xyz:ACN Accenture|xyz:APP AppLovin|xyz:KRW Korean won|xyz:DXY US dollar index|xyz:CORN Corn`
  .split(/[|\n]/).map((row) => { const i = row.indexOf(" "); return [row.slice(0, i), row.slice(i + 1)]; }));
const KINDS: Record<string, MarketKind> = { crypto: "crypto", stocks: "stock", preipo: "stock", indices: "index", commodities: "commodity", fx: "fx", forex: "fx", currencies: "fx" };

const info = async (body: object): Promise<any> => {
  const res = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Market list returned ${res.status}`);
  return res.json();
};
const hasLogo = (id: string) => existsSync(`public/markets/${id}.webp`) || existsSync(`dist/markets/${id}.webp`);

/**
 * Gives each feed a short id and never gives that id to another feed, even after a delisting. An open trade only knows
 * its market's id, so a reused id would price a $0.30 coin like an $800 stock.
 */
export function marketId(feed: string, ids: Map<string, string>): string {
  const known = ids.get(feed);
  if (known) return known;
  const symbol = feed.replace(/^xyz:/, ""), used = new Set(ids.values());
  let id = symbol; // STX is both Stacks and Seagate
  for (let i = 1; used.has(id); i++) id = `${symbol}-US${i > 1 ? i : ""}`;
  ids.set(feed, id);
  return id;
}

/** Every perp that is live on Hyperliquid's main exchange and its stock exchange, busiest first. */
export async function fetchMarkets(maxLeverage: number, ids: Map<string, string>): Promise<Market[]> {
  const [main, stocks, categories] = await Promise.all([info({ type: "metaAndAssetCtxs" }), info({ type: "metaAndAssetCtxs", dex: "xyz" }), info({ type: "perpCategories" }).catch(() => [])]);
  const kinds = new Map<string, string>(categories);
  const live = ([meta, ctxs]: any) => meta.universe.map((u: any, i: number) => ({ feed: u.name as string, gone: u.isDelisted, volume: Number(ctxs[i]?.dayNtlVlm) || 0, price: Number(ctxs[i]?.markPx) || 0 })).filter((x: any) => !x.gone && x.price > 0);
  return [...live(main), ...live(stocks)].map((x) => {
    const symbol = x.feed.replace(/^xyz:/, ""), id = marketId(x.feed, ids);
    const kind = x.feed.includes(":") ? KINDS[kinds.get(x.feed) ?? "stocks"] ?? "stock" : "crypto";
    return { market: { id, symbol, name: NAMES[x.feed] ?? symbol, kind, maxLeverage, feed: x.feed, logo: hasLogo(id) } satisfies Market, volume: x.volume };
  }).sort((a, b) => b.volume - a.volume).map((x) => x.market);
}
