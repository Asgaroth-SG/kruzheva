# Почта для сайта «Кружева»

Сайт отправляет письма через существующий Stalwart по `mail.asgaroth.ru:465`. Stalwart сам маршрутизирует исходящие письма через Brevo SMTP Relay; сайт с Brevo не соединяется. Соединение с Stalwart использует TLS с начала соединения и обязательно проверяет сертификат для `mail.asgaroth.ru`.

## Настройки

В `/opt/kruzheva/.env` добавьте параметры ниже. Пароль впишите только в этот файл на сервере; файл должен иметь права `600` и не входит в архив сайта.

```dotenv
SMTP_ENABLED=true
SMTP_HOST=mail.asgaroth.ru
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=demo@asgaroth.ru
SMTP_PASSWORD=
SMTP_FROM_EMAIL=demo@asgaroth.ru
SMTP_FROM_NAME="Ансамбль танца «Кружева»"
```

Сайт использует внешний Docker network `mail_net` вместе с существующей сетью Caddy. Убедитесь, что сеть существует: `docker network inspect mail_net`. Пароль, SMTP-аккаунт, адрес и имя отправителя читаются из окружения: при смене ящика исходный код менять не нужно.

Если `mail.asgaroth.ru:465` недоступен из API-контейнера, но Stalwart слушает внутри `mail_net`, укажите его имя в сети в `SMTP_HOST` и добавьте `SMTP_TLS_SERVERNAME=mail.asgaroth.ru`. Тогда соединение пойдёт по внутренней сети, а сертификат всё равно будет проверен для публичного имени. Не отключайте проверку TLS.

После обновления архива и `.env` выполните:

```bash
cd /opt/kruzheva
chmod 600 .env
docker compose -f compose.server.yaml config --quiet
docker compose -f compose.server.yaml up -d --build --force-recreate
docker compose -f compose.server.yaml logs --tail=30 kruzheva-api
```

Проверка доступности SMTP и сертификата из API-контейнера без пароля:

```bash
docker compose -f compose.server.yaml exec kruzheva-api node -e 'const tls=require("node:tls");const s=tls.connect({host:process.env.SMTP_HOST,port:Number(process.env.SMTP_PORT),servername:process.env.SMTP_TLS_SERVERNAME||process.env.SMTP_HOST,rejectUnauthorized:true,timeout:5000},()=>{console.log("TLS verified:",s.authorized);s.end()});s.on("error",e=>{console.error(e.code||e.message);process.exitCode=1});s.on("timeout",()=>{console.error("Timeout");s.destroy();process.exitCode=1})'
```

Проверьте тестовую бронь на собственном адресе, открытие приглашения из письма и повторную отправку из кабинета. Если сертификат Stalwart недействителен или не соответствует `mail.asgaroth.ru`, отправка завершится ошибкой и бронь останется сохранённой; в кабинете можно будет повторить отправку после исправления TLS.
