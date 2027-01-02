#!/usr/bin/env bash
set -euo pipefail
PORT="${AWS_EMULATOR_PORT:-9297}"
EMULATOR_DIR="${HOME}/.aws/emulator/${PORT}"
ENDPOINT="https://127.0.0.1:${PORT}"
HEALTH_URL="${ENDPOINT}/__admin/health"
AWS_EMULATOR_SRC_DIR="${AWS_EMULATOR_SRC_DIR:-}"

EXTRA_ARGS=()
if [[ "${PORT}" != "9297" ]]; then
  EXTRA_ARGS=(-p "${PORT}")
fi

EMU_PID=""
NEST_PID=""

terminate_process() {
  local pid="$1"
  local label="$2"
  if [[ -z "${pid}" ]] || ! kill -0 "${pid}" 2>/dev/null; then
    return
  fi

  echo ""
  echo "Deteniendo ${label} (PID ${pid})..."
  kill -TERM "${pid}" 2>/dev/null || true

  for _ in $(seq 1 20); do
    if ! kill -0 "${pid}" 2>/dev/null; then
      wait "${pid}" 2>/dev/null || true
      return
    fi
    sleep 0.25
  done

  kill -KILL "${pid}" 2>/dev/null || true
  wait "${pid}" 2>/dev/null || true
}

cleanup() {
  if [[ -n "${NEST_PID}" ]]; then
    terminate_process "${NEST_PID}" "NestJS"
  fi
  if [[ -n "${EMU_PID}" ]]; then
    terminate_process "${EMU_PID}" "AWS Emulator"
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
unset AWS_PROFILE AWS_SESSION_TOKEN STORAGE_SESSION_TOKEN

get_cred() {
  sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" "${EMULATOR_DIR}/emulator_credentials" \
    | head -n1 | tr -d '\r' | sed 's/[[:space:]]*$//'
}

export AWS_ACCESS_KEY_ID="$(get_cred aws_access_key_id)"
export AWS_SECRET_ACCESS_KEY="$(get_cred aws_secret_access_key)"

missing_credentials=()
[[ -n "${AWS_ACCESS_KEY_ID}" ]] || missing_credentials+=("aws_access_key_id")
[[ -n "${AWS_SECRET_ACCESS_KEY}" ]] || missing_credentials+=("aws_secret_access_key")
if [[ "${#missing_credentials[@]}" -gt 0 ]]; then
  printf "Credenciales de AWS ausentes o vacías en emulator_credentials: %s\n" \
    "${missing_credentials[*]}" >&2
  exit 1
fi

export STORAGE_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID}"
export STORAGE_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY}"

SESSION_TOKEN="$(get_cred aws_session_token)"
if [[ -n "${SESSION_TOKEN}" ]]; then
  export AWS_SESSION_TOKEN="${SESSION_TOKEN}"
  export STORAGE_SESSION_TOKEN="${SESSION_TOKEN}"
fi

export AWS_ENDPOINT_URL="${ENDPOINT}"
export AWS_SHARED_CREDENTIALS_FILE="${EMULATOR_DIR}/emulator_credentials"
export AWS_CONFIG_FILE="${EMULATOR_DIR}/config"
export AWS_CA_BUNDLE="${EMULATOR_DIR}/ca.pem"
export NODE_EXTRA_CA_CERTS="${EMULATOR_DIR}/ca.pem"
export AWS_EMULATOR_ENABLED="true"
export AWS_EMULATOR_ENDPOINT="${ENDPOINT}"
export STORAGE_ENDPOINT="${ENDPOINT}"
export STORAGE_REGION="${AWS_REGION:-us-east-1}"
export STORAGE_PROVIDER_CODE="S3"

echo "Credenciales cargadas desde el emulador."

get_env_value() {
  local key="$1"
  if [[ -f .env ]]; then
    sed -n "s/^${key}=[[:space:]]*//p" .env | head -n1 | tr -d '\r'
  fi
}

BUCKET="${STORAGE_BUCKET:-$(get_env_value STORAGE_BUCKET)}"
BUCKET="${BUCKET:-private-documents}"
export STORAGE_BUCKET="${BUCKET}"

head_output="$(mktemp)"
if aws s3api head-bucket --bucket "${BUCKET}" --endpoint-url "${ENDPOINT}" --no-cli-pager >"${head_output}" 2>&1; then
  echo "Bucket '${BUCKET}' ya existe."
else
  head_status=$?
  head_details="$(tr '\n' ' ' <"${head_output}" | tr -s '[:space:]')"
  rm -f "${head_output}"

  if grep -Eqi "404|nosuchbucket|notfound" <<<"${head_details}"; then
    echo "Bucket '${BUCKET}' ausente. Creándolo..."
    aws s3 mb "s3://${BUCKET}" --endpoint-url "${ENDPOINT}" --no-cli-pager
  elif grep -Eqi "401|403|accessdenied|invalidaccesskey|signaturedoesnotmatch|expiredtoken|authorization" <<<"${head_details}"; then
    echo "Fallo de autenticación al comprobar el bucket '${BUCKET}'. Verifica las credenciales del emulador." >&2
    exit 1
  elif grep -Eqi "could not|couldn't|unable to|failed to|timeout|timed out|connect|resolve|tls|ssl|max attempts" <<<"${head_details}"; then
    echo "Fallo de red/TLS al comprobar el bucket '${BUCKET}' en ${ENDPOINT}." >&2
    exit 1
  else
    echo "No se pudo comprobar el bucket '${BUCKET}' (AWS CLI exit ${head_status})." >&2
    exit 1
  fi
fi
rm -f "${head_output}"

echo "Endpoint efectivo de storage: ${STORAGE_ENDPOINT}"
echo "Generando cliente Prisma..."
pnpm prisma:generate
pnpm exec prisma validate
if [[ ! -f src/generated/prisma/client.ts && ! -f generated/prisma/client.ts ]]; then
  echo "El cliente Prisma no fue generado en una ruta esperada." >&2
  exit 1
fi

echo "AWS Emulator listo. Iniciando NestJS..."
pnpm exec nest start --watch &
NEST_PID=$!
wait "${NEST_PID}"
nest_status=$?
NEST_PID=""
exit "${nest_status}"