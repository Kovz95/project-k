// Ported from stockalert/apps/ui/web/actions/portfolio-actions.ts (the Next UI, deleted in P8 Step 5).
import { alertClient } from "../channel";
import {
  PortfolioImportMode,
  type ImportPortfolioCsvResponse,
  type PortfolioImportRow,
} from "../gen/alert/v1/alert";
import { isDiscordWebhookUrl, portfolioView, portfolioViewOf, webhookToWrite, type PortfolioView } from "../portfolioView";

export type { PortfolioView } from "../portfolioView";

const MAX_PORTFOLIO_IMPORT_ROWS = 1000;

export type PortfolioCsvImportMode = "holdings" | "pairs";

export type ImportPortfolioCsvSummaryResult = {
  rowsReceived: number;
  holdingsAdded: number;
  pairsAdded: number;
  duplicateHoldingsSkipped: number;
  duplicatePairsSkipped: number;
  invalidRows: number;
  autoAddedHoldings: number;
};

export type ImportPortfolioCsvRowErrorResult = {
  rowNumber: number;
  code: string;
  message: string;
  rawValue: string;
};

export type ImportPortfolioCsvResult = {
  portfolio?: PortfolioView;
  summary: ImportPortfolioCsvSummaryResult;
  errors: ImportPortfolioCsvRowErrorResult[];
};

export type ImportPortfolioCsvActionInput = {
  portfolioId: string;
  mode: PortfolioCsvImportMode;
  file: File;
};

function isUploadedCsvFile(value: FormDataEntryValue | null): value is File {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    "text" in value &&
    typeof value.text === "function"
  );
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  const pushCell = () => {
    currentRow.push(currentCell);
    currentCell = "";
  };

  const pushRow = () => {
    rows.push(currentRow);
    currentRow = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          currentCell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      continue;
    }

    if (char === ",") {
      pushCell();
      continue;
    }

    if (char === "\n") {
      pushCell();
      pushRow();
      continue;
    }

    if (char === "\r") {
      if (text[index + 1] === "\n") {
        index += 1;
      }
      pushCell();
      pushRow();
      continue;
    }

    currentCell += char;
  }

  if (inQuotes) {
    throw new Error("CSV contains an unclosed quoted field.");
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    pushCell();
    pushRow();
  }

  return rows.filter((row) => row.length > 0);
}

function isBlankCsvRow(row: string[]): boolean {
  return row.every((value) => value.trim() === "");
}

function parsePortfolioCsvRows(params: {
  mode: PortfolioCsvImportMode;
  text: string;
}): PortfolioImportRow[] {
  const csvRows = parseCsv(params.text);
  if (csvRows.length === 0) {
    throw new Error("CSV file is empty.");
  }

  const header = csvRows[0].map((value) => value.trim().toLowerCase());
  const dataRows = csvRows.slice(1);

  if (params.mode === "holdings") {
    if (
      header.length !== 1 ||
      (header[0] !== "symbol" && header[0] !== "ticker")
    ) {
      throw new Error(
        'Holdings CSV must use exactly one header column: "symbol" or "ticker".'
      );
    }
  } else if (
    header.length !== 2 ||
    header[0] !== "ticker1" ||
    header[1] !== "ticker2"
  ) {
    throw new Error('Pairs CSV must use exactly these headers: "ticker1,ticker2".');
  }

  if (dataRows.length > MAX_PORTFOLIO_IMPORT_ROWS) {
    throw new Error("CSV file cannot contain more than 1000 data rows.");
  }

  const parsedRows: PortfolioImportRow[] = [];
  for (const [index, row] of dataRows.entries()) {
    if (isBlankCsvRow(row)) {
      continue;
    }

    const rowNumber = index + 1;
    if (params.mode === "holdings") {
      if (row.length !== 1) {
        throw new Error(`Holdings CSV row ${rowNumber} must contain exactly 1 column.`);
      }

      parsedRows.push({
        rowNumber,
        symbol: row[0],
        ticker1: "",
        ticker2: "",
      });
      continue;
    }

    if (row.length !== 2) {
      throw new Error(`Pairs CSV row ${rowNumber} must contain exactly 2 columns.`);
    }

    parsedRows.push({
      rowNumber,
      symbol: "",
      ticker1: row[0],
      ticker2: row[1],
    });
  }

  if (parsedRows.length === 0) {
    throw new Error("CSV file does not contain any importable rows.");
  }

  return parsedRows;
}

function mapImportResponse(response: ImportPortfolioCsvResponse): ImportPortfolioCsvResult {
  return {
    portfolio: portfolioViewOf(response.portfolio),
    summary: {
      rowsReceived: response.summary?.rowsReceived ?? 0,
      holdingsAdded: response.summary?.holdingsAdded ?? 0,
      pairsAdded: response.summary?.pairsAdded ?? 0,
      duplicateHoldingsSkipped: response.summary?.duplicateHoldingsSkipped ?? 0,
      duplicatePairsSkipped: response.summary?.duplicatePairsSkipped ?? 0,
      invalidRows: response.summary?.invalidRows ?? 0,
      autoAddedHoldings: response.summary?.autoAddedHoldings ?? 0,
    },
    errors: (response.errors ?? []).map((error) => ({
      rowNumber: error.rowNumber ?? 0,
      code: error.code ?? "",
      message: error.message ?? "",
      rawValue: error.rawValue ?? "",
    })),
  };
}

/** Every portfolio, without its webhook (`webhookSet` says whether one is stored). */
export async function listPortfolios(): Promise<PortfolioView[]> {
  const response = await alertClient.listPortfolios({});
  return (response.portfolios ?? []).map(portfolioView);
}

/**
 * POST a test message to a portfolio's Discord webhook so the user can confirm it works before relying on it. Runs
 * server-side: with `portfolioId` it reads the stored webhook here (the browser never sees it), with `webhookUrl` it
 * tests one just typed. It posts to a Discord webhook URL only, never to any other address. Discord returns 204.
 */
export async function sendPortfolioWebhookTest(
  target: { portfolioId?: string; webhookUrl?: string }
): Promise<{ ok: boolean; error?: string }> {
  let url = (target.webhookUrl ?? "").trim();
  if (!url && target.portfolioId) {
    const stored = await alertClient.getPortfolio({ portfolioId: target.portfolioId });
    url = (stored.portfolio?.discordWebhook ?? "").trim();
  }
  if (!url) return { ok: false, error: "No webhook URL set." };
  if (!isDiscordWebhookUrl(url)) return { ok: false, error: "That isn't a Discord webhook URL." };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content:
          "✅ Test message from Kovich Stock Alerts — this portfolio webhook is working.",
      }),
    });
    if (res.ok || res.status === 204) return { ok: true };
    const text = await res.text().catch(() => "");
    return {
      ok: false,
      error: `Discord returned ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}`,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Request failed." };
  }
}

export async function createPortfolio(
  name: string,
  discordWebhook: string = ""
): Promise<PortfolioView | undefined> {
  const webhook = webhookToWrite("", { discordWebhook });
  const response = await alertClient.createPortfolio({
    name: name.trim(),
    discordWebhook: webhook,
  });
  return portfolioViewOf(response.portfolio);
}

/**
 * `discordWebhook` is a new webhook, or left out to keep the stored one (the browser doesn't hold it);
 * `clearWebhook` removes it.
 */
export async function updatePortfolio(params: {
  portfolioId: string;
  name: string;
  discordWebhook?: string;
  clearWebhook?: boolean;
  enabled: boolean;
}): Promise<PortfolioView | undefined> {
  const stored = await alertClient.getPortfolio({ portfolioId: params.portfolioId });
  if (!stored.portfolio) throw new Error("Portfolio not found.");
  const response = await alertClient.updatePortfolio({
    portfolioId: params.portfolioId,
    name: params.name.trim(),
    discordWebhook: webhookToWrite(stored.portfolio.discordWebhook ?? "", params),
    enabled: params.enabled,
  });
  return portfolioViewOf(response.portfolio);
}

export async function deletePortfolio(portfolioId: string): Promise<void> {
  await alertClient.deletePortfolio({ portfolioId });
}

export async function addStocksToPortfolio(
  portfolioId: string,
  tickers: string[]
): Promise<PortfolioView | undefined> {
  const response = await alertClient.addStocksToPortfolio({
    portfolioId,
    tickers,
  });
  return portfolioViewOf(response.portfolio);
}

export async function removeStocksFromPortfolio(
  portfolioId: string,
  tickers: string[]
): Promise<PortfolioView | undefined> {
  const response = await alertClient.removeStocksFromPortfolio({
    portfolioId,
    tickers,
  });
  return portfolioViewOf(response.portfolio);
}

export async function addPairToPortfolio(params: {
  portfolioId: string;
  ticker1: string;
  ticker2: string;
}): Promise<PortfolioView | undefined> {
  const response = await alertClient.addPairToPortfolio({
    portfolioId: params.portfolioId,
    ticker1: params.ticker1,
    ticker2: params.ticker2,
  });
  return portfolioViewOf(response.portfolio);
}

export async function removePairFromPortfolio(params: {
  portfolioId: string;
  ticker1: string;
  ticker2: string;
}): Promise<PortfolioView | undefined> {
  const response = await alertClient.removePairFromPortfolio({
    portfolioId: params.portfolioId,
    ticker1: params.ticker1,
    ticker2: params.ticker2,
  });
  return portfolioViewOf(response.portfolio);
}

export async function importPortfolioCsv(
  formData: FormData
): Promise<ImportPortfolioCsvResult> {
  const portfolioId = formData.get("portfolioId");
  if (typeof portfolioId !== "string" || portfolioId.trim() === "") {
    throw new Error("portfolioId is required.");
  }

  const modeValue = formData.get("mode");
  if (modeValue !== "holdings" && modeValue !== "pairs") {
    throw new Error('mode must be "holdings" or "pairs".');
  }

  const fileValue = formData.get("file");
  if (!isUploadedCsvFile(fileValue)) {
    throw new Error("CSV file is required.");
  }

  const fileName = (fileValue.name ?? "").trim().toLowerCase();
  if (!fileName.endsWith(".csv")) {
    throw new Error("Please upload a .csv file.");
  }

  const text = await fileValue.text();
  const rows = parsePortfolioCsvRows({
    mode: modeValue,
    text,
  });

  const response = await alertClient.importPortfolioCsv({
    portfolioId: portfolioId.trim(),
    mode:
      modeValue === "holdings"
        ? PortfolioImportMode.PORTFOLIO_IMPORT_MODE_HOLDINGS
        : PortfolioImportMode.PORTFOLIO_IMPORT_MODE_PAIRS,
    rows,
  });

  return mapImportResponse(response);
}
