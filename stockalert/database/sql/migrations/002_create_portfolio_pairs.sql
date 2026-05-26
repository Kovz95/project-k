DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'portfolios'::regclass
          AND contype = 'p'
    ) THEN
        ALTER TABLE portfolios
            ADD CONSTRAINT portfolios_pkey PRIMARY KEY (id);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS portfolio_pairs (
    portfolio_id  TEXT REFERENCES portfolios(id) ON DELETE CASCADE,
    ticker1       TEXT NOT NULL,
    ticker2       TEXT NOT NULL,
    created_date  TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (portfolio_id, ticker1, ticker2),
    CONSTRAINT portfolio_pairs_distinct_tickers CHECK (ticker1 <> ticker2)
);

CREATE INDEX IF NOT EXISTS idx_portfolio_pairs_ticker1
    ON portfolio_pairs (ticker1);

CREATE INDEX IF NOT EXISTS idx_portfolio_pairs_ticker2
    ON portfolio_pairs (ticker2);
