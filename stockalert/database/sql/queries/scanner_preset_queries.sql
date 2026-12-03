-- name: ListScannerPresets :many
SELECT name, payload, updated_at
FROM scanner_presets
ORDER BY name;

-- name: UpsertScannerPreset :one
INSERT INTO scanner_presets (name, payload, updated_at)
VALUES ($1, $2, NOW())
ON CONFLICT (name) DO UPDATE SET
    payload = EXCLUDED.payload,
    updated_at = NOW()
RETURNING name, payload, updated_at;

-- name: DeleteScannerPreset :execrows
DELETE FROM scanner_presets
WHERE name = $1;
