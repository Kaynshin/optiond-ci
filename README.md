# optiond-ci

Dépôt central public contenant les workflows GitHub Actions réutilisables (`ci-web.yml`, `ci-python.yml`, `ci-go.yml`, `ci-rust.yml`), le kit d'audit UI Playwright (`ui-guard/`) et la stack Docker Compose des runners self-hosted (`runner/`).

## Contenu

- `.github/workflows/ci-web.yml` : workflow réutilisable (`workflow_call`) pour projets Web/Node (Next.js, React, Astro) découpé en 6 jobs séquentiels (`Route` -> `Quality` -> `Tests` -> `Security` -> `Build & UI Guard` -> `Docker build`) avec routage dynamique des runners (`ai-server-01` -> `nas-dev-vm` -> `ubuntu-latest`).
- `.github/workflows/ci-python.yml` : workflow réutilisable (`workflow_call`) pour projets Python et multi-stack Python + Frontend découpé en 6 jobs séquentiels (`Route` -> `Quality (lint)` -> `Tests (pytest)` -> `Security (gitleaks)` -> `Frontend build` -> `Docker build`) avec le même routage dynamique des runners.
- `.github/workflows/ci-go.yml` : workflow réutilisable (`workflow_call`) pour projets Go découpé en 6 jobs séquentiels (`Route` -> `Quality` -> `Deps` -> `Tests` -> `Security` -> `Docker build`) avec le même routage dynamique des runners.
- `.github/workflows/ci-rust.yml` : workflow réutilisable (`workflow_call`) pour projets Rust découpé en 6 jobs séquentiels (`Route` -> `Quality` -> `Tests` -> `Security` -> `Build` -> `Docker build`) avec le même routage dynamique des runners.
- `.github/workflows/self-check.yml` : validation YAML, invariants de sécurité/rétrocompatibilité, `actionlint`, `shellcheck` et auto-test de `ui-guard` sur ce dépôt.
- `ui-guard/` : audit Playwright + `axe-core` (Desktop `1440x900` + Mobile `390x844`), aligné sur `playwright-core@1.66.1`.
- `runner/` : stack Docker Compose (`playwright-server` `mcr.microsoft.com/playwright:v1.66.1-noble` + générateur `sync-repos.sh` pour `ai-server-01` et `nas-dev-vm`).

## Intégration dans un projet (15 lignes)

Créer `.github/workflows/ci.yml` dans le dépôt cible :

```yaml
name: CI
on:
  pull_request:
    branches: [dev, main]
  push:
    branches: [dev, main]
permissions:
  contents: read
concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}
jobs:
  ci:
    uses: Kaynshin/optiond-ci/.github/workflows/ci-web.yml@main
    with:
      package_manager: npm
      ui_routes: /
    secrets:
      RUNNER_ROUTER_TOKEN: ${{ secrets.RUNNER_ROUTER_TOKEN }}
```

### Exemple Astro avec `ci-web.yml`

```yaml
name: CI
on:
  pull_request:
    branches: [dev, main]
  push:
    branches: [dev, main]
permissions:
  contents: read
concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}
jobs:
  ci:
    uses: Kaynshin/optiond-ci/.github/workflows/ci-web.yml@main
    with:
      package_manager: pnpm
      cache_astro: true
      build_cmd: pnpm run build
      ui_start_cmd: pnpm exec astro preview --host 0.0.0.0 --port 4321
      ui_port: '4321'
      ui_routes: /
    secrets:
      RUNNER_ROUTER_TOKEN: ${{ secrets.RUNNER_ROUTER_TOKEN }}
```

### Jobs séquentiels de `ci-web.yml`

1. `route` (`Route`) : sélection dynamique du runner (`ai-server-01` -> `nas-dev-vm` -> `ubuntu-latest`) et calcul de `PLAYWRIGHT_WORKERS`.
2. `quality` (`Quality (format, lint, typecheck)`) : format, lint et typecheck selon les inputs actifs.
3. `tests` (`Tests`) : exécution de `test_cmd`.
4. `security` (`Security (audit + gitleaks)`) : audit dépendances prod (`high` / `critical`) et scan gitleaks (`fetch-depth: 0`).
5. `build_ui` (`Build & UI Guard`) : build production, audit UI Guard (Playwright + axe-core) et upload des artifacts.
6. `docker` (`Docker build`) : vérification `docker build` + nettoyage image si `Dockerfile` est présent.

### Inputs principaux de `ci-web.yml`

| Input | Défaut | Rôle |
| --- | --- | --- |
| `package_manager` | `npm` | `npm`, `pnpm` ou `yarn` |
| `pnpm_version` | `''` | Version `pnpm` passée à `pnpm/action-setup@v4` (vide = lit `packageManager` dans `package.json`) |
| `node_version` | `'22'` | Version Node.js |
| `cache_astro` | `false` | Active le cache `.astro` et `node_modules/.astro` dans `quality` et `build_ui` |
| `run_format` / `format_cmd` | `false` / `npm run format:check` | Vérification formatage |
| `run_lint` / `lint_cmd` | `true` / `npm run lint` | Lint |
| `run_typecheck` / `typecheck_cmd` | `true` / `npm run typecheck` | Typecheck |
| `run_tests` / `test_cmd` | `true` / `npm test` | Tests unitaires |
| `run_build` / `build_cmd` | `true` / `npm run build` | Build production |
| `run_audit` | `true` | Audit prod `high` / `critical` |
| `run_gitleaks` | `true` | Scan de secrets (binaire `gitleaks` épinglé + SHA256, cache local) |
| `run_ui_guard` | `true` | Audit Playwright + axe-core |
| `ui_start_cmd` / `ui_port` / `ui_routes` | `npm run start` / `'3000'` / `/` | Démarrage app & routes auditées |
| `ui_custom_cmd` / `ui_env` | `''` / `''` | Commande additionnelle et env UI |
| `run_docker_build` | `true` | Vérification `Dockerfile` si présent |

## Intégration dans un projet Python ou multi-stack (`ci-python.yml`)

Créer `.github/workflows/ci.yml` dans le dépôt cible :

```yaml
name: CI
on:
  pull_request:
    branches: [dev, main]
  push:
    branches: [dev, main]
permissions:
  contents: read
concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}
jobs:
  ci:
    uses: Kaynshin/optiond-ci/.github/workflows/ci-python.yml@main
    with:
      python_version: '3.12'
      working_directory: backend
      run_lint: true
      run_frontend_build: true
      frontend_directory: frontend
      docker_contexts: backend frontend
    secrets:
      RUNNER_ROUTER_TOKEN: ${{ secrets.RUNNER_ROUTER_TOKEN }}
```

### Jobs séquentiels de `ci-python.yml`

1. `route` (`Route`) : sélection dynamique du runner (`ai-server-01` -> `nas-dev-vm` -> `ubuntu-latest`).
2. `quality` (`Quality (lint)`) : installation des dépendances dans un `.venv` local et exécution de `lint_cmd` si `run_lint` est actif.
3. `tests` (`Tests (pytest)`) : installation des dépendances dans un `.venv` local et exécution de `test_cmd` si `run_tests` est actif.
4. `security` (`Security (gitleaks)`) : scan de secrets gitleaks (`fetch-depth: 0`) si `run_gitleaks` est actif.
5. `frontend` (`Frontend build`) : installation Node.js (`npm ci` / `npm install`) et exécution de `frontend_build_cmd` dans `frontend_directory` si `run_frontend_build` est actif.
6. `docker` (`Docker build`) : vérification `docker build` + nettoyage image (`docker rmi -f`) pour chaque contexte de `docker_contexts` contenant un `Dockerfile`.

### Inputs principaux de `ci-python.yml`

| Input | Défaut | Rôle |
| --- | --- | --- |
| `python_version` | `'3.12'` | Version Python |
| `working_directory` | `'.'` | Répertoire de travail Python (`backend`, `agent`, etc.) |
| `install_cmd` | `''` | Commande d'installation custom (vide = auto-détection `pyproject.toml` ou `requirements.txt` dans `.venv`) |
| `run_lint` / `lint_cmd` | `false` / `'ruff check .'` | Lint Python |
| `run_tests` / `test_cmd` | `true` / `'pytest'` | Tests Python |
| `run_audit` | `false` | Audit dépendances Python (`pip-audit`) |
| `run_gitleaks` | `true` | Scan de secrets (binaire `gitleaks` épinglé + SHA256, cache local) |
| `run_frontend_build` | `false` | Active le job de build frontend Node.js |
| `frontend_directory` | `'frontend'` | Répertoire du frontend |
| `frontend_node_version` | `'22'` | Version Node.js du build frontend |
| `frontend_build_cmd` | `'npm run build'` | Commande de build frontend |
| `run_docker_build` | `true` | Active la vérification `docker build` |
| `docker_contexts` | `'.'` | Liste séparée par espaces ou retours à la ligne des contextes Docker à builder |

## Intégration dans un projet Go (`ci-go.yml`)

Créer `.github/workflows/ci.yml` dans le dépôt cible :

```yaml
name: CI
on:
  pull_request:
    branches: [dev, main]
  push:
    branches: [dev, main]
permissions:
  contents: read
concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}
jobs:
  ci:
    uses: Kaynshin/optiond-ci/.github/workflows/ci-go.yml@main
    with:
      go_version: '1.24'
      run_golangci_lint: true
      run_vulncheck: true
    secrets:
      RUNNER_ROUTER_TOKEN: ${{ secrets.RUNNER_ROUTER_TOKEN }}
```

### Jobs séquentiels de `ci-go.yml`

1. `route` (`Route`) : sélection dynamique du runner (`ai-server-01` -> `nas-dev-vm` -> `ubuntu-latest`).
2. `quality` (`Quality`) : vérifications `gofmt`, `go vet` et `golangci-lint` selon les inputs actifs.
3. `deps` (`Deps`) : vérification de cohérence `go.mod` / `go.sum` si `run_deps_check` est actif.
4. `tests` (`Tests`) : exécution de `test_cmd` si `run_tests` est actif.
5. `security` (`Security`) : scan de vulnérabilités `govulncheck` et scan de secrets `gitleaks` (`fetch-depth: 0`).
6. `docker` (`Docker build`) : vérification `docker build`, contrôle non-root et taille max d'image pour chaque contexte de `docker_contexts`.

### Inputs principaux de `ci-go.yml`

| Input | Défaut | Rôle |
| --- | --- | --- |
| `go_version` | `'1.24'` | Version Go |
| `working_directory` | `'.'` | Répertoire de travail du module Go |
| `run_gofmt` | `true` | Vérification du formatage `gofmt` |
| `run_vet` | `true` | Vérification statique `go vet` |
| `run_golangci_lint` / `golangci_lint_version` | `true` / `'v2.1'` | Lint `golangci-lint` (v2 via `golangci-lint-action@v7`) |
| `run_deps_check` | `true` | Vérification `go mod tidy`, `go mod verify` et diff propre (`go.mod` / `go.sum`) |
| `run_tests` / `test_cmd` | `true` / `'go test -race -count=1 ./...'` | Exécution des tests Go |
| `run_vulncheck` / `govulncheck_version` | `true` / `'v1.1.4'` | Audit vulnérabilités `govulncheck` |
| `run_gitleaks` | `true` | Scan de secrets (binaire `gitleaks` épinglé + SHA256, cache local) |
| `run_docker_build` / `docker_contexts` | `true` / `'.'` | Vérification `docker build` sur les contextes listés |
| `docker_require_non_root` / `docker_max_image_size_mb` | `true` / `150` | Vérification utilisateur non-root et taille maximale d'image Docker (Mo, `0` pour désactiver) |

## Intégration dans un projet Rust (`ci-rust.yml`)

Créer `.github/workflows/ci.yml` dans le dépôt cible :

```yaml
name: CI
on:
  pull_request:
    branches: [dev, main]
  push:
    branches: [dev, main]
permissions:
  contents: read
concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}
jobs:
  ci:
    uses: Kaynshin/optiond-ci/.github/workflows/ci-rust.yml@main
    with:
      rust_toolchain: stable
      run_clippy: true
      run_audit: true
    secrets:
      RUNNER_ROUTER_TOKEN: ${{ secrets.RUNNER_ROUTER_TOKEN }}
```

### Jobs séquentiels de `ci-rust.yml`

1. `route` (`Route`) : sélection dynamique du runner (`ai-server-01` -> `nas-dev-vm` -> `ubuntu-latest`).
2. `quality` (`Quality`) : vérifications `cargo fmt --check` et `clippy_cmd` selon les inputs actifs.
3. `tests` (`Tests`) : exécution de `test_cmd` si `run_tests` est actif.
4. `security` (`Security`) : audit `cargo audit` et scan de secrets `gitleaks` (`fetch-depth: 0`).
5. `build` (`Build`) : compilation via `build_cmd` si `run_build` est actif.
6. `docker` (`Docker build`) : vérification `docker build`, contrôle non-root et taille max d'image pour chaque contexte de `docker_contexts`.

### Inputs principaux de `ci-rust.yml`

| Input | Défaut | Rôle |
| --- | --- | --- |
| `rust_toolchain` | `'stable'` | Toolchain Rust (`stable`, version précise, etc.) |
| `working_directory` | `'.'` | Répertoire de travail du crate ou workspace Cargo |
| `run_fmt` | `true` | Vérification du formatage `cargo fmt --all -- --check` |
| `run_clippy` / `clippy_cmd` | `true` / `'cargo clippy --all-targets -- -D warnings'` | Lint Clippy |
| `run_tests` / `test_cmd` | `true` / `'cargo test --locked'` | Exécution des tests Cargo (requiert `Cargo.lock` versionné) |
| `run_audit` | `true` | Audit de sécurité `cargo-audit audit --deny warnings` (requiert `Cargo.lock` versionné) |
| `run_gitleaks` | `true` | Scan de secrets (binaire `gitleaks` épinglé + SHA256, cache local) |
| `run_build` / `build_cmd` | `true` / `'cargo build --release --locked'` | Compilation release (requiert `Cargo.lock` versionné) |
| `run_docker_build` / `docker_contexts` | `true` / `'.'` | Vérification `docker build` sur les contextes listés |
| `docker_require_non_root` / `docker_max_image_size_mb` | `true` / `150` | Vérification utilisateur non-root et taille maximale d'image Docker (Mo, `0` pour désactiver) |

## Mise à jour des serveurs après modification

- **Modifications dans `.github/workflows/` ou `ui-guard/`** : **automatique**, zéro action serveur. Chaque run CI récupère directement `Kaynshin/optiond-ci@main`.
- **Modifications dans `runner/`** (version Playwright, limites RAM/CPU, `repos.txt`) : **à resynchroniser sur `ai-server-01` ET `nas-dev-vm`** (voir [RUNBOOK.md](./RUNBOOK.md)).
