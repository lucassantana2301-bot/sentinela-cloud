#!/usr/bin/env bash
# Remove tudo o que criar.sh cria. Pode rodar quantas vezes quiser, inclusive depois de uma falha no meio.
set -euo pipefail
# shellcheck source=lab/conferir.sh
source "$(dirname "${BASH_SOURCE[0]}")/conferir.sh"

readonly MAX_CHECKS=6
readonly WAIT_SECONDS=10

# Olha o que existe no projeto, e não um registro local: funciona de outro computador e após qualquer falha.
read_leftovers() {
  rows=$(lab_rows "$project") || die 'não consegui ler as permissões do projeto. Rode de novo.'
  accounts=$(accounts_of "$project" lab) || die 'não consegui listar as contas de serviço. Rode de novo.'
}

guard_project "$@"
readonly project=$1
report_billing "$(billing_state "$project")"

read_leftovers
if [[ -z "$rows$accounts" ]]; then
  say '' 'Nada a desfazer: o projeto não tem nada do laboratório.'
  exit 0
fi

# Permissões antes das contas: apagar a conta primeiro deixaria o papel preso a uma conta excluída.
# Uma remoção que falha não impede as outras; quem decide o resultado é a conferência no fim.
say '' 'Removendo permissões:'
while IFS=$'\t' read -r role member; do
  [[ -n "$role" ]] || continue
  if gc projects remove-iam-policy-binding "$project" --member="$member" --role="$role" --all --format=none; then
    say "  removida: $role de $member"
  else
    warn "  não removida: $role de $member"
  fi
done <<<"$rows"

say 'Apagando contas de serviço:'
while read -r email; do
  [[ -n "$email" ]] || continue
  if gc iam service-accounts delete "$email" --project="$project"; then
    say "  apagada: $email"
  else
    warn "  não apagada: $email"
  fi
done <<<"$accounts"

# A lista do Google pode demorar alguns segundos para refletir a exclusão.
for ((check = 1; check <= MAX_CHECKS; check++)); do
  read_leftovers
  if [[ -z "$rows$accounts" ]]; then
    say '' 'Tudo desfeito e conferido. Para não sobrar nem o projeto:' "  gcloud projects delete $project"
    exit 0
  fi
  if ((check < MAX_CHECKS)); then sleep "$WAIT_SECONDS"; fi
done

warn '' 'AINDA SOBROU:' "$rows" "$accounts"
die 'rode desfazer.sh de novo. Se insistir em sobrar, apague o projeto inteiro.'
