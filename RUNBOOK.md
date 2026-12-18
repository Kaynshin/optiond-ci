# RUNBOOK — Runners CI & Maintenance

## Installation initiale sur un serveur (`ai-server-01` ou `nas-dev-vm`)

```bash
git clone https://github.com/Kaynshin/optiond-ci.git
cd optiond-ci/runner
cp .env.example .env
cp repos.example.txt repos.txt
chmod +x sync-repos.sh
```

Renseigner `runner/.env` (non versionné) :
- Sur **`ai-server-01`** : `RUNNER_PROFILE=ai-server`, `RUNNER_HOST_LABEL=ai-server-01`
- Sur **`nas-dev-vm`** : `RUNNER_PROFILE=nas`, `RUNNER_HOST_LABEL=nas-dev-vm`

Renseigner `runner/repos.txt` (non versionné), un dépôt par ligne (`nom-du-repo` ou `owner/nom-du-repo`).

Générer et démarrer la stack :

```bash
./sync-repos.sh --up
```

## Mise à jour des serveurs après modification

### 1. Modification de `.github/workflows/` ou `ui-guard/`

**Automatique, zéro action serveur.** Les workflows appelants consomment `@main` à chaque exécution.

### 2. Modification de `runner/` (version Playwright, limites RAM/CPU, `repos.txt`)

**À resynchroniser sur `ai-server-01` ET `nas-dev-vm` :**

Sur `ai-server-01` :

```bash
cd /path/to/optiond-ci
git pull --ff-only origin main
cd runner
docker compose -f docker-compose.yml -f override.ai-server.yml pull
./sync-repos.sh --up
```

Sur `nas-dev-vm` :

```bash
cd /path/to/optiond-ci
git pull --ff-only origin main
cd runner
docker compose -f docker-compose.yml -f override.nas.yml pull
./sync-repos.sh --up
```

> **Règle d'alignement Playwright** : la version de `playwright-core` dans `ui-guard/package.json` (`1.66.1`) doit rester strictement identique au tag de `mcr.microsoft.com/playwright:v1.66.1-noble` dans `runner/docker-compose.yml` pour que `chromium.connect(wsEndpoint)` fonctionne.

## Vérification locale de `ui-guard`

```bash
cd ui-guard
npm ci
npm test
```

Le test exécute deux fixtures HTTP locales :
1. `/healthy` : doit passer sur Desktop (`1440x900`) et Mobile (`390x844`).
2. `/crushed-header` : reproduit un `<header>` écrasé par `<main>` sans `shrink-0` dans un `flex-col` et doit échouer sur les contrôles géométriques.
