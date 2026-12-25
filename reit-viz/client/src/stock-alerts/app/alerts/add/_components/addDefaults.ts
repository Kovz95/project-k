// What Add Alert saves for a condition the user left at its defaults: the values
// the builder shows (ConditionBuilder.tsx). Its own file so
// reit-viz/scripts/ui-conditions-fixture.ts writes every condition exactly as the
// builder would, for the engine's ui_conditions_test.go.
import {
  convergePair,
  isConvergingSignal,
  type ConditionCategory,
  type ConditionParams,
} from "@/stock-alerts/app/alerts/add/_components/types";

/** Resolve params with the same defaults the UI displays, so "Add condition" saves what the user sees. */
export function resolveParamsForAdd(
  category: ConditionCategory,
  type: string,
  params: ConditionParams
): ConditionParams {
  const p = { ...params };
  if (category === "rsi") {
    p.rsiPeriod = p.rsiPeriod ?? 14;
    if (type === "rsi_oversold") p.oversoldLevel = p.oversoldLevel ?? 30;
    if (type === "rsi_overbought") p.overboughtLevel = p.overboughtLevel ?? 70;
    if (type === "rsi_level") {
      p.rsiLevel = p.rsiLevel ?? 50;
      p.rsiLevelOperator = p.rsiLevelOperator ?? ">";
      if (p.rsiLevelOperator === "between") p.rsiLevel2 = p.rsiLevel2 ?? 70;
    }
  }
  if (category === "moving_average") {
    if (type === "price_above_ma" || type === "price_below_ma" || type === "price_cross_above_ma" || type === "price_cross_below_ma") {
      p.maPeriod = p.maPeriod ?? 20;
      p.maType = p.maType ?? "SMA";
    }
    if (type === "price_near_ma") {
      p.maPeriod = p.maPeriod ?? 20;
      p.maType = p.maType ?? "SMA";
      p.maTolerancePct = p.maTolerancePct ?? 2;
    }
    if (type === "price_pct_from_ma") {
      p.maPeriod = p.maPeriod ?? 50;
      p.maType = p.maType ?? "SMA";
      p.maPctOperator = p.maPctOperator ?? ">";
      p.maPctLevel = p.maPctLevel ?? 5;
      if (p.maPctOperator === "between") p.maPctLevel2 = p.maPctLevel2 ?? 10;
    }
    if (type === "ma_crossover") {
      p.fastPeriod = p.fastPeriod ?? 10;
      p.slowPeriod = p.slowPeriod ?? 20;
    }
  }
  if (category === "volume") {
    p.volumeMultiplier = p.volumeMultiplier ?? 1.5;
  }
  if (category === "bollinger") {
    p.bbPeriod = p.bbPeriod ?? 20;
    p.bbStd = p.bbStd ?? 2;
  }
  if (category === "ma_slope_curve") {
    p.maSlopeMaType = p.maSlopeMaType ?? "EMA";
    p.maSlopePeriod = p.maSlopePeriod ?? 50;
    p.maSlopeLookback = p.maSlopeLookback ?? 3;
    p.maSlopeMeasure = p.maSlopeMeasure ?? "diff";
    p.maSlopeNormalization = p.maSlopeNormalization ?? "ma";
    p.maSlopeThresholdMode = p.maSlopeThresholdMode ?? "mad";
    p.maSlopeThresholdK = p.maSlopeThresholdK ?? 0.3;
    p.maSlopeTCrit = p.maSlopeTCrit ?? 2;
    p.maSlopeConfirmBars = p.maSlopeConfirmBars ?? 1;
    p.maSlopeMinBarsBetween = p.maSlopeMinBarsBetween ?? 5;
    p.maSlopeDetectCurvature = p.maSlopeDetectCurvature ?? true;
    p.maSlopeTrendFilter = p.maSlopeTrendFilter ?? "off";
    if (type === "slope_level") {
      p.maSlopeOperator = p.maSlopeOperator ?? ">";
      p.maSlopeLevel = p.maSlopeLevel ?? 0;
      if (p.maSlopeOperator === "between") p.maSlopeLevel2 = p.maSlopeLevel2 ?? 0;
    }
  }
  if (category === "donchian") {
    p.donchianLength = p.donchianLength ?? 20;
    p.donchianOffset = p.donchianOffset ?? 0;
  }
  if (category === "zscore") {
    p.maInputSource = p.maInputSource ?? "RSI";
    p.zScoreLookback = p.zScoreLookback ?? 20;
    p.zsOperator = p.zsOperator ?? ">";
    p.zsLevel = p.zsLevel ?? 2;
    if (p.zsOperator === "between") p.zsLevel2 = p.zsLevel2 ?? -2;
  }
  if (category === "rolling_median") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.rmedLookback = p.rmedLookback ?? 20;
  }
  if (category === "mad") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.madLookback = p.madLookback ?? 20;
    if (type === "mad_compare") {
      p.madOperator = p.madOperator ?? ">";
      p.madLevel = p.madLevel ?? 0;
      if (p.madOperator === "between") p.madLevel2 = p.madLevel2 ?? 0;
    }
  }
  if (category === "robust_zscore") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.rzLookback = p.rzLookback ?? 20;
    if (type === "rz_compare") {
      p.rzOperator = p.rzOperator ?? ">";
      p.rzLevel = p.rzLevel ?? 2;
      if (p.rzOperator === "between") p.rzLevel2 = p.rzLevel2 ?? -2;
    } else {
      // Cross-below defaults to the downside band (−2σ); cross-above to +2σ.
      p.rzLevel = p.rzLevel ?? (type === "rz_cross_below" ? -2 : 2);
    }
  }
  if (category === "skew") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.skewLookback = p.skewLookback ?? 20;
    if (type === "skew_level") {
      p.skewOperator = p.skewOperator ?? ">";
      p.skewLevel = p.skewLevel ?? 0;
      if (p.skewOperator === "between") p.skewLevel2 = p.skewLevel2 ?? 0;
    }
  }
  if (category === "kurtosis") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.kurtLookback = p.kurtLookback ?? 20;
    if (type === "kurt_high") p.kurtLevel = p.kurtLevel ?? 1;
    if (type === "kurt_level") {
      p.kurtOperator = p.kurtOperator ?? ">";
      p.kurtLevel = p.kurtLevel ?? 1;
      if (p.kurtOperator === "between") p.kurtLevel2 = p.kurtLevel2 ?? 1;
    }
  }
  if (category === "winsor_zscore") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.wzLookback = p.wzLookback ?? 20;
    p.wzLimit = p.wzLimit ?? 0.05;
    if (type === "wz_compare") {
      p.wzOperator = p.wzOperator ?? ">";
      p.wzLevel = p.wzLevel ?? 2;
      if (p.wzOperator === "between") p.wzLevel2 = p.wzLevel2 ?? -2;
    } else {
      // Cross-below defaults to the downside band (−2σ); cross-above to +2σ.
      p.wzLevel = p.wzLevel ?? (type === "wz_cross_below" ? -2 : 2);
    }
  }
  if (category === "entropy") {
    p.maInputSource = p.maInputSource ?? "Close";
    p.entLookback = p.entLookback ?? 20;
    p.entBins = p.entBins ?? 8;
    if (type === "ent_high") p.entLevel = p.entLevel ?? 0.8;
    if (type === "ent_low") p.entLevel = p.entLevel ?? 0.2;
    if (type === "ent_level") {
      p.entOperator = p.entOperator ?? ">";
      p.entLevel = p.entLevel ?? 0.8;
      if (p.entOperator === "between") p.entLevel2 = p.entLevel2 ?? 0.8;
    }
  }
  if (category === "ichimoku") {
    p.ichConversion = p.ichConversion ?? 9;
    p.ichBase = p.ichBase ?? 26;
    p.ichSpanB = p.ichSpanB ?? 52;
    p.ichDisplacement = p.ichDisplacement ?? 26;
  }
  if (category === "pivot_sr") {
    p.pivotLeftBars = p.pivotLeftBars ?? 5;
    p.pivotRightBars = p.pivotRightBars ?? 5;
    p.pivotProximity = p.pivotProximity ?? 1.0;
    p.pivotBuffer = p.pivotBuffer ?? 0.5;
  }
  if (category === "trend_magic") {
    p.tmCciPeriod = p.tmCciPeriod ?? 20;
    p.tmAtrMult = p.tmAtrMult ?? 1.0;
    p.tmAtrPeriod = p.tmAtrPeriod ?? 5;
  }
  if (category === "supertrend") {
    p.supertrendPeriod = p.supertrendPeriod ?? 10;
    p.supertrendMultiplier = p.supertrendMultiplier ?? 3;
    p.supertrendUseHl2 = p.supertrendUseHl2 ?? true;
    p.supertrendUseAtr = p.supertrendUseAtr ?? true;
  }
  if (category === "obv_macd") {
    p.obvWindowLen = p.obvWindowLen ?? 28;
    p.obvVLen = p.obvVLen ?? 14;
    p.obvLen = p.obvLen ?? 1;
    p.obvMaType = p.obvMaType ?? "DEMA";
    p.obvMaLen = p.obvMaLen ?? 9;
    p.obvSlowLen = p.obvSlowLen ?? 26;
    p.obvSlopeLen = p.obvSlopeLen ?? 2;
    p.obvP = p.obvP ?? 1.0;
  }
  if (category === "sar") {
    p.sarAcceleration = p.sarAcceleration ?? 0.02;
    p.sarMaxAcceleration = p.sarMaxAcceleration ?? 0.2;
  }
  if (category === "harsi_charts") {
    p.harsiChartsPeriod = p.harsiChartsPeriod ?? 14;
    p.harsiChartsSmoothing = p.harsiChartsSmoothing ?? 1;
    if (type === "harsi_charts_level") {
      p.harsiChartsOperator = p.harsiChartsOperator ?? "<";
      p.harsiChartsLevel = p.harsiChartsLevel ?? -20;
      p.harsiChartsLevel2 = p.harsiChartsLevel2 ?? 20;
    }
  }
  if (category === "harsi") {
    p.harsiPeriod = p.harsiPeriod ?? 14;
    p.harsiSmoothing = p.harsiSmoothing ?? 1;
    if (type === "harsi_ma_compare" || type === "harsi_above_ma" || type === "harsi_below_ma") {
      p.harsiMaType = p.harsiMaType ?? "EMA";
      p.harsiMaPeriod = p.harsiMaPeriod ?? 9;
    }
    if (type === "harsi_ma_compare") {
      p.harsiMaOperator = p.harsiMaOperator ?? ">";
      p.harsiMaValue = p.harsiMaValue ?? 0;
    }
    if (type === "harsi_rsi_level") {
      p.harsiRsiOperator = p.harsiRsiOperator ?? "between";
      p.harsiRsiLevel = p.harsiRsiLevel ?? -20;
      p.harsiRsiLevel2 = p.harsiRsiLevel2 ?? 20;
    }
  }
  if (category === "ma_zscore") {
    p.maZScoreThreshold = p.maZScoreThreshold ?? 2;
    p.maZScoreMaLength = p.maZScoreMaLength ?? 20;
    p.maZScoreMaType = p.maZScoreMaType ?? "SMA";
    p.maZScoreMeanWindow = p.maZScoreMeanWindow ?? (p.maZScoreMaLength ?? 20);
    p.maZScoreStdWindow = p.maZScoreStdWindow ?? (p.maZScoreMeanWindow ?? p.maZScoreMaLength ?? 20);
    p.maZScorePriceCol = p.maZScorePriceCol ?? "Close";
    p.maZScoreUsePercent = p.maZScoreUsePercent ?? true;
    p.maZScoreOperator = p.maZScoreOperator ?? ">";
    if (p.maZScoreOperator === "between") p.maZScoreThreshold2 = p.maZScoreThreshold2 ?? 2;
  }
  if (category === "ewo") {
    p.ewoSma1Length = p.ewoSma1Length ?? 5;
    p.ewoSma2Length = p.ewoSma2Length ?? 35;
    p.ewoSource = p.ewoSource ?? "Close";
    p.ewoUsePercent = p.ewoUsePercent ?? true;
    p.ewoOperator = p.ewoOperator ?? ">";
    p.ewoValue = p.ewoValue ?? 0;
    if (p.ewoOperator === "between") p.ewoValue2 = p.ewoValue2 ?? 0;
  }
  if (category === "roc") {
    p.rocPeriod = p.rocPeriod ?? 12;
    p.rocLevel = p.rocLevel ?? 0;
    p.rocOperator = p.rocOperator ?? ">";
    if (p.rocOperator === "between") p.rocLevel2 = p.rocLevel2 ?? 0;
  }
  if (category === "willr") p.willrPeriod = p.willrPeriod ?? 14;
  if (category === "cci") {
    p.cciPeriod = p.cciPeriod ?? 20;
    p.cciOperator = p.cciOperator ?? ">";
    p.cciLevel = p.cciLevel ?? 100;
    if (p.cciOperator === "between") p.cciLevel2 = p.cciLevel2 ?? 100;
  }
  if (category === "atr") {
    p.atrPeriod = p.atrPeriod ?? 14;
    p.atrValue = p.atrValue ?? 2;
    p.atrOperator = p.atrOperator ?? ">";
    if (p.atrOperator === "between") p.atrValue2 = p.atrValue2 ?? 2;
  }
  if (category === "slow_stoch") {
    p.slowStochSmoothK = p.slowStochSmoothK ?? 14;
    p.slowStochSmoothD = p.slowStochSmoothD ?? 3;
    if (type === "slow_stoch_k_compare" || type === "slow_stoch_d_compare") {
      p.slowStochOperator = p.slowStochOperator ?? "<";
      p.slowStochLevel = p.slowStochLevel ?? 20;
    }
    if (
      type.includes("cross_above_oversold") ||
      type.includes("cross_below_oversold")
    ) {
      p.slowStochOversoldLevel = p.slowStochOversoldLevel ?? 20;
    }
    if (
      type.includes("cross_above_overbought") ||
      type.includes("cross_below_overbought")
    ) {
      p.slowStochOverboughtLevel = p.slowStochOverboughtLevel ?? 80;
    }
  }
  if (category === "kalman_roc_stoch") {
    p.krsMaType = p.krsMaType ?? "TEMA";
    p.krsSmoothLen = p.krsSmoothLen ?? 12;
    p.krsLsmaOff = p.krsLsmaOff ?? 0;
    p.krsKalSrc = p.krsKalSrc ?? "Close";
    p.krsSharp = p.krsSharp ?? 25.0;
    p.krsKPeriod = p.krsKPeriod ?? 1.0;
    p.krsRocLen = p.krsRocLen ?? 9;
    p.krsStochLen = p.krsStochLen ?? 14;
    p.krsSmoothK = p.krsSmoothK ?? 1;
    p.krsSmoothD = p.krsSmoothD ?? 3;
  }
  if (category === "auto_trendline") {
    p.autoTrendlineLength = p.autoTrendlineLength ?? 8;
  }
  if (category === "macd_sr") {
    p.macdSrFast = p.macdSrFast ?? 12;
    p.macdSrSlow = p.macdSrSlow ?? 26;
    p.macdSrSignal = p.macdSrSignal ?? 9;
    p.macdSrLookback = p.macdSrLookback ?? 6;
    p.macdSrMaType = p.macdSrMaType ?? "EMA";
    p.macdSrSignalMaType = p.macdSrSignalMaType ?? "EMA";
    if (type === "near_support" || type === "near_resistance") {
      p.macdSrDistPct = p.macdSrDistPct ?? 1.0;
    }
    if (type === "has_support" || type === "has_resistance") {
      p.macdSrMinLevels = p.macdSrMinLevels ?? 1;
    }
  }
  if (category === "kalman") {
    p.kalmanSharp = p.kalmanSharp ?? 25;
    p.kalmanKPeriod = p.kalmanKPeriod ?? 1;
  }
  if (category === "vwap") {
    p.vwapPeriod = p.vwapPeriod ?? 20;
  }
  if (category === "keltner") {
    p.keltnerPeriod = p.keltnerPeriod ?? 20;
    p.keltnerMult = p.keltnerMult ?? 2;
    p.keltnerAtrPeriod = p.keltnerAtrPeriod ?? 10;
  }
  if (category === "trix") {
    p.trixPeriod = p.trixPeriod ?? 15;
    if (type === "trix_level") {
      p.trixOperator = p.trixOperator ?? ">";
      p.trixLevel = p.trixLevel ?? 0;
      if (p.trixOperator === "between") p.trixLevel2 = p.trixLevel2 ?? 0;
    }
  }
  if (category === "ppo") {
    p.ppoFast = p.ppoFast ?? 12;
    p.ppoSlow = p.ppoSlow ?? 26;
    if (type === "ppo_level") {
      p.ppoOperator = p.ppoOperator ?? ">";
      p.ppoLevel = p.ppoLevel ?? 0;
      if (p.ppoOperator === "between") p.ppoLevel2 = p.ppoLevel2 ?? 0;
    }
  }
  if (category === "ult_osc") {
    p.ultP1 = p.ultP1 ?? 7;
    p.ultP2 = p.ultP2 ?? 14;
    p.ultP3 = p.ultP3 ?? 28;
    if (type === "ult_level") {
      p.ultOperator = p.ultOperator ?? ">";
      p.ultLevel = p.ultLevel ?? 50;
      if (p.ultOperator === "between") p.ultLevel2 = p.ultLevel2 ?? 50;
    }
  }
  if (category === "cmf") {
    p.cmfPeriod = p.cmfPeriod ?? 20;
    if (type === "cmf_level") {
      p.cmfOperator = p.cmfOperator ?? ">";
      p.cmfLevel = p.cmfLevel ?? 0.1;
      if (p.cmfOperator === "between") p.cmfLevel2 = p.cmfLevel2 ?? 0.1;
    }
  }
  if (category === "chaikin_osc") {
    p.chaikinFast = p.chaikinFast ?? 3;
    p.chaikinSlow = p.chaikinSlow ?? 10;
  }
  if (category === "vortex") {
    p.vortexPeriod = p.vortexPeriod ?? 14;
  }
  if (category === "choppiness") {
    p.choppinessPeriod = p.choppinessPeriod ?? 14;
    if (type === "chop_level") {
      p.chopOperator = p.chopOperator ?? ">";
      p.chopLevel = p.chopLevel ?? 50;
      if (p.chopOperator === "between") p.chopLevel2 = p.chopLevel2 ?? 50;
    }
  }
  if (category === "fisher") {
    p.fisherPeriod = p.fisherPeriod ?? 9;
    if (type === "fisher_level") {
      p.fisherOperator = p.fisherOperator ?? ">";
      p.fisherLevel = p.fisherLevel ?? 0;
      if (p.fisherOperator === "between") p.fisherLevel2 = p.fisherLevel2 ?? 0;
    }
  }
  if (category === "connors_rsi") {
    p.connorsRsiP = p.connorsRsiP ?? 3;
    p.connorsStreakP = p.connorsStreakP ?? 2;
    p.connorsRankP = p.connorsRankP ?? 100;
    if (type === "connors_level") {
      p.connorsOperator = p.connorsOperator ?? ">";
      p.connorsLevel = p.connorsLevel ?? 50;
      if (p.connorsOperator === "between") p.connorsLevel2 = p.connorsLevel2 ?? 50;
    }
  }
  if (category === "adx") {
    p.adxPeriod = p.adxPeriod ?? 14;
    if (type === "adx_level") {
      p.adxOperator = p.adxOperator ?? ">";
      p.adxLevel = p.adxLevel ?? 25;
      if (p.adxOperator === "between") p.adxLevel2 = p.adxLevel2 ?? 25;
    }
  }
  if (category === "stochastic") {
    p.stochFastK = p.stochFastK ?? 5;
    p.stochSlowK = p.stochSlowK ?? 3;
    p.stochSlowD = p.stochSlowD ?? 3;
    if (type === "k_level") {
      p.stochOperator = p.stochOperator ?? ">";
      p.stochLevel = p.stochLevel ?? 80;
      if (p.stochOperator === "between") p.stochLevel2 = p.stochLevel2 ?? 80;
    }
  }
  if (category === "mfi") {
    p.mfiPeriod = p.mfiPeriod ?? 14;
    if (type === "mfi_level" || type === "cross_above_level" || type === "cross_below_level") {
      p.mfiLevel = p.mfiLevel ?? 80;
    }
    if (type === "mfi_level") {
      p.mfiOperator = p.mfiOperator ?? ">";
      if (p.mfiOperator === "between") p.mfiLevel2 = p.mfiLevel2 ?? 80;
    }
  }
  if (category === "cmo") {
    p.cmoPeriod = p.cmoPeriod ?? 14;
    if (type === "cmo_level") {
      p.cmoOperator = p.cmoOperator ?? ">";
      p.cmoLevel = p.cmoLevel ?? 50;
      if (p.cmoOperator === "between") p.cmoLevel2 = p.cmoLevel2 ?? 50;
    }
  }
  if (category === "momentum") {
    p.momPeriod = p.momPeriod ?? 10;
    if (type === "mom_level") {
      p.momOperator = p.momOperator ?? ">";
      p.momLevel = p.momLevel ?? 0;
      if (p.momOperator === "between") p.momLevel2 = p.momLevel2 ?? 0;
    }
  }
  if (category === "aroon") {
    p.aroonPeriod = p.aroonPeriod ?? 14;
    if (type === "aroon_level") {
      p.aroonOperator = p.aroonOperator ?? ">";
      p.aroonLevel = p.aroonLevel ?? 0;
      if (p.aroonOperator === "between") p.aroonLevel2 = p.aroonLevel2 ?? 0;
    }
  }
  if (category === "percent_rank") {
    p.prLookback = p.prLookback ?? 252;
    if (type === "pr_level") {
      p.prOperator = p.prOperator ?? ">";
      p.prLevel = p.prLevel ?? 80;
      if (p.prOperator === "between") p.prLevel2 = p.prLevel2 ?? 80;
    }
    if (type === "pr_cross_above_level") p.prLevel = p.prLevel ?? 80;
    if (type === "pr_cross_below_level") p.prLevel = p.prLevel ?? 20;
  }
  if (category === "percentile") {
    p.pctlLookback = p.pctlLookback ?? 252;
    p.pctlMethod = p.pctlMethod ?? "linear";
    const dflt =
      type === "pctl_value"
        ? 50
        : type === "pctl_price_below_lower" || type === "pctl_price_cross_below_lower"
          ? 20
          : 80;
    p.pctlPercentile = p.pctlPercentile ?? dflt;
  }
  if (category === "coppock") {
    p.coppockWma = p.coppockWma ?? 10;
    p.coppockRoc1 = p.coppockRoc1 ?? 14;
    p.coppockRoc2 = p.coppockRoc2 ?? 11;
  }
  if (category === "elder_ray") {
    p.elderPeriod = p.elderPeriod ?? 13;
  }
  if (category === "klinger") {
    p.klingerFast = p.klingerFast ?? 34;
    p.klingerSlow = p.klingerSlow ?? 55;
    p.klingerSignal = p.klingerSignal ?? 13;
  }
  if (category === "td_demarker") {
    p.demarkerPeriod = p.demarkerPeriod ?? 13;
    p.demarkerOverbought = p.demarkerOverbought ?? 0.7;
    p.demarkerOversold = p.demarkerOversold ?? 0.3;
  }
  if (category === "td_rei") {
    p.reiPeriod = p.reiPeriod ?? 5;
    p.reiOverbought = p.reiOverbought ?? 40;
    p.reiOversold = p.reiOversold ?? -40;
    p.reiFilter = p.reiFilter ?? "demark";
  }
  if (category === "td_sequential") {
    p.seqSetupCount = p.seqSetupCount ?? 8;
    p.seqCountdownCount = p.seqCountdownCount ?? 12;
    p.seqDeferral = p.seqDeferral ?? "bar8";
  }
  if (category === "td_tdst") {
    p.tdstHL = p.tdstHL ?? "bar";
  }
  if (category === "td_combo") {
    p.comboCount = p.comboCount ?? 12;
  }
  // Each level type saves its operator and level, so the saved condition is what the builder showed.
  const level = (op: keyof ConditionParams, lv: keyof ConditionParams, lv2: keyof ConditionParams, dOp: string, dLevel: number, dLevel2: number) => {
    const q = p as Record<string, unknown>;
    q[op] = q[op] ?? dOp;
    q[lv] = q[lv] ?? dLevel;
    if (q[op] === "between") q[lv2] = q[lv2] ?? dLevel2;
  };
  if (category === "bb_pctb") {
    p.pctbPeriod = p.pctbPeriod ?? 20;
    p.pctbStd = p.pctbStd ?? 2;
    if (type === "pctb_level") level("pctbOperator", "pctbLevel", "pctbLevel2", "<", 0.2, 0.8);
  }
  if (category === "bb_width") {
    p.bbwPeriod = p.bbwPeriod ?? 20;
    p.bbwStd = p.bbwStd ?? 2;
    if (type === "bbw_level") level("bbwOperator", "bbwLevel", "bbwLevel2", "<", 10, 20);
  }
  if (category === "drawdown") {
    p.ddWindow = p.ddWindow ?? 252;
    if (type === "dd_level") level("ddOperator", "ddLevel", "ddLevel2", "<", -20, -10);
  }
  if (category === "eff_ratio") {
    p.erPeriod = p.erPeriod ?? 20;
    if (type === "er_level") level("erOperator", "erLevel", "erLevel2", ">", 0.5, 0.8);
  }
  if (category === "vhf") {
    p.vhfPeriod = p.vhfPeriod ?? 28;
    if (type === "vhf_level") level("vhfOperator", "vhfLevel", "vhfLevel2", ">", 0.35, 0.5);
  }
  if (category === "minmax") {
    p.mmWindow = p.mmWindow ?? 63;
    if (type === "mm_level") level("mmOperator", "mmLevel", "mmLevel2", ">", 50, 80);
  }
  if (category === "iqr_pos") {
    p.iqrWindow = p.iqrWindow ?? 63;
    if (type === "iqr_level") level("iqrOperator", "iqrLevel", "iqrLevel2", ">", 150, 250);
  }
  if (category === "rank_roc") {
    p.rrWindow = p.rrWindow ?? 63;
    p.rrLookback = p.rrLookback ?? 10;
    if (type === "rr_level") level("rrOperator", "rrLevel", "rrLevel2", ">", 30, 60);
  }
  if (category === "pctl_disp") {
    p.pdWindow = p.pdWindow ?? 63;
    p.pdUpper = p.pdUpper ?? 90;
    p.pdLower = p.pdLower ?? 10;
    if (type === "pd_level") level("pdOperator", "pdLevel", "pdLevel2", "<", 10, 20);
  }
  if (category === "persistence") {
    p.psWindow = p.psWindow ?? 63;
    p.psPct = p.psPct ?? 20;
    if (type === "ps_level") level("psOperator", "psLevel", "psLevel2", ">=", 10, 20);
  }
  if (category === "reg_slope") {
    p.rslWindow = p.rslWindow ?? 63;
    if (type === "rsl_level") level("rslOperator", "rslLevel", "rslLevel2", ">", 20, 50);
  }
  if (category === "reg_resid") {
    p.resWindow = p.resWindow ?? 63;
    if (type === "res_level") level("resOperator", "resLevel", "resLevel2", "<", -5, 5);
  }
  if (category === "hurst") {
    p.hurstWindow = p.hurstWindow ?? 252;
    if (type === "hurst_level") level("hurstOperator", "hurstLevel", "hurstLevel2", ">", 0.6, 0.8);
  }
  if (category === "half_life") {
    p.hlfWindow = p.hlfWindow ?? 126;
    if (type === "hlf_level") level("hlfOperator", "hlfLevel", "hlfLevel2", "<", 30, 60);
  }
  if (category === "autocorr") {
    p.acSource = p.acSource ?? "returns";
    p.acLag = p.acLag ?? 6;
    p.acWindow = p.acWindow ?? 63;
    p.acRsiPeriod = p.acRsiPeriod ?? 14;
    if (type === "ac_level") level("acOperator", "acLevel", "acLevel2", "<", -0.2, 0.2);
  }
  if (category === "trend_template") {
    p.ttFrame = p.ttFrame ?? "daily";
    p.ttAboveLow = p.ttAboveLow ?? 30;
    p.ttWithinHigh = p.ttWithinHigh ?? 25;
    p.ttSlopeMonths = p.ttSlopeMonths ?? 1;
    if (type === "tt_level") level("ttOperator", "ttLevel", "ttLevel2", ">=", 6, 7);
  }
  if (category === "heikin_ashi") {
    p.haSmooth = p.haSmooth ?? "none";
    if (p.haSmooth !== "none") p.haPeriod = p.haPeriod ?? 10;
    if (type === "ha_streak_green" || type === "ha_streak_red") p.haStreak = p.haStreak ?? 3;
  }
  if (category === "trendlines_v2") {
    p.tl2Period = p.tl2Period ?? 20;
    p.tl2Pivots = p.tl2Pivots ?? 3;
    if (type === "tl2_near_support" || type === "tl2_near_resistance") p.tl2Pct = p.tl2Pct ?? 2;
  }
  if (category === "valuation") {
    // The key comes from the name's own list (ValuationFields); P/FFO (FY1) is the REIT workbook's usual one. The
    // value compared with is typed (none: nothing is written). Own history: 3 years of daily bars unless the builder
    // set it for its timeframe (valuationBarsPerYear).
    p.valKey = p.valKey ?? "p_ffo_fy1";
    if (type === "val_above_avg" || type === "val_below_avg") p.valAvgBars = p.valAvgBars ?? 200;
    if (type.startsWith("val_z_") || type.startsWith("val_pctile_")) {
      p.valYears = p.valYears ?? 3;
      p.valLookback = p.valLookback ?? p.valYears * 252;
    }
    if (type === "val_z_above") p.valZ = p.valZ ?? 2;
    if (type === "val_z_below") p.valZ = p.valZ ?? -2;
    if (type === "val_pctile_above") p.valPctile = p.valPctile ?? 80;
    if (type === "val_pctile_below") p.valPctile = p.valPctile ?? 20;
    if (type === "val_change_above" || type === "val_change_below") {
      p.valChangeBars = p.valChangeBars ?? 20;
      p.valChangePct = p.valChangePct ?? (type === "val_change_above" ? 10 : -10);
    }
  }
  if (category === "kalman_trend") {
    p.ktWindow = p.ktWindow ?? 60;
    if (type === "kt_above_upper" || type === "kt_below_lower") p.ktBand = p.ktBand ?? 2;
    if (type === "kt_above_trend" || type === "kt_below_trend") p.ktPct = p.ktPct ?? 2;
  }
  if (category === "major_levels") {
    p.majorMinTurns = p.majorMinTurns ?? 2;
    p.majorYears = p.majorYears ?? 5;
    p.majorSwingAtr = p.majorSwingAtr ?? 0;
    if (type === "major_room_up") p.majorRatio = p.majorRatio ?? 2;
    else p.majorPct = p.majorPct ?? 2;
  }
  if (category === "harsi_mtf") {
    p.harsiDecPeriod = p.harsiDecPeriod ?? 7;
    p.harsiDecMinHistory = p.harsiDecMinHistory ?? 252;
    p.harsiDecFrame = p.harsiDecFrame ?? "daily";
    p.harsiDecLevel = p.harsiDecLevel ?? (type === "harsi_decile_low" ? 2 : 9);
  }
  if (category === "bases") {
    p.baseMinBars = p.baseMinBars ?? 126;
    p.baseTightness = p.baseTightness ?? 50;
    p.baseMaxHeight = p.baseMaxHeight ?? 40;
    if (type === "base_long") p.baseLength = p.baseLength ?? 252;
    if (type === "base_near_top" || type === "base_near_bottom") p.basePct = p.basePct ?? 2;
  }
  if (category === "cusum") {
    p.cusumK = p.cusumK ?? 0.5;
    p.cusumH = p.cusumH ?? 5;
    p.cusumBase = p.cusumBase ?? 100;
  }
  if (category === "fibonacci") {
    p.fibLookback = p.fibLookback ?? 252;
    if (type === "fib_depth_level") level("fibOperator", "fibLevel", "fibLevel2", ">=", 61.8, 78.6);
    if (type === "fib_nearest") p.fibRatio = p.fibRatio ?? "0.618";
  }
  if (category === "frac_diff") {
    p.fdD = p.fdD ?? 0.4;
    p.fdBars = p.fdBars ?? 5;
    if (type === "fd_level") level("fdOperator", "fdLevel", "fdLevel2", ">", 0.3, 0.5);
  }
  if (category === "hist_vol") {
    p.hvPeriod = p.hvPeriod ?? 20;
    p.hvAnnual = p.hvAnnual ?? 252;
    if (type === "hv_level") {
      p.hvOperator = p.hvOperator ?? ">";
      p.hvLevel = p.hvLevel ?? 30;
      if (p.hvOperator === "between") p.hvLevel2 = p.hvLevel2 ?? 60;
    }
  }
  if (category === "squeeze") {
    p.sqBbLength = p.sqBbLength ?? 20;
    p.sqBbMult = p.sqBbMult ?? 2;
    p.sqKcLength = p.sqKcLength ?? 20;
    p.sqKcMult = p.sqKcMult ?? 1.5;
  }
  if (category === "indicator_cross") {
    p.crossLeftInd = p.crossLeftInd ?? "RSI";
    p.crossLeftPeriod = p.crossLeftPeriod ?? 14;
    p.crossRightMode = p.crossRightMode ?? "value";
    p.crossRightValue = p.crossRightValue ?? 30;
    p.crossRightInd = p.crossRightInd ?? "SMA";
    p.crossRightPeriod = p.crossRightPeriod ?? 50;
  }
  if (category === "converging") {
    p.convLeftInd = p.convLeftInd ?? "Close";
    p.convLeftPeriod = p.convLeftPeriod ?? 14;
    p.convRightMode = p.convRightMode ?? "indicator";
    p.convRightInd = p.convRightInd ?? "SMA";
    p.convRightPeriod = p.convRightPeriod ?? 200;
    p.convRightValue = p.convRightValue ?? 0;
  }
  if (isConvergingSignal(category, type)) {
    p.convWindow = p.convWindow ?? 3;
    if (convergePair(category, type, p)?.relative) p.convMaxRelGap = p.convMaxRelGap ?? 0.2;
    else p.convWithinBars = p.convWithinBars ?? 5;
    if (category === "moving_average") {
      p.maType = p.maType ?? "SMA";
      p.maPeriod = p.maPeriod ?? 200;
    }
  }
  if (category === "rolling_extreme") {
    p.reInd = p.reInd ?? "Close";
    p.rePeriod = p.rePeriod ?? 14;
    p.reLookback = p.reLookback ?? 20;
  }
  if (category === "indicator_trend") {
    p.itInd = p.itInd ?? "RSI";
    p.itPeriod = p.itPeriod ?? 14;
    p.itLength = p.itLength ?? 3;
    if (type === "change_level") {
      p.itOperator = p.itOperator ?? ">";
      p.itLevel = p.itLevel ?? 0;
      if (p.itOperator === "between") p.itLevel2 = p.itLevel2 ?? 0;
    }
  }
  if (category === "arithmetic") {
    p.arithLeftInd = p.arithLeftInd ?? "Close";
    p.arithLeftPeriod = p.arithLeftPeriod ?? 20;
    p.arithOp = p.arithOp ?? "-";
    p.arithRightMode = p.arithRightMode ?? "indicator";
    p.arithRightInd = p.arithRightInd ?? "SMA";
    p.arithRightPeriod = p.arithRightPeriod ?? 20;
    p.arithRightValue = p.arithRightValue ?? 0;
    p.arithCmpOperator = p.arithCmpOperator ?? ">";
    p.arithLevel = p.arithLevel ?? 0;
    if (p.arithCmpOperator === "between") p.arithLevel2 = p.arithLevel2 ?? 0;
  }
  if (category === "indicator_response") {
    p.irInd = p.irInd ?? "HARSI RSI";
    p.irPeriod = p.irPeriod ?? 14;
    p.irHistory = p.irHistory ?? 500;
    p.irReversal = p.irReversal ?? 0;
    const dflt: Record<string, [string, number]> = {
      response_pctile: ["<", 20],
      response_ratio: ["<", 0.5],
      leg_price_pct: ["<", 0],
      leg_move: [">", 10],
      leg_analogs: [">=", 5],
    };
    const [op, level] = dflt[type] ?? ["<", 0];
    p.irOperator = p.irOperator ?? op;
    p.irLevel = p.irLevel ?? level;
    if (p.irOperator === "between") p.irLevel2 = p.irLevel2 ?? level;
  }
  if (category === "event_timing") {
    p.etLeftInd = p.etLeftInd ?? "RSI";
    p.etLeftPeriod = p.etLeftPeriod ?? 14;
    p.etRightMode = p.etRightMode ?? "value";
    p.etRightValue = p.etRightValue ?? (type === "bars_since_cross_below" ? 70 : 30);
    p.etRightInd = p.etRightInd ?? "SMA";
    p.etRightPeriod = p.etRightPeriod ?? 50;
    p.etTrendLength = p.etTrendLength ?? 1;
    p.etOperator = p.etOperator ?? "<";
    p.etCount = p.etCount ?? 5;
    if (p.etOperator === "between") p.etCount2 = p.etCount2 ?? 10;
  }
  return p;
}
