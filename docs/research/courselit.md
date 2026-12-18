# CourseLit — курсы и разделение школ

[Реестр](../RESEARCH.md) · [Репозиторий](https://github.com/codelitdev/courselit) · [Срез 8d5851091a](https://github.com/codelitdev/courselit/commit/8d5851091ac2ee34db1a0ab25f09ad759b4b869b) · веб-приложение 0.74.8

**Сопровождение.** [Последние 10 коммитов](https://github.com/codelitdev/courselit/commits/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/) в выборке от 2026-12-01 до 2026-12-17 включительно по UTC. Это показатель движения ветки, включая слияния и автоматизацию. Гарантий поддержки он не даёт.

## Устройство и точки расширения

[`package.json`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/package.json) задаёт рабочее пространство pnpm. Next.js, React и серверные зависимости сосредоточены в [`apps/web/package.json`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/apps/web/package.json). [`packages/page-blocks/src/index.tsx`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/packages/page-blocks/src/index.tsx) экспортирует блоки и компоненты со стилями. Расширение набора блоков связано со сборкой интерфейса. Независимая загрузка произвольных плагинов этим API не предусмотрена.

## Данные, API и права

[`apps/web/graphql/index.ts`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/apps/web/graphql/index.ts) собирает запросы и мутации GraphQL. [`apps/web/auth.ts`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/apps/web/auth.ts) связывает Better Auth, email OTP и MongoDB. При обработке данных адаптер берёт domainId из контекста запроса и при создании требует его для соответствующих моделей. [`apps/web/graphql/courses/permissions.ts`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/apps/web/graphql/courses/permissions.ts) делегирует проверку управления курсом общей функции с правами пользователя. Для BYTE ENGINE отдельно проверять принадлежность объекта сайту и полномочия пользователя.

## Языки и кеширование

[`apps/web/config/strings.ts`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/apps/web/config/strings.ts) и [`apps/web/ui-config/strings.ts`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/apps/web/ui-config/strings.ts) выносят английские сообщения в константы. Полный выбор языка для каждого сайта не установлен. [`apps/web/lib/scorm/cache.ts`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/apps/web/lib/scorm/cache.ts) кеширует распакованные файлы на диске по mediaId с файлом блокировки. Для нескольких сайтов нужно проверить уникальность идентификаторов и очистку старых версий.

## Условия запуска и оценка VDS

Корневое ограничение Node ≥18 включает 24. Полную совместимость Next.js и рабочих пакетов надо проверить сборкой. [`apps/docs-new/content/docs/self-hosting/self-host.mdx`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/apps/docs-new/content/docs/self-hosting/self-host.mdx) рекомендует Compose. В [`deployment/docker/docker-compose.yml`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/deployment/docker/docker-compose.yml) активны приложение и MongoDB, очередь и Redis показаны в комментариях. На малом VDS оценивать отдельно сборку Next.js, диск под SCORM и резидентную память БД.

## Коммерческое использование

**Код.** [`LICENSE.md`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/LICENSE.md) — корневой файл содержит AGPLv3, но корневой манифест и [`packages/page-blocks/package.json`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/packages/page-blocks/package.json) указывают MIT. Это не подтверждает двойное лицензирование. До письменного уточнения объёма прав исключить копирование в закрытую поставку. Для изменённой сетевой версии под AGPLv3 предусмотреть доступ взаимодействующих пользователей к соответствующему исходному коду (§13). При передаче копий выполнить также §§4–6.

**Контент.** Права на курсы, видео и импортированные SCORM-пакеты проверять у авторов.

**Зависимости.** Проверить Next.js, Better Auth и драйверы отдельно. При поставке образа MongoDB проверить его условия независимо от клиента.

**Выборка npm** ([`apps/web/package.json`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/apps/web/package.json)). [`better-auth 1.7.19`](https://registry.npmjs.org/better-auth/1.7.19) — MIT.

## Компоненты для рассмотрения

### Адаптер доменного контекста

- **Исходник** — [`apps/web/ba-multitenant-adapter.ts`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/apps/web/ba-multitenant-adapter.ts) — привязка операций авторизации к школе.
- **Зависимости** — контекст запроса, Better Auth, MongoDB, ObjectId.
- **Готовая библиотека** — внутренний файл приложения.
- **Адаптация кода** — технически возможна с заменой моделей, юридически отложить.
- **Интеграция** — высокая, требуется проверка всех путей чтения и записи, в том числе без контекста.
- **Условия** — разрешить расхождение AGPL и MIT до заимствования.
- **Своя реализация** — да, сформулировать правило отказа при отсутствии сайта и тесты для двух школ.

### Блоки страницы

- **Исходник** — [`packages/page-blocks/src/index.tsx`](https://github.com/codelitdev/courselit/blob/8d5851091ac2ee34db1a0ab25f09ad759b4b869b/packages/page-blocks/src/index.tsx) — составление страниц из типовых блоков.
- **Зависимости** — React, Next.js, стили и пакеты CourseLit.
- **Готовая библиотека** — манифест пакета содержит `private: true`, штатная публикация этой версии в npm отключена.
- **Адаптация кода** — потребуется снять привязку к UI проекта.
- **Интеграция** — высокая при ином клиентском стеке.
- **Условия** — MIT в манифесте пакета, запросить подтверждение границ.
- **Своя реализация** — достаточно собственного реестра допустимых типов блоков до выбора интерфейса.
