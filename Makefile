.PHONY: help
help: ## Show this help message
	@echo "Available commands:"
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-15s\033[0m %s\n", $$1, $$2}'

.PHONY: help-md
help-md: ## Generate markdown help for README
	@echo "| Command | Description |"
	@echo "|---------|-------------|"
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "| `make %s` | %s |\n", $$1, $$2}'

.PHONY: install
install: ## Install dependencies
	npm install

.PHONY: setup
setup: ## Install dependencies and build the project
	npm install
	npm run build

.PHONY: build
build: ## Compile TypeScript
	npm run build

.PHONY: lint
lint: ## Lint source files
	npm run lint

.PHONY: typecheck
typecheck: ## Type-check TypeScript
	npm run typecheck

.PHONY: test
test: ## Run tests with node:test
	npm test

.PHONY: test-watch
test-watch: ## Run tests in watch mode
	npm run test:watch

.PHONY: start
start: ## Start the agent
	npm start

.PHONY: dev
dev: ## Run agent in dev mode with file watching
	docker compose -f docker-compose.yml -f docker-compose.dev.yml up

.PHONY: docs
docs: ## Serve documentation locally with docsify
	npm run docs -- -P 3000

.PHONY: proxy-build
proxy-build: ## Build Go proxy binary
	cd proxy && go build -o proxy .

.PHONY: proxy-test
proxy-test: ## Run Go proxy tests
	cd proxy && go test -v ./...

.PHONY: proxy-clean
proxy-clean: ## Remove Go proxy build artifacts
	cd proxy && rm -f proxy

.PHONY: clean
clean: ## Remove build artifacts and dependencies
	rm -rf dist node_modules
	$(MAKE) proxy-clean

.PHONY: check
check: lint typecheck test proxy-test ## Run all checks (lint, typecheck, tests)

.PHONY: all
all: clean install build check ## Clean install, build, and run all checks
