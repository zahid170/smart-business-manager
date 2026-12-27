# Share card maintenance

## Brand-asset pass: local workflow

The optional builder marker `/workspace/.grok/og-pending` expires after 10 minutes. Never `wait_tasks` or `get_task_output` for the background brand pass. In a standalone checkout, use the [asset instructions](references/assets.md) and check the resulting assets with
`node scripts/brand-check.mjs --placeholder-ok` while a placeholder is intentional.
