// Correlation › Drivers' settings: its defaults and target choices, moved as they stood from pages/Correlation's
// DriverScanPanel (which reads them) into a module that imports nothing, so the connector's page list
// (server/mcp/pageTools.ts) can offer them without reaching the engine door.

/** What the factors are correlated with: the price, or its returns over 1, 5, 21 or 63 days. */
export const DRIVER_TARGET_MODES = [
  { value: "price", label: "Price" },
  { value: "1d", label: "1d Ret" },
  { value: "5d", label: "5d Ret" },
  { value: "21d", label: "21d Ret" },
  { value: "63d", label: "63d Ret" },
];

export const DRIVER_DEFAULTS = { ticker: "SPG", targetMode: "1d", includeMacro: true, includeBaskets: false, minObs: 60 };
/** The page's floor on minimum observations. */
export const DRIVER_MIN_OBS_FLOOR = 10;
