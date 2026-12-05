#!/usr/bin/env bash
#
# Construye el sidecar `phoson-bridge` con PyInstaller (onedir) y lo deja listo
# para empaquetarlo como recurso del bundle de Tauri, con los plugins:
# bgjobs, monitor, checkpoint, mcp, stt, swarm y peers.
#
#   scripts/build-sidecar.sh
#
# Variables:
#   PHOSON_ENGINE_DIR      ruta del engine (por defecto ../phoson-engine-minimal)
#
# La salida es `src-tauri/binaries/phoson-bridge/` (árbol onedir:
# ejecutable + libs), que `tauri.release.conf.json` declara como
# `bundle.resources` (map: `binaries/phoson-bridge` → `phoson-bridge`).
#
# Reproducibilidad: el venv se alinea con el `uv.lock` del engine (si hay `uv`)
# para que el bundle reciba EXACTAMENTE las versiones probadas en desarrollo,
# y un guardián verifica la compatibilidad openai↔httpx ANTES de congelar. Sin
# eso, alpha.32 salió roto: CI creó un venv con resolución fresca de pip e
# instaló openai 3.x —su capa HTTP ya es httpx2— y el sidecar congelado murió
# en `initialize` con "Invalid timeout: expected … httpx2.Timeout, got
# <class 'httpx.Timeout'>", porque el engine sigue pasando httpx clásico.
#
# ¿Por qué onedir y no onefile? El onefile re-extrae ~100 MB a un directorio
# temporal en CADA arranque: macOS valida la firma de cada `.so` recién
# extraído (vnode nuevo, sin caché de kernel) y el sidecar tardaba ~10 s en
# responder la primera RPC. Con onedir los archivos quedan dentro del bundle y
# solo el PRIMER arranque tras instalar paga esa validación (~10 s); los
# siguientes arrancan en ~0.2 s. Ver PERF.md §6.

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENGINE_DIR="${PHOSON_ENGINE_DIR:-$HERE/../phoson-engine-minimal}"
BRIDGE_DIR="$HERE/bridge"
OUT_DIR="$HERE/src-tauri/binaries"
WORK_DIR="$HERE/build/pyinstaller"

# Intérprete del venv del engine (POSIX o Windows).
if [ -x "$ENGINE_DIR/.venv/bin/python" ]; then
  PY="$ENGINE_DIR/.venv/bin/python"
elif [ -x "$ENGINE_DIR/.venv/Scripts/python.exe" ]; then
  PY="$ENGINE_DIR/.venv/Scripts/python.exe"
else
  echo "error: no hay venv en $ENGINE_DIR/.venv" >&2
  exit 1
fi

echo "==> Engine:   $ENGINE_DIR"
echo "==> Salida:   $OUT_DIR/phoson-bridge/ (onedir)"

# Instala paquetes en el venv del engine: uv si existe, si no pip.
install_pkgs() {
  if command -v uv >/dev/null 2>&1; then
    uv pip install --python "$PY" "$@"
  else
    "$PY" -m pip install "$@"
  fi
}

# 0) Build reproducible: instalar en el venv las versiones exactas del
#    `uv.lock` del engine. Se usa `uv export` + `uv pip install -r` (no
#    `uv sync`): sync es declarativo y PURGA del venv lo que no pidas —en el
#    venv de desarrollo de alguien eso borra otros extras (memory, computeruse,
#    ssh…)—, mientras que el export solo instala/ajusta lo del lock y deja el
#    resto intacto. El bundle debe recibir exactamente las versiones probadas
#    en dev: alpha.32 salió roto porque la resolución fresca de pip metió
#    openai 3.x (capa HTTP migrada a httpx2) y el sidecar congelado murió en
#    `initialize`. Sin `uv` o sin lock se sigue con el flujo pip de abajo
#    (pines de respaldo + guardián), que ya no basta por sí solo.
if command -v uv >/dev/null 2>&1 && [ -f "$ENGINE_DIR/uv.lock" ]; then
  echo "==> Instalando dependencias desde uv.lock (uv export)…"
  mkdir -p "$WORK_DIR"
  LOCK_REQS="$WORK_DIR/lock-requirements.txt"
  (
    cd "$ENGINE_DIR"
    uv export --frozen --format requirements-txt \
      --extra mcp --extra stt --extra checkpoint \
      --no-emit-project --no-dev --no-hashes \
      -o "$LOCK_REQS"
  )
  install_pkgs -r "$LOCK_REQS"
else
  echo "==> AVISO: sin uv o sin uv.lock en el engine; se instala con pip (resolución fresca)."
fi

# 1) PyInstaller + extras de los plugins que van dentro del bundle.
echo "==> Instalando PyInstaller y extras de plugins…"
install_pkgs pyinstaller
# `openai<3` es un PIN DE RESPALDO: con uv.lock manda el lock (hoy 2.33.0,
# compatible con el httpx clásico que usa el engine). En el flujo pip (sin
# uv/lock) evita que la resolución fresca meta openai 3.x —cuya capa HTTP es
# httpx2 y rechaza el `httpx.Timeout` del engine; ver guardián de abajo—.
# Quitar este pin SOLO de forma deliberada, cuando el engine soporte openai
# 3.x de verdad (código + lock + este guardián al día).
install_pkgs "mcp>=1.0.0,<2.0.0" "asyncpg>=0.29.0" "openai>=2.32.0,<3"
# STT (Moonshine): trae wheels solo para algunas plataformas (en macOS x86_64 el
# engine ya lo omite) y arrastra numpy + sounddevice, que es el que abre el micro.
# Best-effort: si no está, el sidecar se construye sin dictado y el paso 3 lo dice.
#
# NADA de fallback a una versión sin pin. phoson_plugin_stt usa la API builder
# (`MicTranscriber().language(...)`), que solo existe desde moonshine-voice 0.1.1;
# una 0.1.0 se instala, importa (`--stt-check` pasa) e incluso dicta WAV
# (`--stt-transcribe`), pero revienta al abrir el micrófono con
# "MicTranscriber.__init__() missing 1 required positional argument: 'model_path'".
# Así se rompió el bundle de macOS en v0.1.0-alpha.12: el pin falló en CI y el
# fallback instaló la 0.1.0.
if ! install_pkgs "moonshine-voice>=0.1.5" "sounddevice>=0.5.5"; then
  echo "==> AVISO: moonshine-voice>=0.1.5 no disponible aquí; se construye sin STT."
fi

# Compatibilidad de API del runtime que va a quedar congelado: el constructor SIN
# argumentos es el contrato que usa el motor. Se comprueba AQUÍ (en el build) y
# no en el micrófono del usuario. Solo se permite continuar sin STT cuando el
# runtime ni siquiera está (p. ej. macOS x86_64); si está pero con la API vieja,
# el build se aborta — mejor un release fallido que uno con dictado roto.
if "$PY" -c 'import moonshine_voice' 2>/dev/null; then
  if ! "$PY" -c 'from moonshine_voice import MicTranscriber; MicTranscriber()' 2>/dev/null; then
    echo "error: el moonshine-voice del venv no expone la API builder (MicTranscriber())." >&2
    echo "       Revisa por qué 'moonshine-voice>=0.1.5' no se pudo instalar." >&2
    exit 1
  fi
fi

# Guardián openai↔httpx (pre-freeze): el engine construye sus clientes con
# `timeout=sdk_timeout()` —un `httpx.Timeout` clásico— y openai>=3 migró su
# capa HTTP a httpx2, que rechaza ese tipo con TypeError en el constructor.
# El sidecar congelado con esa mezcla no llega ni a responder `initialize`
# (incidente de alpha.32). Se reproduce aquí la llamada exacta del engine:
# si falla, el build se aborta ANTES de congelar y distribuir.
echo "==> Verificando compatibilidad openai↔httpx…"
if ! "$PY" - <<'PYEOF'
from openai import AsyncOpenAI
from phoson_llm.utils import sdk_timeout

AsyncOpenAI(api_key="compat-check", timeout=sdk_timeout())
PYEOF
then
  echo "error: el openai del venv rechaza el timeout que construye el engine." >&2
  echo "       ¿openai>=3 (httpx2) con phoson_llm pasando httpx.Timeout clásico?" >&2
  echo "       El venv debe estar alineado con el uv.lock del engine (el paso 0" >&2
  echo "       lo instala); si el lock ya trae openai 3.x, adapta el engine a" >&2
  echo "       httpx2 antes de volver a congelar." >&2
  exit 1
fi

# 2) Build (onedir): el COLLECT del spec deja el árbol en `$OUT_DIR/phoson-bridge/`.
EXT=""
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) EXT=".exe" ;;
esac
mkdir -p "$OUT_DIR" "$WORK_DIR"
rm -rf "$OUT_DIR/phoson-bridge"
(
  cd "$ENGINE_DIR"
  PHOSON_ENGINE_DIR="$ENGINE_DIR" "$PY" -m PyInstaller \
    --clean --noconfirm \
    --distpath "$OUT_DIR" \
    --workpath "$WORK_DIR" \
    "$BRIDGE_DIR/phoson_bridge.spec"
)
test -f "$OUT_DIR/phoson-bridge/phoson-bridge$EXT" || {
  echo "error: el build no produjo $OUT_DIR/phoson-bridge/phoson-bridge$EXT" >&2
  exit 1
}

# 3) Verificación del dictado: un congelado sin el runtime de voz responde igual y
#    la UI solo muestra "no soportado", así que se comprueba aquí, con el propio
#    binario (`--stt-check` imprime el estado de STT y sale 0/1). No es fatal: en
#    macOS x86_64 no hay wheel de Moonshine y el build debe seguir sirviendo.
BIN="$OUT_DIR/phoson-bridge/phoson-bridge$EXT"
STT_JSON="$WORK_DIR/stt-check.json"
echo "==> Comprobando el dictado dentro del binario…"
if "$BIN" --stt-check >"$STT_JSON" 2>/dev/null; then
  echo "    STT operativo: $(tr -d '\r\n\t ' <"$STT_JSON" | cut -c1-200)"
  # Y la prueba de fondo: Moonshine trae WAVs de ejemplo en el paquete. Dictar uno
  # con el binario congelado prueba onnxruntime, la descarga del modelo y el
  # empaquetado sin depender de un micrófono (ni de que nadie hable).
  SAMPLE="$("$PY" -c 'import os, moonshine_voice as m
p = os.path.join(os.path.dirname(m.__file__), "assets", "two_cities.wav")
print(p if os.path.isfile(p) else "")' 2>/dev/null || true)"
  if [ -n "$SAMPLE" ]; then
    echo "==> Dictando un WAV de ejemplo con el binario…"
    if "$BIN" --stt-transcribe "$SAMPLE" en >"$WORK_DIR/stt-transcribe.json" 2>/dev/null; then
      echo "    $(tr -d '\r\n\t ' <"$WORK_DIR/stt-transcribe.json" | cut -c1-160)"
    else
      echo "==> AVISO: el binario no dictó el WAV de ejemplo:"
      sed 's/^/    /' "$WORK_DIR/stt-transcribe.json"
      echo "    (revisa red/SSL para la descarga del modelo dentro del congelado)"
    fi
  fi
else
  echo "==> AVISO: este binario NO trae dictado operativo:"
  sed 's/^/    /' "$STT_JSON"
  echo "    (si es por falta de PortAudio en Linux: apt install libportaudio2)"
fi

echo "==> Listo: $OUT_DIR/phoson-bridge/"
echo "    Build de release:  pnpm tauri build --config src-tauri/tauri.release.conf.json"
echo "    (en dev no hace falta el binario: el sidecar cae al fallback de Python)"
