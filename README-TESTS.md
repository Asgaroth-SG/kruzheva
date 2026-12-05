# TEST-01: автопроверки «Кружев»

GitHub Actions запускает семь серверных проверок и один сценарий в Chromium при пуше в `release-preparation` и при изменениях pull request в эту ветку. В Actions выберите **TEST-01 · Проверки Кружев**. Там виден результат каждой проверки; у задания Chromium есть HTML-отчёт `chromium-report` и трассировка при сбое.

Сценарий Chromium открывает настоящие страницы из `dist` и пользуется настоящим API. Тестовый концерт хранится в отдельной SQLite в памяти. Подменяется только отправка почты: код и ссылки попадают в тестовую почту в памяти. Реальные письма не отправляются, демосайт и Armbian не задействованы.

## Запуск локально (Node.js 24)

Из корня репозитория:

```bash
cd server
npm ci
for check in booking-integrity checkout csv logging mail recovery; do
  node "$check-check.mjs" || exit 1
done
node run-integration-check.mjs
npx playwright install chromium
npx playwright test
```

Если на Linux не хватает системных пакетов для Chromium, используйте `npx playwright install --with-deps chromium`. Результат браузерного теста: `server/playwright-report/index.html`.
