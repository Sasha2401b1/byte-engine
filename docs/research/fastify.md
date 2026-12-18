# Fastify — HTTP-ядро и плагины

[Реестр](../RESEARCH.md) · [Репозиторий](https://github.com/fastify/fastify) · [Срез af612e69ae](https://github.com/fastify/fastify/commit/af612e69ae7fcd8bdc797e53922dc11f9066e663) · ветка разработки 6.0.0-alpha.7, отдельно изучен тег 5.12.10

**Сопровождение.** [Последние 10 коммитов](https://github.com/fastify/fastify/commits/af612e69ae7fcd8bdc797e53922dc11f9066e663/) в выборке от 2026-12-13 до 2026-12-18 включительно по UTC. Это показатель движения ветки, включая слияния и автоматизацию. Гарантий поддержки он не даёт.

## Устройство и точки расширения

Для сравнения взят релиз [`package.json`](https://github.com/fastify/fastify/blob/b6effe0d948fc048c6e24fb98e9c3be5655e73e8/package.json) из зависимости адаптера Nest. [`fastify.js`](https://github.com/fastify/fastify/blob/b6effe0d948fc048c6e24fb98e9c3be5655e73e8/fastify.js) собирает сервер на Avvio. По [`docs/Reference/Plugins.md`](https://github.com/fastify/fastify/blob/b6effe0d948fc048c6e24fb98e9c3be5655e73e8/docs/Reference/Plugins.md) register создаёт дочернюю область с наследованием окружения родителя. Отдельный плагин может добавить собственные маршруты и обработчики без распространения на соседей. Проверки зависимостей используют метаданные, версии и имена плагинов. Такая область не ограничивает доступ к ОС.

## Данные, API и права

[`lib/route.js`](https://github.com/fastify/fastify/blob/b6effe0d948fc048c6e24fb98e9c3be5655e73e8/lib/route.js) связывает маршруты и схемы. [`docs/Reference/Hooks.md`](https://github.com/fastify/fastify/blob/b6effe0d948fc048c6e24fb98e9c3be5655e73e8/docs/Reference/Hooks.md) и [`lib/hooks.js`](https://github.com/fastify/fastify/blob/b6effe0d948fc048c6e24fb98e9c3be5655e73e8/lib/hooks.js) описывают жизненный цикл запроса. Для BYTE ENGINE предлагается проверять сессию и сайт до обработчика, а доступ к конкретному материалу — также при выборке. Драйвер БД и стратегию входа добавляет приложение. Регистрировать обязательную политику нужно в области, охватывающей все защищённые маршруты.

## Языки и кеширование

Готовые переводы и кеш содержимого не входят в рассмотренный контракт маршрутов. Предлагается передавать переводчик с фиксированным языком запроса. Кешировать только явно публичные ответы с ключом сайта, языка и редакции.

## Условия запуска и оценка VDS

В [`docs/Reference/LTS.md`](https://github.com/fastify/fastify/blob/b6effe0d948fc048c6e24fb98e9c3be5655e73e8/docs/Reference/LTS.md) таблица тега 5.12.10 перечисляет 20 и 22. Однако [`.github/workflows/ci.yml`](https://github.com/fastify/fastify/blob/b6effe0d948fc048c6e24fb98e9c3be5655e73e8/.github/workflows/ci.yml) самого тега уже содержит Node 24. Обновлённая [`docs/Reference/LTS.md`](https://github.com/fastify/fastify/blob/af612e69ae7fcd8bdc797e53922dc11f9066e663/docs/Reference/LTS.md) относит 24 и к ветке 5, матрица [`.github/workflows/ci.yml`](https://github.com/fastify/fastify/blob/af612e69ae7fcd8bdc797e53922dc11f9066e663/.github/workflows/ci.yml) включает 24 в разработке. Это основание проверить 5.12.10 на Node 24.22.3, без переноса гарантий с alpha. Для VDS интересен запуск одним процессом без обязательной внешней службы для маршрутизации.

## Коммерческое использование

**Код.** [`LICENSE`](https://github.com/fastify/fastify/blob/af612e69ae7fcd8bdc797e53922dc11f9066e663/LICENSE) — MIT в [`LICENSE`](https://github.com/fastify/fastify/blob/b6effe0d948fc048c6e24fb98e9c3be5655e73e8/LICENSE) для выбранного тега и в ветке разработки. При копировании кода или существенной части сохранить уведомление об авторских правах и текст разрешения MIT.

**Контент.** HTTP-сервер не предоставляет прав на выдаваемые материалы.

**Зависимости.** Проверить Avvio, маршрутизатор, компилятор схем и каждый отдельно выбранный плагин.

**Выборка npm** ([`package.json`](https://github.com/fastify/fastify/blob/b6effe0d948fc048c6e24fb98e9c3be5655e73e8/package.json)). [`avvio 9.0.0`](https://registry.npmjs.org/avvio/9.0.0) — MIT, [`find-my-way 9.10.0`](https://registry.npmjs.org/find-my-way/9.10.0) — MIT, [`fastify 5.12.10`](https://registry.npmjs.org/fastify/5.12.10) — MIT. Для диапазонов приведён пример допустимой версии, без утверждения о фактической установке.

## Компоненты для рассмотрения

### Регистрация плагинов Fastify

- **Исходник** — [`lib/plugin-utils.js`](https://github.com/fastify/fastify/blob/b6effe0d948fc048c6e24fb98e9c3be5655e73e8/lib/plugin-utils.js) — проверка версии и зависимостей регистрируемого плагина.
- **Зависимости** — fastify 5.12.10, Avvio 9, find-my-way 9, `@fastify/ajv-compiler` 4 по манифесту тега.
- **Готовая библиотека** — да, использовать register и addHook через fastify.
- **Адаптация кода** — копировать внутренние функции нежелательно из-за привязки к символам и порядку загрузки.
- **Интеграция** — низкая для маршрутов, средняя для общих политик и версий модулей.
- **Условия** — при копировании кода или существенной части сохранить уведомление об авторских правах и текст разрешения MIT.
- **Своя реализация** — не писать HTTP-маршрутизатор. Доменный контракт модулей и правила доступа оставить в BYTE ENGINE.
