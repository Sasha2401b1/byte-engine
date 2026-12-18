# NestJS — модульность и внедрение зависимостей

[Реестр](../RESEARCH.md) · [Репозиторий](https://github.com/nestjs/nest) · [Срез 5c944ceeb8](https://github.com/nestjs/nest/commit/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf) · `@nestjs/core` 12.7.3

**Сопровождение.** [Последние 10 коммитов](https://github.com/nestjs/nest/commits/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf/) в выборке от 2026-12-16 до 2026-12-18 включительно по UTC. Это показатель движения ветки, включая слияния и автоматизацию. Гарантий поддержки он не даёт.

## Устройство и точки расширения

[`packages/core/scanner.ts`](https://github.com/nestjs/nest/blob/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf/packages/core/scanner.ts) обходит метаданные, [`packages/core/injector/module.ts`](https://github.com/nestjs/nest/blob/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf/packages/core/injector/module.ts) хранит импорты, провайдеры и экспортируемые токены. По [`content/fundamentals/dynamic-modules.md`](https://github.com/nestjs/docs.nestjs.com/blob/35fce711143a8d88e596ded3155baf455c9ea6d9/content/fundamentals/dynamic-modules.md) конфигурация может возвращать динамический модуль. Это механизм сборки доверенного графа при запуске. Выполнение загруженных пользователем расширений в нём небезопасно.

## Данные, API и права

[`packages/core/router/router-explorer.ts`](https://github.com/nestjs/nest/blob/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf/packages/core/router/router-explorer.ts) связывает обработчики с HTTP-адаптером, учитывает хост и версию. [`packages/core/guards/guards-consumer.ts`](https://github.com/nestjs/nest/blob/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf/packages/core/guards/guards-consumer.ts) проверяет canActivate. Личность пользователя должна быть установлена до проверки его прав. Контроль строк БД остаётся задачей сервиса. [`content/data/typeorm.md`](https://github.com/nestjs/docs.nestjs.com/blob/35fce711143a8d88e596ded3155baf455c9ea6d9/content/data/typeorm.md) показывает подключение TypeORM через модуль и драйвер без привязки ядра к конкретной СУБД.

## Языки и кеширование

Переводчик можно передавать как провайдер, готовый каталог переводов в изученном ядре не найден. [`content/data/caching.md`](https://github.com/nestjs/docs.nestjs.com/blob/35fce711143a8d88e596ded3155baf455c9ea6d9/content/data/caching.md) описывает отдельные пакеты cache-manager и адаптер Nest с памятью по умолчанию и возможностью замены через Keyv. Для многосайтового приложения включить сайт и язык в ключи.

## Условия запуска и оценка VDS

[`packages/core/package.json`](https://github.com/nestjs/nest/blob/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf/packages/core/package.json) допускает Node ≥20, в том числе 24. [`packages/platform-fastify/package.json`](https://github.com/nestjs/nest/blob/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf/packages/platform-fastify/package.json) в той же версии фиксирует Fastify 5.12.10. Для VDS проверить холодный старт и память графа провайдеров, отдельно сравнить обычные и создаваемые на каждый запрос зависимости. Отдельный процесс для каждого модуля не требуется.

## Коммерческое использование

**Код.** [`LICENSE`](https://github.com/nestjs/nest/blob/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf/LICENSE) — MIT для ядра. При копировании кода или существенной части сохранить уведомление об авторских правах и текст разрешения MIT.

**Контент.** В учебных материалах и сторонних примерах проверять авторские права независимо от фреймворка.

**Зависимости.** Для HTTP-адаптера, ORM, драйвера и хранилища кеша сформировать перечень конкретных версий и условий.

**Выборка npm** ([`packages/core/package.json`](https://github.com/nestjs/nest/blob/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf/packages/core/package.json)). [`uid 2.0.2`](https://registry.npmjs.org/uid/2.0.2) — MIT, [`@nestjs/core 12.7.3`](https://registry.npmjs.org/@nestjs/core/12.7.3) — MIT, [`@nestjs/platform-fastify 12.7.3`](https://registry.npmjs.org/@nestjs/platform-fastify/12.7.3) — MIT.

## Компоненты для рассмотрения

### Контейнер модулей Nest

- **Исходник** — [`packages/core/injector/container.ts`](https://github.com/nestjs/nest/blob/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf/packages/core/injector/container.ts) — связывание провайдеров и модулей приложения.
- **Зависимости** — `@nestjs/common`, reflect-metadata, rxjs и выбранный адаптер.
- **Готовая библиотека** — да, через публичный API Nest и декораторы модулей.
- **Адаптация кода** — вырезать контейнер сложно из-за связи со сканером и метаданными.
- **Интеграция** — средняя при выборе Nest в начале, высокая после создания другого контейнера.
- **Условия** — при копировании кода или существенной части сохранить уведомление об авторских правах и текст разрешения MIT.
- **Своя реализация** — собственный DI-контейнер не оправдан. Для небольшого ядра сначала сравнить с явной передачей зависимостей.

### Адаптер Fastify

- **Исходник** — [`packages/platform-fastify/package.json`](https://github.com/nestjs/nest/blob/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf/packages/platform-fastify/package.json) — HTTP-транспорт для Nest.
- **Зависимости** — совместимые версии Nest и Fastify, реализации маршрутов в [`packages/platform-fastify/adapters/fastify-adapter.ts`](https://github.com/nestjs/nest/blob/5c944ceeb8eda6a2753b09dee5e712dd0cca1bdf/packages/platform-fastify/adapters/fastify-adapter.ts).
- **Готовая библиотека** — да, `@nestjs/platform-fastify`.
- **Адаптация кода** — возможна, предпочтительнее штатная версия.
- **Интеграция** — средняя, плагины Express не считать автоматически совместимыми.
- **Условия** — при копировании кода или существенной части сохранить уведомление об авторских правах и текст разрешения MIT.
- **Своя реализация** — не дублировать адаптер, предусмотреть единственное место регистрации HTTP-политик.
