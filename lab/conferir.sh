#!/usr/bin/env bash
# Mostra o estado do laboratório. Só lê: nenhuma chamada daqui altera o projeto.
# criar.sh e desfazer.sh carregam este arquivo, para as travas e a lista de contas existirem num lugar só.
set -euo pipefail

readonly LAB_LABEL_KEY='laboratorio'
readonly LAB_LABEL_VALUE='sentinela'
readonly LAB_APIS='iam.googleapis.com cloudresourcemanager.googleapis.com cloudasset.googleapis.com cloudbilling.googleapis.com'

# Todo papel cai sobre uma conta criada pelo laboratório, sem chave. Nada aqui usa allUsers nem pessoas.
readonly LAB_GRANTS='sentinela-lab-editor roles/editor
sentinela-lab-imita roles/iam.serviceAccountTokenCreator
sentinela-lab-imita roles/iam.serviceAccountUser
sentinela-lab-admin-iam roles/resourcemanager.projectIamAdmin
sentinela-lab-correta roles/browser'

# Cada argumento vira uma linha.
say() { printf '%s\n' "$@"; }
warn() { printf '%s\n' "$@" >&2; }
die() {
  warn "PAREI: $*"
  exit 1
}

# Sem perguntas do gcloud e sem deixá-lo consumir a entrada dos laços e da confirmação.
gc() { CLOUDSDK_CORE_DISABLE_PROMPTS=1 gcloud "$@" </dev/null; }

account_email() { printf '%s@%s.iam.gserviceaccount.com' "$1" "$2"; }
lab_accounts() { printf '%s\n' "$LAB_GRANTS" | cut -d' ' -f1 | sort -u; }

# Uma linha por concessão: papel, tabulação, membro.
policy_rows() {
  gc projects get-iam-policy "$1" --flatten='bindings[].members' --format='value(bindings.role,bindings.members)'
}

service_account_emails() { gc iam service-accounts list --project="$1" --format='value(email)'; }

is_lab_email() {
  local name
  while read -r name; do
    [[ "$1" == "$(account_email "$name" "$2")" ]] && return 0
  done < <(lab_accounts)
  return 1
}

# Conta apagada antes de perder o papel continua na política como "deleted:...?uid=N".
is_lab_member() {
  local email=${1#deleted:}
  [[ "$email" == serviceAccount:* ]] || return 1
  email=${email#serviceAccount:}
  is_lab_email "${email%%\?uid=*}" "$2"
}

lab_rows() {
  local rows role member
  rows=$(policy_rows "$1") || return 1
  while IFS=$'\t' read -r role member; do
    if [[ -n "$role" ]] && is_lab_member "$member" "$1"; then printf '%s\t%s\n' "$role" "$member"; fi
  done <<<"$rows"
}

# $2 é "lab" para as contas do laboratório ou "other" para as demais.
accounts_of() {
  local emails email kind
  emails=$(service_account_emails "$1") || return 1
  while read -r email; do
    [[ -n "$email" ]] || continue
    if is_lab_email "$email" "$1"; then kind=lab; else kind=other; fi
    if [[ "$kind" == "$2" ]]; then printf '%s\n' "$email"; fi
  done <<<"$emails"
}

# "True", "False" ou "desconhecido".
billing_state() {
  local state
  state=$(gc billing projects describe "$1" --format='value(billingEnabled)' 2>/dev/null) || state=''
  case "$state" in
    True | False) printf '%s' "$state" ;;
    *) printf 'desconhecido' ;;
  esac
}

report_billing() {
  case "$1" in
    False) say 'Faturamento: desligado. Sem conta de cobrança, o projeto não consegue usar serviço pago.' ;;
    True) warn 'ATENÇÃO: este projeto está com o FATURAMENTO LIGADO. O laboratório só usa itens sem preço, mas outra coisa criada aqui pode ser cobrada.' ;;
    *) warn 'ATENÇÃO: não deu para saber se o faturamento está ligado. Confira em https://console.cloud.google.com/billing/projects' ;;
  esac
}

# Travas comuns aos três scripts: um único argumento, ID digitado de novo e projeto com o rótulo do laboratório.
guard_project() {
  [[ $# -eq 1 ]] || die "informe o ID do projeto, e só ele. Exemplo: bash $0 meu-laboratorio-123"
  local project=$1 typed='' row label state
  [[ "$project" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || die "\"$project\" não é um ID de projeto válido."
  command -v gcloud >/dev/null || die 'o gcloud não está instalado. O caminho mais simples é o Cloud Shell: https://shell.cloud.google.com'

  printf 'Projeto: %s\nDigite o ID de novo para confirmar: ' "$project"
  read -r typed || true
  [[ "$typed" == "$project" ]] || die 'o ID digitado não confere. Nada foi alterado.'

  row=$(gc projects describe "$project" --format="value[separator='|'](labels.$LAB_LABEL_KEY,lifecycleState)") ||
    die 'não consegui ler o projeto. Confira o ID e a conta em uso (gcloud auth list). Nada foi alterado.'
  label=${row%%|*}
  state=${row#*|}
  [[ "$label" == "$LAB_LABEL_VALUE" ]] ||
    die "o projeto não tem o rótulo $LAB_LABEL_KEY=$LAB_LABEL_VALUE, então não é o laboratório. Nada foi alterado."
  [[ "$state" == ACTIVE ]] || die "o projeto não está ativo (estado: $state). Nada foi alterado."
}

show_state() {
  local project=$1 accounts others rows name role email key keys expected=0 found=0
  accounts=$(accounts_of "$project" lab) || die 'não consegui listar as contas de serviço.'
  others=$(accounts_of "$project" other) || die 'não consegui listar as contas de serviço.'
  rows=$(lab_rows "$project") || die 'não consegui ler as permissões do projeto.'

  say '' 'Permissões do laboratório:'
  while read -r name role; do
    expected=$((expected + 1))
    if grep -qxF "$role"$'\t'"serviceAccount:$(account_email "$name" "$project")" <<<"$rows"; then
      found=$((found + 1))
      say "  [existe] $name: $role"
    else
      say "  [falta]  $name: $role"
    fi
  done <<<"$LAB_GRANTS"

  while read -r email; do
    [[ -n "$email" ]] || continue
    keys=$(gc iam service-accounts keys list --iam-account="$email" --project="$project" --managed-by=user --format='value(name)') ||
      die "não consegui listar as chaves de $email."
    while read -r key; do
      if [[ -n "$key" ]]; then warn "ATENÇÃO: há uma chave em $email. O laboratório nunca cria chave; rode desfazer.sh."; fi
    done <<<"$keys"
  done <<<"$accounts"

  if [[ -n "$others" ]]; then
    warn 'ATENÇÃO: há contas de serviço que não são do laboratório. Este projeto não deveria ter mais nada dentro:'
    warn "$others"
  fi

  say ''
  if [[ -z "$accounts$rows" ]]; then
    say 'Situação: vazio. Nada do laboratório está no projeto.'
  elif [[ $found -eq $expected ]]; then
    say 'Situação: montado.'
  else
    say 'Situação: pela metade. Rode criar.sh para completar ou desfazer.sh para limpar.'
  fi
}

check_main() {
  guard_project "$@"
  report_billing "$(billing_state "$1")"
  show_state "$1"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then check_main "$@"; fi
