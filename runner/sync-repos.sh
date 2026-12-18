#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${SCRIPT_DIR}/.env"
REPOS_FILE="${SCRIPT_DIR}/repos.txt"
OUTPUT_FILE="${SCRIPT_DIR}/docker-compose.repos.yml"

if [ ! -f "${ENV_FILE}" ]; then
  echo "Missing ${ENV_FILE}. Copy .env.example to .env first." >&2
  exit 1
fi

if [ ! -f "${REPOS_FILE}" ]; then
  echo "Missing ${REPOS_FILE}. Copy repos.example.txt to repos.txt first." >&2
  exit 1
fi

set -a
. "${ENV_FILE}"
set +a

: "${GITHUB_OWNER:?GITHUB_OWNER is required in .env}"
: "${GITHUB_ACCESS_TOKEN:?GITHUB_ACCESS_TOKEN is required in .env}"
: "${RUNNER_PROFILE:?RUNNER_PROFILE is required in .env (ai-server or nas)}"
: "${RUNNER_HOST_LABEL:?RUNNER_HOST_LABEL is required in .env}"

case "${RUNNER_PROFILE}" in
  ai-server)
    RUNNER_CPUS="4.0"
    RUNNER_MEM="6g"
    PLAYWRIGHT_WORKERS="4"
    OVERRIDE_FILE="override.ai-server.yml"
    ;;
  nas)
    RUNNER_CPUS="2.0"
    RUNNER_MEM="2560m"
    PLAYWRIGHT_WORKERS="1"
    OVERRIDE_FILE="override.nas.yml"
    ;;
  *)
    echo "Unsupported RUNNER_PROFILE: ${RUNNER_PROFILE}. Expected ai-server or nas." >&2
    exit 1
    ;;
esac

{
  printf 'services:\n'
  while IFS= read -r raw_line || [ -n "${raw_line}" ]; do
    repo="$(printf '%s' "${raw_line}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
    [ -z "${repo}" ] && continue
    case "${repo}" in
      \#*) continue ;;
    esac

    if printf '%s' "${repo}" | grep -q '/'; then
      repo_path="${repo}"
      repo_name="${repo##*/}"
    else
      repo_path="${GITHUB_OWNER}/${repo}"
      repo_name="${repo}"
    fi

    slug="$(printf '%s' "${repo_name}" | tr '[:upper:]' '[:lower:]' | sed 's/[^a-z0-9-]/-/g;s/--*/-/g;s/^-//;s/-$//')"
    service_name="runner-${slug}"
    runner_name="${RUNNER_HOST_LABEL}-${slug}"

    printf '  %s:\n' "${service_name}"
    printf '    image: myoung34/github-runner:ubuntu-noble\n'
    printf '    init: true\n'
    printf '    restart: unless-stopped\n'
    printf '    cpus: "%s"\n' "${RUNNER_CPUS}"
    printf '    mem_limit: %s\n' "${RUNNER_MEM}"
    printf '    depends_on:\n'
    printf '      - playwright-server\n'
    printf '    environment:\n'
    printf '      - REPO_URL=https://github.com/%s\n' "${repo_path}"
    printf "      - ACCESS_TOKEN=\${GITHUB_ACCESS_TOKEN}\n"
    printf '      - RUNNER_NAME=%s\n' "${runner_name}"
    printf '      - RUNNER_WORKDIR=/tmp/runner/work\n'
    printf '      - LABELS=self-hosted,homelab,%s\n' "${RUNNER_HOST_LABEL}"
    printf '      - PLAYWRIGHT_WS_ENDPOINT=ws://playwright-server:3000\n'
    printf '      - PLAYWRIGHT_WORKERS=%s\n' "${PLAYWRIGHT_WORKERS}"
    printf '    volumes:\n'
    printf '      - /var/run/docker.sock:/var/run/docker.sock\n'
    printf '    networks:\n'
    printf '      - optiond-ci-net\n'
  done < "${REPOS_FILE}"
} > "${OUTPUT_FILE}"

echo "Generated ${OUTPUT_FILE} for profile ${RUNNER_PROFILE}."

if [ "${1:-}" = "--up" ]; then
  cd "${SCRIPT_DIR}"
  docker compose -f docker-compose.yml -f "${OVERRIDE_FILE}" -f docker-compose.repos.yml up -d --remove-orphans
else
  echo "Apply with:"
  echo "  cd ${SCRIPT_DIR} && docker compose -f docker-compose.yml -f ${OVERRIDE_FILE} -f docker-compose.repos.yml up -d --remove-orphans"
fi
