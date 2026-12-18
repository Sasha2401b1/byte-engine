# freeCodeCamp — учебные задания из Markdown

[Реестр](../RESEARCH.md) · [Репозиторий](https://github.com/freeCodeCamp/freeCodeCamp) · [Срез dcf17d8bea](https://github.com/freeCodeCamp/freeCodeCamp/commit/dcf17d8bea20d93c86e7db93e09bebed00a186d7) · API и парсер 0.0.1

**Сопровождение.** [Последние 10 коммитов](https://github.com/freeCodeCamp/freeCodeCamp/commits/dcf17d8bea20d93c86e7db93e09bebed00a186d7/) в выборке от 2026-12-18 до 2026-12-18 включительно по UTC. Это показатель движения ветки, включая слияния и автоматизацию. Гарантий поддержки он не даёт.

## Устройство и точки расширения

Рабочее пространство pnpm разделяет API, общую конфигурацию и инструменты подготовки заданий. В [`api/src/app.ts`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/api/src/app.ts) Fastify регистрирует плагины и опциональный Swagger UI. Отдельно парсер собирает последовательность преобразований unified. Сначала разбираются разметка и метаданные, затем плагины извлекают условие, заготовку, решение и тесты. Порядок преобразований входит в контракт формата.

## Данные, API и права

[`api/prisma/schema.prisma`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/api/prisma/schema.prisma) задаёт MongoDB через Prisma. [`api/src/plugins/auth.ts`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/api/src/plugins/auth.ts) добавляет получение пользователя к запросу, а [`api/src/plugins/bouncer.ts`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/api/src/plugins/bouncer.ts) зависит от auth и обрабатывает неавторизованный доступ ответом 401 или перенаправлением. Эти проверки сами по себе не задают права преподавателя на конкретный курс.

## Языки и кеширование

[`packages/shared/src/config/i18n.ts`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/packages/shared/src/config/i18n.ts) перечисляет языки, включённые для сборок. [`.github/actions/setup-turbo-cache/action.yml`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/.github/actions/setup-turbo-cache/action.yml) описывает кеш сборки с разграничением записи. Кеш HTTP-ответов в рассмотренной цепочке не подтверждён.

## Условия запуска и оценка VDS

[`package.json`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/package.json) и [`api/package.json`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/api/package.json) требуют Node ≥26 и pnpm ≥12. Node 24 вне диапазона. [`src/content/docs/how-to-setup-freecodecamp-locally.mdx`](https://github.com/freeCodeCamp/contribute/blob/c9e4bc300aa12f08a0c7938e4af65f13d339801a/src/content/docs/how-to-setup-freecodecamp-locally.mdx) описывает MongoDB 8 и запуск replica set. Для малого VDS предлагается вынести подготовку заданий в сборку, публиковать проверенные статические артефакты и хранить ответы отдельно. Разворачивать весь набор ради разбора Markdown нецелесообразно.

## Коммерческое использование

**Код.** [`LICENSE.md`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/LICENSE.md) — BSD-3-Clause разрешает коммерческое распространение с сохранением уведомлений, условий и отказа от гарантий. Нельзя использовать имена правообладателей для продвижения без разрешения.

**Контент.** [`README.md`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/README.md) отдельно закрепляет права на curriculum за freeCodeCamp.org. Разрешение на перенос уроков из лицензии ПО не следует.

**Зависимости.** Для unified, remark и их плагинов проверить конкретные версии и лицензии отдельно от кода парсера.

**Выборка npm** ([`tools/challenge-parser/package.json`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/tools/challenge-parser/package.json)). [`unified 7.1.0`](https://registry.npmjs.org/unified/7.1.0) — MIT.

## Компоненты для рассмотрения

### Парсер заданий

- **Исходник** — [`tools/challenge-parser/parser/index.js`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/tools/challenge-parser/parser/index.js) — сборка модели задания из разделов Markdown.
- **Зависимости** — unified, remark, to-vfile и локальные плагины в [`tools/challenge-parser/package.json`](https://github.com/freeCodeCamp/freeCodeCamp/blob/dcf17d8bea20d93c86e7db93e09bebed00a186d7/tools/challenge-parser/package.json) и каталоге парсера.
- **Готовая библиотека** — пакет помечен private, рассчитывать на обычную установку из npm нельзя.
- **Адаптация кода** — возможна после проверки совместимости среды и отделения соглашений curriculum.
- **Интеграция** — высокая из-за привязки к формату разделов и Node 26.
- **Условия** — BSD-3-Clause для ПО, без переноса учебных примеров.
- **Своя реализация** — предпочтителен небольшой профиль собственного Markdown с проверкой обязательных полей на этапе сборки.
