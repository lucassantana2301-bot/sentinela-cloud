#!/usr/bin/env bash
# Cria falhas de permissão, de propósito, num projeto vazio só para isso. Rodar de novo completa o que faltar.
set -euo pipefail
# shellcheck source=lab/conferir.sh
source "$(dirname "${BASH_SOURCE[0]}")/conferir.sh"

readonly MAX_ATTEMPTS=6
readonly WAIT_SECONDS=10
changing=no

on_exit() {
  local status=$?
  if [[ $status -ne 0 && "$changing" == yes ]]; then
    warn '' 'Parou no meio: parte do laboratório pode ter ficado no projeto.'
    warn "Para limpar: bash lab/desfazer.sh $project"
  fi
}

require_apis() {
  local enabled api missing=''
  enabled=$(gc services list --enabled --project="$1" --format='value(config.name)') ||
    die 'não consegui listar as APIs do projeto. Nada foi alterado.'
  for api in $LAB_APIS; do
    grep -qxF "$api" <<<"$enabled" || missing="$missing $api"
  done
  [[ -z "$missing" ]] || die "faltam APIs, todas gratuitas. Ative e rode de novo:
  gcloud services enable$missing --project=$1"
}

# Conta de serviço alheia é sinal de projeto em uso, mesmo com o rótulo do laboratório.
require_empty_project() {
  local others
  others=$(accounts_of "$1" other) || die 'não consegui listar as contas de serviço. Nada foi alterado.'
  [[ -z "$others" ]] || die "o projeto já tem contas de serviço que não são do laboratório. Use um projeto novo e vazio. Nada foi alterado.
$others"
}

accept_billing() {
  local answer=''
  [[ "$1" != False ]] || return 0
  printf 'Para seguir mesmo assim, digite "seguir com faturamento": '
  read -r answer || true
  [[ "$answer" == 'seguir com faturamento' ]] || die 'o faturamento não foi aceito. Nada foi alterado.'
}

create_account() {
  local email
  email=$(account_email "$1" "$2")
  if grep -qxF "$email" <<<"$existing"; then
    say "  já existe: $1"
    return 0
  fi
  gc iam service-accounts create "$1" --project="$2" --display-name="$1" \
    --description='Laboratorio do Sentinela: falha de proposito, sem chave. Apague com lab/desfazer.sh.'
}

# Uma conta recém-criada leva alguns segundos para o Google aceitá-la numa permissão.
grant_role() {
  local member attempt output
  member="serviceAccount:$(account_email "$1" "$3")"
  for ((attempt = 1; attempt <= MAX_ATTEMPTS; attempt++)); do
    if output=$(gc projects add-iam-policy-binding "$3" --member="$member" --role="$2" --condition=None --format=none 2>&1); then
      say "  $1: $2"
      return 0
    fi
    [[ "$output" == *'does not exist'* && $attempt -lt MAX_ATTEMPTS ]] || break
    sleep "$WAIT_SECONDS"
  done
  warn "$output"
  return 1
}

guard_project "$@"
readonly project=$1
billing=$(billing_state "$project")
report_billing "$billing"
require_apis "$project"
require_empty_project "$project"
accept_billing "$billing"
existing=$(accounts_of "$project" lab) || die 'não consegui listar as contas de serviço. Nada foi alterado.'

trap on_exit EXIT
changing=yes

say '' 'Contas de serviço, sem chave:'
while read -r name; do
  create_account "$name" "$project"
done < <(lab_accounts)

say 'Permissões:'
while read -r name role; do
  grant_role "$name" "$role" "$project"
done <<<"$LAB_GRANTS"

say '' 'Laboratório montado. Espere uns minutos e varra o projeto com o Sentinela.' \
  "Ao terminar: bash lab/desfazer.sh $project"
