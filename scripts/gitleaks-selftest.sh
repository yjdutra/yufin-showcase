#!/usr/bin/env bash
# Autoteste das regras custom do .gitleaks.toml (G1-M2).
# Gera amostras FALSAS em diretório temporário (nada disso é commitado, para não
# disparar o scan do repo): as de "deve detectar" precisam gerar achado; os
# placeholders <...> não podem. Uso: bash scripts/gitleaks-selftest.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v gitleaks >/dev/null 2>&1; then
  echo "gitleaks-selftest: gitleaks não encontrado." >&2
  exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cfg="$PWD/.gitleaks.toml"

# fragmentos separados para o fonte deste script não casar com as regras
pg="postgres""ql://"
ot="otpauth://""totp/YuFin:eu?issuer=YuFin&secret="
br="Bear""er "
ar='$argon2''id$v=19$m=19456,t=2,p=1$'

rw=".up.rail""way.app"

mkdir -p "$tmp/bad" "$tmp/ok"
printf 'DATABASE_URL=%sdono:Zk3pQ9vL2mX8@db.interno:5432/yufin\n' "$pg" >"$tmp/bad/pg.txt"
printf 'x %sJBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP\n' "$ot" >"$tmp/bad/otp.txt"
printf 'claude mcp add yufin https://x.invalid/mcp --header "Authorization: %sZk3pQ9vL2mX8aB4cD5eF6gH7iJ8kL9mN0pR1sT2"\n' "$br" >"$tmp/bad/bearer.txt"
printf "WEB_PASSWORD_HASH='%sc29tZXNhbHRzYWx0cw\$aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaA'\n" "$ar" >"$tmp/bad/phc.txt"
printf 'PUBLIC_ORIGIN=https://exemplo-production%s\n' "$rw" >"$tmp/bad/host.txt"

printf 'DATABASE_URL=%s<usuario>:<senha>@<host>:5432/<banco>\n' "$pg" >"$tmp/ok/pg.txt"
printf 'x %s<base32-do-segredo>\n' "$ot" >"$tmp/ok/otp.txt"
printf 'Authorization: %s<token>\n' "$br" >"$tmp/ok/bearer.txt"
printf "WEB_PASSWORD_HASH='<hash-argon2id>'\n" >"$tmp/ok/phc.txt"
printf 'PUBLIC_ORIGIN=https://yufin%s e https://<dominio>%s\n' "$rw" "$rw" >"$tmp/ok/host.txt"

fail=0
for f in "$tmp"/bad/*; do
  if gitleaks dir --no-banner --redact --config "$cfg" --exit-code 7 "$f" >/dev/null 2>&1; then
    echo "FALHA: amostra falsa NÃO detectada: $(basename "$f")" >&2
    fail=1
  fi
done
for f in "$tmp"/ok/*; do
  if ! gitleaks dir --no-banner --redact --config "$cfg" --exit-code 7 "$f" >/dev/null 2>&1; then
    echo "FALHA: placeholder detectado indevidamente: $(basename "$f")" >&2
    fail=1
  fi
done
[ "$fail" -eq 0 ] && echo "gitleaks-selftest: ok (5 detectadas, 5 placeholders livres)"
exit "$fail"
