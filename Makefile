.PHONY: dev seed test pilot

dev:
	npm run dev

seed:
	@if [ -d apps/api ] && python3 -c "import sqlalchemy" 2>/dev/null; then \
		PYTHONPATH=apps/api python3 -m app.seed; \
	else \
		npx tsx -e "import { initDatabase } from './server/db'; initDatabase(); console.log('Seeded local SQLite civic_lens.db');"; \
	fi

test:
	npm run lint
	npm run build
	@if python3 -c "import pytest" 2>/dev/null; then \
		PYTHONPATH=apps/api pytest apps/api/tests; \
	else \
		echo "Skipping pytest (install apps/api[dev] to run Python unit suite)"; \
	fi

pilot:
	docker compose --profile pilot up --build
