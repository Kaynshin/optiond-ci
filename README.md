# optiond-ci

Dépôt central public contenant le workflow GitHub Actions réutilisable (`ci-web.yml`), le kit d'audit UI Playwright (`ui-guard/`) et la stack Docker Compose des runners self-hosted (`runner/`).

## Contenu

- `.github/workflows/ci-web.yml` : workflow réutilisable (`workflow_call`) découpé en 6 jobs séquentiels (`Route` -> `Quality` -> `Tests` -> `Security` -> `Build & UI Guard` -> `Docker build`) avec routage dynamique des runners (`ai-server-01` -> `nas-dev-vm` -> `ubuntu-latest`).
- `.github/workflows/self-check.yml` : validation YAML/shell et auto-test de `ui-guard` sur ce dépôt.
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
  pull-requests: read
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
| `package_manager` | `npm` | `npm` ou `pnpm` |
| `node_version` | `'22'` | Version Node.js |
| `run_format` / `format_cmd` | `false` / `npm run format:check` | Vérification formatage |
| `run_lint` / `lint_cmd` | `true` / `npm run lint` | Lint |
| `run_typecheck` / `typecheck_cmd` | `true` / `npm run typecheck` | Typecheck |
| `run_tests` / `test_cmd` | `true` / `npm test` | Tests unitaires |
| `run_build` / `build_cmd` | `true` / `npm run build` | Build production |
| `run_audit` | `true` | Audit prod `high` / `critical` |
| `run_gitleaks` | `true` | Scan de secrets |
| `run_ui_guard` | `true` | Audit Playwright + axe-core |
| `ui_start_cmd` / `ui_port` / `ui_routes` | `npm run start` / `'3000'` / `/` | Démarrage app & routes auditées |
| `ui_custom_cmd` / `ui_env` | `''` / `''` | Commande additionnelle et env UI |
| `run_docker_build` | `true` | Vérification `Dockerfile` si présent |

## Mise à jour des serveurs après modification

- **Modifications dans `.github/workflows/` ou `ui-guard/`** : **automatique**, zéro action serveur. Chaque run CI récupère directement `Kaynshin/optiond-ci@main`.
- **Modifications dans `runner/`** (version Playwright, limites RAM/CPU, `repos.txt`) : **à resynchroniser sur `ai-server-01` ET `nas-dev-vm`** (voir [RUNBOOK.md](./RUNBOOK.md)).
