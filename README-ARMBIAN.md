# «Кружева» на Armbian с Caddy

Пакет содержит `dist` (сайт), `server` (API), `compose.server.yaml` и пример Caddyfile. Данные событий, площадок и броней будут лежать в `/opt/kruzheva/data/kruzheva.sqlite`. Папку `data` не удаляйте при обновлениях.

## Установка

1. Скопируйте актуальный архив сайта на сервер и распакуйте его в `/opt/kruzheva`.
2. Найдите сеть контейнера Caddy: `docker inspect caddy --format '{{range $name,$network := .NetworkSettings.Networks}}{{println $name}}{{end}}'`.
3. В `/opt/kruzheva` выполните `cp server.env.example .env`, затем откройте `.env` в редакторе. Укажите публичный адрес сайта в `SITE_ORIGIN`, найденную сеть в `CADDY_NETWORK` и длинный случайный пароль в `ADMIN_PASSWORD`. Для пароля можно использовать `openssl rand -hex 24`. Выполните `chmod 600 .env`.
4. Соберите и запустите API: `cd /opt/kruzheva && docker compose -f compose.server.yaml up -d --build`.
5. В существующем `/opt/caddy/docker-compose.yml` у сервиса Caddy добавьте в список `volumes` строку `- /opt/kruzheva/dist:/srv/kruzheva:ro` (если её ещё нет).
6. В `/opt/caddy/conf/Caddyfile` добавьте блок из `Caddyfile.site.example`. Замените домен, если он отличается от примера.
7. Проверьте Caddyfile: `docker exec caddy caddy validate --config /etc/caddy/Caddyfile`. Примените Compose: `cd /opt/caddy && docker compose up -d caddy`.
8. Проверьте `https://test.asgaroth.ru/api/health` и затем откройте сайт. Для входа в `/admin` используйте пароль из `.env`.

DNS-запись домена должна вести на публичный адрес, используемый существующим Caddy. API доступен только контейнерам в сети Caddy; отдельный порт на роутере открывать не нужно.

## Перенос текущих событий

На старом сайте откройте кабинет и нажмите «Скачать резервную копию». На новом сайте войдите в `/admin` и нажмите «Загрузить резервную копию». Импорт заменяет события, площадки и брони в базе сервера. Храните файл резервной копии приватно: в нём могут быть имена гостей.

## Повторное открытие приглашений

После бронирования зритель может открыть приглашение через «Мои приглашения» на том же устройстве. Если SMTP настроен, сайт отправляет приглашение с QR-кодом на почту из брони. Для повторной отправки зритель вводит только адрес почты; ответ не сообщает, найдены ли брони. Секретная ссылка в письме открывает приглашение на любом устройстве. В кабинете организатор видит статус письма и может повторить отправку для конкретной брони. При отмене брони ссылка перестаёт работать. Старые ручные брони без адреса почты этим способом не восстанавливаются.

## Почтовая отправка

Сайт подключается к существующему Stalwart на `mail.asgaroth.ru:465` через внешний Docker network `mail_net`. Для отправки добавьте в `/opt/kruzheva/.env` параметры `SMTP_ENABLED`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL` и `SMTP_FROM_NAME` из `README-MAIL-ARMBIAN.md`. Пароль почтового аккаунта не записывайте в Git или чат. Соединение требует действительный TLS-сертификат для `mail.asgaroth.ru`; при подключении по внутреннему имени контейнера укажите `SMTP_TLS_SERVERNAME=mail.asgaroth.ru`. Stalwart сам пересылает письма через Brevo; сайт к Brevo не подключается. После изменения `.env` выполните `docker compose -f compose.server.yaml up -d --build --force-recreate`.

## Обновление сайта

Скопируйте новые `dist`, `server` и `compose.server.yaml` в `/opt/kruzheva`, оставив `data` и `.env`. Выполните `cd /opt/kruzheva && docker compose -f compose.server.yaml up -d --build --force-recreate`. Для почтовой функции нужны и сайт, и новый API.

## Резервное копирование базы

Остановите API, скопируйте файл базы и снова запустите API:

```bash
cd /opt/kruzheva
docker compose -f compose.server.yaml stop kruzheva-api
cp data/kruzheva.sqlite /root/kruzheva-backup.sqlite
docker compose -f compose.server.yaml start kruzheva-api
```

## Поведение при недоступности API

Серверная установка должна отдавать `/server-mode.json` с `{"server":true}`. Если API недоступен или вместо данных возвращает HTML, формы рабочего сайта не переключаются на локальные демоданные. Для отдельной статической демокопии укажите `{"server":false}`; локальный режим включится только при ответе 404 на `/api/public`. Не используйте эту настройку на рабочем сайте.

## Индексация

Пример Caddyfile помечает кабинет, страницы приглашений и управления бронью, а также API как `noindex`. Для публично доступного демодомена дополнительно включите строку `header X-Robots-Tag "noindex, nofollow"` для всего сайта. Не включайте её на рабочем домене, где публичные страницы должны индексироваться. Не закрывайте эти адреса в robots.txt только ради noindex: поисковый робот должен суметь получить заголовок. Это правило индексации, а не ограничение доступа.
