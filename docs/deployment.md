# Публикация статического редактора на GitHub Pages

Приложение `@gost/web` — полностью статический SPA: после сборки всё лежит в `packages/web/dist`, серверная часть и секреты не нужны. Публикация настроена на GitHub Pages для **project site** по адресу `https://<owner>.github.io/<repo>/`, поэтому сборка для Pages выполняется с базовым путём `/<repo>/`.

## Файлы настройки

- `.github/workflows/ci.yml` — обязательные проверки при `push` в любую ветку и при `pull_request`: `npm ci`, `npm run typecheck`, `npm test`, `npm run build`. Права workflow ограничены `contents: read`.
- `.github/workflows/pages.yml` — ручная сборка и публикация на GitHub Pages. Запускается **только** через `workflow_dispatch` и **только** для ветки `main`; автоматической публикации по `push` нет.
- `packages/web/vite.config.ts` — поддерживает переменную окружения `VITE_BASE_PATH` (по умолчанию `/`), нормализуя ведущий и завершающий `/`. От этого значения зависят пути к JS/CSS и к динамически подгружаемому чанку экспорта PDF (`pdf-lib`).

## Требования

- Node.js **24** (LTS). Проект использует Vite 8 (`^20.19.0 || >=22.12.0`), Vitest 5 (`^22.12.0 || ^24.0.0 || >=26.0.0`) и jsdom 31 (`^22.22.2 || ^24.15.0 || >=26.0.0`); Node 24 удовлетворяет всем ограничениям. В обоих workflow закреплён `node-version: '24'`.
- npm из состава Node.js; зависимости ставятся строго по `package-lock.json` через `npm ci`.
- Для публикации в репозитории должна быть включена возможность использовать GitHub Actions и GitHub Pages.

## Локальные проверки

Из корня репозитория:

```bash
npm ci
npm run typecheck
npm test
npm run build
```

Локальная сборка без переменной окружения использует `base: '/'` и подходит для обычного статического сервера в корне.

### Проверка сборки в подкаталоге (как на GitHub Pages)

Bash/Linux/macOS:

```bash
VITE_BASE_PATH=/gost-block-schema/ npm run build
```

PowerShell:

```powershell
$env:VITE_BASE_PATH='/gost-block-schema/'
npm run build
Remove-Item Env:VITE_BASE_PATH
```

Замените `gost-block-schema` на фактическое имя репозитория. Затем раздайте содержимое `packages/web/dist` так, чтобы оно было доступно по пути `/gost-block-schema/` (например, скопируйте `dist` в каталог `site/gost-block-schema` и запустите в `site` любой локальный статический сервер), откройте `http://localhost:<port>/gost-block-schema/` и проверьте:

1. Страница и редактор загружаются без ошибок 404 в консоли и вкладке Network; все запросы к `assets/*` идут по пути `/gost-block-schema/assets/...`.
2. Экспорт SVG и PNG работает (скачивается файл).
3. Экспорт PDF работает: открывается диалог параметров печати, после подтверждения скачивается корректный PDF. При первом запуске экспорта PDF динамически загружается отдельный JS-чанк из `/gost-block-schema/assets/...`; он не должен запрашиваться с корня `/assets/...`.

Для проверки обычной локальной разработки без подкаталога переменную `VITE_BASE_PATH` задавать не нужно: `npm run dev` откроет приложение в корне.

## Активация публикации (один раз)

1. Убедитесь, что изменения с workflow и `vite.config.ts` находятся в ветке `main` (после обычного ревью и коммита).
2. В настройках репозитория откройте **Settings → Pages** и в разделе **Build and deployment** выберите **Source: GitHub Actions**. Без этого шаг `deploy-pages` не сможет опубликовать сайт.
3. При необходимости ограничьте окружение `github-pages` (Settings → Environments → `github-pages`): например, добавьте Required reviewers. Workflow уже использует это окружение для job `deploy`.
4. Отдельные секреты и PAT не требуются: используются стандартные `GITHUB_TOKEN` и OIDC (`id-token: write`).

## Ручной запуск деплоя

1. Перейдите в **Actions → Deploy GitHub Pages → Run workflow**.
2. Выберите ветку **main** и подтвердите запуск.
3. Workflow сначала выполнит `npm ci`, `typecheck`, `test` и сборку с `VITE_BASE_PATH=/<имя-репозитория>/` (имя подставляется из `github.event.repository.name`), затем загрузит `packages/web/dist` как артефакт Pages и выполнит `actions/deploy-pages`.
4. По завершении ссылка на сайт будет в окружении `github-pages` и в логе job `deploy`. Ожидаемый адрес: `https://<owner>.github.io/<repo>/`.

При запуске `workflow_dispatch` из любой ветки, кроме `main`, или из тега job `build` и `deploy` пропускаются, публикация не происходит.

## Права и ограничения

- В `pages.yml` права по умолчанию пустые (`permissions: {}`). Job `build` получает только `contents: read`, job `deploy` — только `pages: write` и `id-token: write`. Лишних прав на запись в репозиторий или содержимое пакетов нет.
- Публикация не запускается автоматически ни по `push`, ни по `pull_request`, ни по расписанию — только вручную через `workflow_dispatch` из `main`.
- Параллельные запуски деплоя сериализуются через `concurrency: group: pages` с `cancel-in-progress: false`, чтобы не прервать активную публикацию.
- Workflow рассчитан на project site в подкаталоге `/<repo>/`. Если репозиторий называется `<owner>.github.io` (user/organization site) или к Pages подключён собственный домен, сайт должен публиковаться из корня: замените в `pages.yml` значение `VITE_BASE_PATH` на `/` (и при необходимости перепроверьте локальной сборкой).
- GitHub Pages отдаёт только статические файлы; здесь нет серверного API. Пользовательские данные редактора хранятся в браузере (IndexedDB/localStorage), а функции с File System Access API зависят от браузера и работают не везде; на GitHub Pages сайт доступен по HTTPS.
- Если Pages в репозитории не включены или выбран другой источник публикации, job `deploy` завершится ошибкой — включите **Source: GitHub Actions**.
- При изменении базового пути убедитесь, что он заканчивается на `/` и совпадает с URL публикации; иначе ассеты (включая динамический чанк PDF) будут запрашиваться не по тому адресу и приложение не запустится.
- Версии GitHub Actions в workflow закреплены по мажорным тегам; при обновлении проекта имеет смысл периодически проверять их актуальность. Локальная проверка не заменяет первый ручной запуск в GitHub Actions.
