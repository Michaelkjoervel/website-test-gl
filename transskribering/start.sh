#!/usr/bin/env bash
# Starter transskriberingssystemet med Docker. Kør:  bash transskribering/start.sh
# Brug "--ny-nogle" for at udskifte en gemt OpenAI-nøgle.
set -euo pipefail

cd "$(dirname "$0")"
ENV_FILE=".env"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker er ikke installeret. Installér Docker Desktop, eller brug GitHub Codespaces." >&2
  exit 1
fi

saved_key=""
if [[ -f "$ENV_FILE" ]]; then
  saved_key="$(grep -E '^OPENAI_API_KEY=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)"
fi
key="${saved_key:-${OPENAI_API_KEY:-}}"
[[ "${1:-}" == "--ny-nogle" ]] && key=""

check_key() {
  # Returnerer HTTP-status fra OpenAI (200 = gyldig, 401 = ugyldig, 000 = intet netværk)
  curl -s -o /dev/null -w "%{http_code}" --max-time 15 \
    -H "Authorization: Bearer $1" https://api.openai.com/v1/models || echo "000"
}

while true; do
  if [[ -z "$key" ]]; then
    echo
    echo "Indsæt din OpenAI-nøgle (den starter med sk-). Teksten vises ikke, mens du skriver/indsætter:"
    read -rs key
    echo
    key="$(echo -n "$key" | tr -d '[:space:]')"
  fi
  if [[ "$key" != sk-* ]]; then
    echo "Det ligner ikke en OpenAI-nøgle (skal starte med sk-). Prøv igen."
    key=""
    continue
  fi
  status="$(check_key "$key")"
  if [[ "$status" == "200" ]]; then
    echo "✓ Nøglen virker."
    break
  elif [[ "$status" == "401" ]]; then
    echo "✗ OpenAI afviste nøglen (ugyldig eller slettet). Opret en ny på platform.openai.com/api-keys."
    key=""
  else
    echo "! Kunne ikke tjekke nøglen hos OpenAI (svar: $status). Fortsætter alligevel."
    break
  fi
done

# Gem nøglen i .env (kun læsbar for dig) og bevar eventuelle andre indstillinger
touch "$ENV_FILE"
chmod 600 "$ENV_FILE"
grep -vE '^OPENAI_API_KEY=' "$ENV_FILE" > "$ENV_FILE.tmp" || true
echo "OPENAI_API_KEY=$key" >> "$ENV_FILE.tmp"
mv "$ENV_FILE.tmp" "$ENV_FILE"
chmod 600 "$ENV_FILE"
export OPENAI_API_KEY="$key"

echo
echo "Bygger og starter systemet (første gang tager det et par minutter)..."
docker compose up --build -d

echo -n "Venter på at serveren er klar"
for _ in $(seq 1 90); do
  if curl -fs http://localhost:8000/api/health 2>/dev/null | grep -q '"ready":true'; then
    echo " ✓"
    if [[ -n "${CODESPACE_NAME:-}" ]]; then
      url="https://${CODESPACE_NAME}-8080.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
    else
      url="http://localhost:8080"
    fi
    echo
    echo "Systemet kører. Åbn:  $url"
    echo
    echo "Se log:     docker compose -f transskribering/docker-compose.yml logs -f backend"
    echo "Stop:       docker compose -f transskribering/docker-compose.yml down"
    exit 0
  fi
  echo -n "."
  sleep 2
done

echo
echo "Serveren svarede ikke i tide. Her er de seneste logs:" >&2
docker compose logs --tail 40 backend >&2
exit 1
