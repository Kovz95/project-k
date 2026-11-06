// The pair loop behind POST /api/pairs-screen. Takes date-index maps per leg, so
// a tile of a large group (blockA) and a whole small group run the same code.
import { engleGranger } from "./cointegration";
import { relMultipleZ, maSlopeState, type RelMultOpts, type MaStateOpts } from "./pairsScreenExtras";

export interface PairScreenInput {
  validTickers: string[];
  tickerDataA: Map<string, Map<number, number>>;
  tickerDataB: Map<string, Map<number, number>>;
  relData: Map<string, Map<number, number>>;
  nDates: number;
  /** Set on a tile: only pairs with one leg in here and one outside are scored. */
  blockA?: Set<string> | null;
  zWindow: number;
  betaLookback: number;
  spreadZWindow: number;
  olsResidWindow: number;
  relMult: RelMultOpts | null;
  maState: MaStateOpts | null;
}

export async function screenPairMaps(input: PairScreenInput): Promise<any[]> {
  const { validTickers, tickerDataA, tickerDataB, relData, nDates, blockA, zWindow, betaLookback, spreadZWindow, olsResidWindow, relMult, maState } = input;
  const results: any[] = [];

  // The full O(n²) screen with per-pair Engle-Granger runs for many
  // seconds on large universes — yield to the event loop periodically so
  // the server keeps serving other requests while it computes.
  let processedPairs = 0;

  for (let i = 0; i < validTickers.length; i++) {
    for (let j = i + 1; j < validTickers.length; j++) {
      if (blockA && !(blockA.has(validTickers[i]) && !blockA.has(validTickers[j]))) continue;
      if (++processedPairs % 25 === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      let tA = validTickers[i];
      let tB = validTickers[j];
      // Relative multiple first: with orient "cheapFirst" the pair is
      // flipped so A is the relatively cheap leg, and every stat below is
      // computed in that displayed orientation.
      let rel = relMult && relData.has(tA) && relData.has(tB)
        ? relMultipleZ(relData.get(tA)!, relData.get(tB)!, nDates, relMult.lookback)
        : null;
      if (rel && relMult!.orient === "cheapFirst" && rel.z > 0) {
        [tA, tB] = [tB, tA];
        rel = { ...rel, z: -rel.z, ratio: 1 / rel.ratio, pctile: 100 - rel.pctile, series: rel.series.map((v) => 1 / v) };
      }
      const mapA = tickerDataA.get(tA)!;
      const mapB = tickerDataB.get(tB)!;

      // Align on dates where both have values
      const valsA: number[] = [];
      const valsB: number[] = [];
      for (let k = 0; k < nDates; k++) {
        const a = mapA.get(k);
        const b = mapB.get(k);
        if (a !== undefined && b !== undefined && a > 0 && b > 0) {
          valsA.push(a);
          valsB.push(b);
        }
      }
      const nPts = valsA.length;
      if (nPts < Math.max(zWindow, 10)) continue;

      // ── Ratio & Log Ratio ──
      const lastRatio = valsA[nPts - 1] / valsB[nPts - 1];
      const logA: number[] = valsA.map(v => Math.log(v));
      const logB: number[] = valsB.map(v => Math.log(v));
      const logRatioArr: number[] = [];
      for (let k = 0; k < nPts; k++) logRatioArr.push(logA[k] - logB[k]);
      const lastLogRatio = logRatioArr[nPts - 1];

      // ── Raw Z-Score (rolling z of log ratio) ──
      let rawZ = 0;
      if (nPts >= zWindow) {
        let sum = 0, sumSq = 0;
        for (let k = nPts - zWindow; k < nPts; k++) {
          sum += logRatioArr[k];
          sumSq += logRatioArr[k] ** 2;
        }
        const mean = sum / zWindow;
        const variance = sumSq / zWindow - mean ** 2;
        const std = Math.sqrt(Math.max(0, variance));
        rawZ = std === 0 ? 0 : (lastLogRatio - mean) / std;
      }

      // ── Spread Z (dual-window: rolling beta on log prices + z-score) ──
      let lastSpreadZ: number | null = null;
      if (nPts >= betaLookback + spreadZWindow) {
        const rollingSpread: number[] = [];
        for (let k = betaLookback - 1; k < nPts; k++) {
          let sX = 0, sY = 0, sXY = 0, sXX = 0;
          for (let m = k - betaLookback + 1; m <= k; m++) {
            sX += logB[m]; sY += logA[m];
            sXY += logB[m] * logA[m]; sXX += logB[m] * logB[m];
          }
          const mX = sX / betaLookback;
          const mY = sY / betaLookback;
          const dXX = sXX - betaLookback * mX * mX;
          const dXY = sXY - betaLookback * mX * mY;
          const b = dXX === 0 ? 1 : dXY / dXX;
          rollingSpread.push(logA[k] - b * logB[k]);
        }
        if (rollingSpread.length >= spreadZWindow) {
          const end = rollingSpread.length;
          let sum = 0, sumSq = 0;
          for (let k = end - spreadZWindow; k < end; k++) {
            sum += rollingSpread[k];
            sumSq += rollingSpread[k] ** 2;
          }
          const mean = sum / spreadZWindow;
          const variance = sumSq / spreadZWindow - mean ** 2;
          const std = Math.sqrt(Math.max(0, variance));
          lastSpreadZ = std === 0 ? 0 : (rollingSpread[end - 1] - mean) / std;
        }
      }

      // ── OLS Residual Z (rolling OLS with intercept) ──
      let lastOlsResidZ: number | null = null;
      if (nPts >= olsResidWindow) {
        const k = nPts - 1; // compute for last point
        let sX = 0, sY = 0, sXY = 0, sXX = 0;
        for (let m = k - olsResidWindow + 1; m <= k; m++) {
          sX += logB[m]; sY += logA[m];
          sXY += logB[m] * logA[m]; sXX += logB[m] * logB[m];
        }
        const n = olsResidWindow;
        const mX = sX / n;
        const mY = sY / n;
        const dXX = sXX - n * mX * mX;
        const dXY = sXY - n * mX * mY;
        const beta = dXX === 0 ? 1 : dXY / dXX;
        const alpha = mY - beta * mX;
        // Compute residual std within window
        let sumResidSq = 0;
        for (let m = k - olsResidWindow + 1; m <= k; m++) {
          const resid = logA[m] - (alpha + beta * logB[m]);
          sumResidSq += resid * resid;
        }
        const residStd = Math.sqrt(sumResidSq / n);
        const currentResid = logA[k] - (alpha + beta * logB[k]);
        lastOlsResidZ = residStd === 0 ? 0 : currentResid / residStd;
      }

      // ── Correlation, Rolling Beta, Rolling R² (of log returns) ──
      const retA: number[] = [];
      const retB: number[] = [];
      for (let k = 1; k < nPts; k++) {
        retA.push(Math.log(valsA[k] / valsA[k - 1]));
        retB.push(Math.log(valsB[k] / valsB[k - 1]));
      }
      let corr = 0, lastBeta: number | null = null, lastR2: number | null = null;
      if (retA.length >= zWindow) {
        const rA = retA.slice(-zWindow);
        const rB = retB.slice(-zWindow);
        const mA = rA.reduce((s, v) => s + v, 0) / rA.length;
        const mB = rB.reduce((s, v) => s + v, 0) / rB.length;
        let covAB = 0, varAA = 0, varBB = 0;
        for (let k = 0; k < rA.length; k++) {
          const da = rA[k] - mA;
          const db = rB[k] - mB;
          covAB += da * db;
          varAA += da * da;
          varBB += db * db;
        }
        const denom = Math.sqrt(varAA * varBB);
        corr = denom === 0 ? 0 : covAB / denom;
        // Beta & R² from same window
        const ssXX = varBB; // sum of (rB - mean)^2
        const ssXY = covAB;
        const ssYY = varAA;
        lastBeta = ssXX === 0 ? 0 : ssXY / ssXX;
        lastR2 = (ssXX === 0 || ssYY === 0) ? 0 : (ssXY * ssXY) / (ssXX * ssYY);
      }

      // ── Beta-Adjusted Spread (full-sample OLS: log(A) = alpha + hedgeRatio * log(B)) ──
      let lastBetaAdjSpread: number | null = null;
      if (nPts >= 10) {
        let sX = 0, sY = 0, sXY = 0, sXX = 0;
        for (let k = 0; k < nPts; k++) {
          sX += logB[k]; sY += logA[k];
          sXY += logB[k] * logA[k]; sXX += logB[k] * logB[k];
        }
        const mX = sX / nPts;
        const mY = sY / nPts;
        const dXX = sXX - nPts * mX * mX;
        const dXY = sXY - nPts * mX * mY;
        const hedgeRatio = dXX === 0 ? 1 : dXY / dXX;
        const alpha = mY - hedgeRatio * mX;
        lastBetaAdjSpread = logA[nPts - 1] - hedgeRatio * logB[nPts - 1] - alpha;
      }

      // ── Half-life (from log ratio mean-reversion) ──
      let halfLife = NaN;
      if (nPts >= zWindow) {
        const windowLR = logRatioArr.slice(-zWindow);
        const meanLR = windowLR.reduce((s, v) => s + v, 0) / windowLR.length;
        const spreadArr = logRatioArr.map(v => v - meanLR);
        let sumX = 0, sumY = 0, sumXX = 0, sumXY = 0, n2 = 0;
        for (let k = 1; k < spreadArr.length; k++) {
          const x = spreadArr[k - 1];
          const y = spreadArr[k] - spreadArr[k - 1];
          sumX += x; sumY += y; sumXX += x * x; sumXY += x * y; n2++;
        }
        const b = (n2 * sumXY - sumX * sumY) / (n2 * sumXX - sumX * sumX);
        if (b < 0) halfLife = -Math.log(2) / b;
      }

      const r4 = (v: number) => Math.round(v * 10000) / 10000;

      // ── MA slope state on the screen ratio or the relative multiple ratio ──
      let ma = null as ReturnType<typeof maSlopeState>;
      if (maState) {
        const src = maState.source === "rel"
          ? rel?.series ?? null
          : valsA.map((v, k) => v / valsB[k]);
        if (src) ma = maSlopeState(src, maState);
      }

      // ── Engle-Granger cointegration test on full sample ──
      // Adds: adfPValue (lower = more cointegrated), ouHalfLife (days, on residuals),
      // hurstH (<0.5 mean-reverting), isCointegrated (adfPValue < 0.05).
      let adfPValue: number | null = null;
      let ouHalfLifeDays: number | null = null;
      let hurstH: number | null = null;
      let isCointegrated = false;
      if (nPts >= 60) {
        const eg = engleGranger(logA, logB);
        adfPValue = Math.round(eg.adfPValue * 10000) / 10000;
        ouHalfLifeDays = isNaN(eg.ouHalfLife) || eg.ouHalfLife <= 0 || eg.ouHalfLife > 9999
          ? null
          : Math.round(eg.ouHalfLife * 10) / 10;
        hurstH = Math.round(eg.hurstH * 1000) / 1000;
        isCointegrated = eg.isCointegrated;
      }

      results.push({
        tickerA: tA,
        tickerB: tB,
        ratio: r4(lastRatio),
        logRatio: r4(lastLogRatio),
        rawZ: r4(rawZ),
        spreadZ: lastSpreadZ !== null ? r4(lastSpreadZ) : null,
        olsResidZ: lastOlsResidZ !== null ? r4(lastOlsResidZ) : null,
        correlation: r4(corr),
        rollingBeta: lastBeta !== null ? r4(lastBeta) : null,
        rollingR2: lastR2 !== null ? r4(lastR2) : null,
        betaAdjSpread: lastBetaAdjSpread !== null ? r4(lastBetaAdjSpread) : null,
        halfLife: isNaN(halfLife) || halfLife < 0 || halfLife > 9999 ? null : Math.round(halfLife * 10) / 10,
        adfPValue,
        ouHalfLife: ouHalfLifeDays,
        hurstH,
        isCointegrated,
        dataPoints: nPts,
        ...(relMult ? {
          relZ: rel ? r4(rel.z) : null,
          relRatio: rel ? r4(rel.ratio) : null,
          relPctile: rel ? Math.round(rel.pctile * 10) / 10 : null,
          relN: rel ? rel.n : null,
        } : {}),
        ...(maState ? {
          maSlope: ma?.maSlope ?? null,
          maCurv: ma?.maCurv ?? null,
          maSlopeDir: ma?.maSlopeDir ?? null,
          maSlopeBarsAgo: ma?.maSlopeBarsAgo ?? null,
          maCurvDir: ma?.maCurvDir ?? null,
          maCurvBarsAgo: ma?.maCurvBarsAgo ?? null,
        } : {}),
      });
    }
  }

  return results;
}
