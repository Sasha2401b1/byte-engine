# Payload CMS — CMS как возможная основа

[Реестр](../RESEARCH.md) · [Репозиторий](https://github.com/payloadcms/payload) · [Срез e8fb7564aa](https://github.com/payloadcms/payload/commit/e8fb7564aae512a7bc7461a463616efdc4805700) · payload 4.0.0-beta.15

**Сопровождение.** [Последние 10 коммитов](https://github.com/payloadcms/payload/commits/e8fb7564aae512a7bc7461a463616efdc4805700/) в выборке от 2026-12-16 до 2026-12-18 включительно по UTC. Это показатель движения ветки, включая слияния и автоматизацию. Гарантий поддержки он не даёт.

## Устройство и точки расширения

[`packages/payload/src/config/build.ts`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/packages/payload/src/config/build.ts) сортирует плагины по order до нормализации конфигурации. [`docs/plugins/overview.mdx`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/docs/plugins/overview.mdx) описывает расширения через конфигурацию. Плагин нескольких сайтов добавляет поля и ограничения коллекций, а также элементы выбора сайта. Он исполняется с доверием приложения. Важны порядок подключения и покрытие всех нужных коллекций.

## Данные, API и права

[`docs/getting-started/installation.mdx`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/docs/getting-started/installation.mdx) указывает адаптеры MongoDB, Postgres и SQLite. [`docs/local-api/overview.mdx`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/docs/local-api/overview.mdx) сопоставляет Local API, REST и GraphQL. [`packages/payload/src/auth/executeAccess.ts`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/packages/payload/src/auth/executeAccess.ts) вызывает функцию ограничения доступа и учитывает req.user. В [`packages/payload/src/collections/operations/local/find.ts`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/packages/payload/src/collections/operations/local/find.ts) значение overrideAccess по умолчанию false именно в этом срезе. Явное true обходит проверки. Проверять отдельно локальные вызовы, связи, файлы и фоновые задания.

## Языки и кеширование

[`docs/configuration/localization.mdx`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/docs/configuration/localization.mdx) описывает локали, резервные значения и перевод полей. [`packages/payload/src/index.ts`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/packages/payload/src/index.ts) содержит кеш экземпляров Payload и схем. Это не гарантия изоляции кеша страниц по сайтам. При генерации статики учитывать локаль, сайт и опубликованную редакцию.

## Условия запуска и оценка VDS

[`packages/payload/package.json`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/packages/payload/package.json) требует Node ^24.22.3 или ≥26.13.1. Локальная 24.22.3 подходит по декларации. Срез предварительный. На VDS сравнивать сборку админки, постоянную работу CMS с БД и выдачу страниц раздельно. Перед пилотом выбрать стабильный выпуск и перепроверить поведение Local API в нём.

## Коммерческое использование

**Код.** [`LICENSE.md`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/LICENSE.md) — MIT для ядра и [`packages/plugin-multi-tenant/package.json`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/packages/plugin-multi-tenant/package.json). При копировании кода или существенной части сохранить уведомление об авторских правах и текст разрешения MIT.

**Контент.** Материалы коллекций, файлы и демоданные проверять отдельно.

**Зависимости.** Адаптер БД, клиентский фреймворк и компоненты редактора требуют отдельной проверки. Лицензия ядра не описывает условия облачных услуг.

**Выборка npm** ([`packages/payload/package.json`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/packages/payload/package.json)). [`dataloader 2.2.3`](https://registry.npmjs.org/dataloader/2.2.3) — MIT, [`@payloadcms/plugin-multi-tenant 4.0.0-beta.15`](https://registry.npmjs.org/@payloadcms/plugin-multi-tenant/4.0.0-beta.15) — MIT.

## Компоненты для рассмотрения

### Конфигурация Payload

- **Исходник** — [`packages/payload/src/config/build.ts`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/packages/payload/src/config/build.ts) — сборка конфигурации коллекций и плагинов.
- **Зависимости** — payload, адаптер хранения, интеграция UI при использовании панели.
- **Готовая библиотека** — да, через публичный buildConfig.
- **Адаптация кода** — возможна, но форк усложнит обновление схем.
- **Интеграция** — средняя для типовых материалов, высокая для переноса модели оценок.
- **Условия** — при копировании кода или существенной части сохранить уведомление об авторских правах и текст разрешения MIT.
- **Своя реализация** — рассматривать CMS целиком для редакционной части, не воспроизводить её конфигуратор.

### Multi-tenant plugin

- **Исходник** — [`packages/plugin-multi-tenant/src/index.ts`](https://github.com/payloadcms/payload/blob/e8fb7564aae512a7bc7461a463616efdc4805700/packages/plugin-multi-tenant/src/index.ts) — добавление понятия сайта к коллекциям и административному интерфейсу.
- **Зависимости** — Payload, `@payloadcms/ui`, коллекции сайтов и пользователей, конфигурация прав.
- **Готовая библиотека** — да, `@payloadcms/plugin-multi-tenant` в совместимой версии CMS.
- **Адаптация кода** — вне Payload потребует замены механизма полей и доступа.
- **Интеграция** — средняя внутри CMS, высокая вне неё.
- **Условия** — при копировании кода или существенной части сохранить уведомление об авторских правах и текст разрешения MIT.
- **Своя реализация** — в собственном ядре реализовать единый контекст сайта, внутри Payload сначала проверить плагин на двух сайтах.
