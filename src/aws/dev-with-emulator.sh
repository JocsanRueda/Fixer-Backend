#!/usr/bin/env bash
set -euo pipefail

PORT="${AWS_EMULATOR_PORT:-9297}"
EMULATOR_DIR="${HOME}/.aws/emulator/${PORT}"
ENDPOINT="https://127.0.0.1:${PORT}"
HEALTH_URL="${ENDPOINT}/__admin/health"
# Solo necesario si corres el emulador desde la carpeta del código fuente (Cargo.toml)
AWS_EMULATOR_SRC_DIR="${AWS_EMULATOR_SRC_DIR:-}"

EXTRA_ARGS=()
if [[ "${PORT}" != "9297" ]]; then
  EXTRA_ARGS=(-p "${PORT}")
fi

EMU_PID=""
cleanup() {
  if [[ -n "${EMU_PID}" ]] && kill -0 "${EMU_PID}" 2>/dev/null; then
    echo ""
    echo "Deteniendo AWS Emulator (PID ${EMU_PID})..."
    kill -TERM "${EMU_PID}" 2>/dev/null || true
    wait "${EMU_PID}" 2>/dev/null || true
  fi
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

is_healthy() {
  [[ -f "${EMULATOR_DIR}/ca.pem" ]] \
    && [[ -f "${EMULATOR_DIR}/emulator_credentials" ]] \
    && curl -sf --cacert "${EMULATOR_DIR}/ca.pem" "${HEALTH_URL}" >/dev/null 2>&1
}

if is_healthy; then
  echo "AWS Emulator ya está activo en ${ENDPOINT}; reutilizando la instancia."
else
  if command -v aws-emulator >/dev/null 2>&1; then
    aws-emulator "${EXTRA_ARGS[@]}" </dev/null &
    EMU_PID=$!
  elif [[ -n "${AWS_EMULATOR_SRC_DIR}" ]]; then
    EMU_BIN="${AWS_EMULATOR_SRC_DIR}/target/debug/aws-emulator-router"
    if [[ ! -x "${EMU_BIN}" ]]; then
      echo "Compilando aws-emulator-router..."
      (cd "${AWS_EMULATOR_SRC_DIR}" && cargo build -p aws-emulator-router)
    fi
    if [[ ! -x "${EMU_BIN}" ]]; then
      echo "No se encontró el binario en ${EMU_BIN}. Revisa el nombre real dentro de target/debug/." >&2
      exit 1
    fi
    "${EMU_BIN}" "${EXTRA_ARGS[@]}" </dev/null &
    EMU_PID=$!
  else
    echo "No se encontró 'aws-emulator'. Instálalo o define AWS_EMULATOR_SRC_DIR." >&2
    exit 1
  fi

  echo "Esperando a que AWS Emulator esté listo en ${ENDPOINT}..."
  ready=0
  for _ in $(seq 1 60); do
    if ! kill -0 "${EMU_PID}" 2>/dev/null; then
      echo "AWS Emulator se cerró inesperadamente durante el arranque." >&2
      exit 1
    fi
    if is_healthy; then
      ready=1
      break
    fi
    sleep 0.5
  done

  if [[ "${ready}" -ne 1 ]]; then
    echo "Tiempo de espera agotado esperando ${HEALTH_URL}." >&2
    exit 1
  fi
fi

# Limpia credenciales reales y apunta Node/SDK al emulador recién iniciado
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_PROFILE
export AWS_ENDPOINT_URL="${ENDPOINT}"
export AWS_SHARED_CREDENTIALS_FILE="${EMULATOR_DIR}/emulator_credentials"
export AWS_CONFIG_FILE="${EMULATOR_DIR}/config"
export AWS_CA_BUNDLE="${EMULATOR_DIR}/ca.pem"
export NODE_EXTRA_CA_CERTS="${EMULATOR_DIR}/ca.pem"

# Opcional: recrea aquí recursos en memoria que tu backend espere al iniciar
# aws s3 mb s3://fixer-local-bucket 2>/dev/null || true

echo "AWS Emulator listo. Iniciando NestJS..."
# No uses 'exec' aquí para que el trap cleanup pueda apagar el emulador al salir
pnpm exec nest start --watch