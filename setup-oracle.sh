#!/usr/bin/env bash
# Установка Clipwen на чистую Ubuntu (Oracle Cloud Always Free). Запуск:
#   bash setup-oracle.sh https://github.com/ВАШ_ЛОГИН/clipwen.git [ваш-домен.ру]
set -euo pipefail
REPO="${1:?Укажите адрес репозитория: bash setup-oracle.sh https://github.com/LOGIN/clipwen.git [домен]}"; DOMAIN="${2:-}"
APP=/opt/clipwen; DATA=/var/lib/clipwen

sudo apt-get update -y && sudo apt-get install -y git curl build-essential python3 ca-certificates
if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 18 ]; then curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt-get install -y nodejs; fi
command -v pm2 >/dev/null || sudo npm i -g pm2

[ -d "$APP/.git" ] || sudo git clone "$REPO" "$APP"; sudo chown -R "$USER":"$USER" "$APP"; sudo mkdir -p "$DATA"; sudo chown "$USER":"$USER" "$DATA"
cd "$APP" && git pull --ff-only && npm ci --omit=dev
[ -f .env ] || { cp env.example .env; sed -i "s#^DATA_DIR=.*#DATA_DIR=$DATA#" .env; }
pm2 start ecosystem.config.js --update-env || pm2 restart clipwen --update-env
pm2 save; sudo env PATH="$PATH" pm2 startup systemd -u "$USER" --hp "$HOME" >/dev/null || true

# Файрвол Ubuntu на Oracle блокирует всё, кроме SSH: открываем 80/443 ПЕРЕД правилом REJECT
for p in 80 443; do sudo iptables -C INPUT -p tcp --dport $p -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 5 -p tcp --dport $p -j ACCEPT; done
sudo apt-get install -y iptables-persistent >/dev/null 2>&1 || true; sudo netfilter-persistent save >/dev/null 2>&1 || true

if [ -n "$DOMAIN" ]; then   # HTTPS через Caddy (нужен для звонков, микрофона, push-уведомлений)
  sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo apt-get update -y && sudo apt-get install -y caddy
  printf '%s {\n\treverse_proxy 127.0.0.1:3000\n}\n' "$DOMAIN" | sudo tee /etc/caddy/Caddyfile >/dev/null; sudo systemctl restart caddy
  echo "Готово: https://$DOMAIN"
else
  sudo iptables -t nat -C PREROUTING -p tcp --dport 80 -j REDIRECT --to-port 3000 2>/dev/null || sudo iptables -t nat -I PREROUTING -p tcp --dport 80 -j REDIRECT --to-port 3000; sudo netfilter-persistent save >/dev/null 2>&1 || true
  echo "Готово: http://$(curl -s ifconfig.me)  (без домена звонки и push работать не будут — нужен HTTPS)"
fi
