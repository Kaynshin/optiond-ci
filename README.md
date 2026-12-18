# optiond-ci

Dépôt central public contenant les workflows GitHub Actions réutilisables (`ci-web.yml`, `ci-python.yml`), le kit d'audit UI Playwright (`ui-guard/`) et la stack Docker Compose des runners self-hosted (`runner/`).

## Contenu

- `.github/workflows/ci-web.yml` : workflow réutilisable (`workflow_call`) pour projets Web/Node découpé en 6 jobs séquentiels (`Route` -> `Quality` -> `Tests` -> `Security` -> `Build & UI Guard` -> `Docker build`) avec routage dynamique des runners (`ai-server-01` -> `nas-dev-vm` -> `ubuntu-latest`).
- `.github/workflows/ci-python.yml` : workflow réutilisable (`workflow_call`) pour projets Python et multi-stack Python + Frontend découpé en 6 jobs séquentiels (`Route` -> `Quality (lint)` -> `Tests (pytest)` -> `Security (gitleaks)` -> `Frontend build` -> `Docker build`) avec le même routage dynamique des runners.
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
| `node_version` | `'22'` | Version Node.js |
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

## Mise à jour des serveurs après modification

- **Modifications dans `.github/workflows/` ou `ui-guard/`** : **automatique**, zéro action serveur. Chaque run CI récupère directement `Kaynshin/optiond-ci@main`.
- **Modifications dans `runner/`** (version Playwright, limites RAM/CPU, `repos.txt`) : **à resynchroniser sur `ai-server-01` ET `nas-dev-vm`** (voir [RUNBOOK.md](./RUNBOOK.md)).
