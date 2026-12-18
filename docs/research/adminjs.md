# AdminJS — административный интерфейс поверх моделей

[Реестр](../RESEARCH.md) · [Репозиторий](https://github.com/SoftwareBrothers/adminjs) · [Срез 9c2ee7f1b5](https://github.com/SoftwareBrothers/adminjs/commit/9c2ee7f1b58c1471edc02f39d01db64d0764873e) · adminjs 7.8.17

**Сопровождение.** [Последние 10 коммитов](https://github.com/SoftwareBrothers/adminjs/commits/9c2ee7f1b58c1471edc02f39d01db64d0764873e/) в выборке от 2025-01-14 до 2025-07-15 включительно по UTC. Это показатель движения ветки, включая слияния и автоматизацию. Гарантий поддержки он не даёт.

## Устройство и точки расширения

[`src/adminjs.ts`](https://github.com/SoftwareBrothers/adminjs/blob/9c2ee7f1b58c1471edc02f39d01db64d0764873e/src/adminjs.ts) регистрирует пары Database и Resource. [`src/backend/adapters/resource/base-resource.ts`](https://github.com/SoftwareBrothers/adminjs/blob/9c2ee7f1b58c1471edc02f39d01db64d0764873e/src/backend/adapters/resource/base-resource.ts) задаёт интерфейс ресурса. [`src/backend/utils/component-loader.ts`](https://github.com/SoftwareBrothers/adminjs/blob/9c2ee7f1b58c1471edc02f39d01db64d0764873e/src/backend/utils/component-loader.ts) сопоставляет имена компонентов с файлами, поэтому расширения UI следует собирать из доверенного набора. Общая схема подключения БД описана в [`installation/adapters/README.md`](https://github.com/SoftwareBrothers/adminjs-docs/blob/dff500c36233df39c1d8ef1b30c3e1c73ef89ecc/installation/adapters/README.md).

## Данные, API и права

[`src/backend/controllers/api-controller.ts`](https://github.com/SoftwareBrothers/adminjs/blob/9c2ee7f1b58c1471edc02f39d01db64d0764873e/src/backend/controllers/api-controller.ts) обслуживает действия ресурсов и записей. [`src/backend/utils/auth/default-auth-provider.ts`](https://github.com/SoftwareBrothers/adminjs/blob/9c2ee7f1b58c1471edc02f39d01db64d0764873e/src/backend/utils/auth/default-auth-provider.ts) принимает функцию аутентификации хоста. По [`basics/action.md`](https://github.com/SoftwareBrothers/adminjs-docs/blob/dff500c36233df39c1d8ef1b30c3e1c73ef89ecc/basics/action.md) видимость и доступность различаются. В декораторе before вызывается до canInvokeAction, затем выполняются handler и after. Поэтому запись данных в before рискованна. Для массовых операций нужна проверка каждой записи, а выборку списка следует ограничивать самим сайтом.

## Языки и кеширование

[`src/frontend/utils/adminjs.i18n.ts`](https://github.com/SoftwareBrothers/adminjs/blob/9c2ee7f1b58c1471edc02f39d01db64d0764873e/src/frontend/utils/adminjs.i18n.ts) инициализирует i18next из локали. Это перевод интерфейса, перевод учебных материалов остаётся в модели приложения. Общий кеш результатов CRUD в изученном контроллере не установлен. Для закрытых записей начинать без общего кеша.

## Условия запуска и оценка VDS

[`package.json`](https://github.com/SoftwareBrothers/adminjs/blob/9c2ee7f1b58c1471edc02f39d01db64d0764873e/package.json) задаёт ESM, Node ≥16, React 18 и i18next 22. Node 24 входит в диапазон. Нужны совместимые HTTP- и БД-адаптеры. На малом VDS проверить память сборки панели отдельно от обычного запроса. В выборке последняя активность ядра относится к 2025 году, перед выбором проверить сопровождение конкретных адаптеров.

## Коммерческое использование

**Код.** [`LICENSE.md`](https://github.com/SoftwareBrothers/adminjs/blob/9c2ee7f1b58c1471edc02f39d01db64d0764873e/LICENSE.md) — MIT допускает коммерческую поставку. При копировании кода или существенной части сохранить уведомление об авторских правах и текст разрешения MIT.

**Контент.** Права на изображения, переводы и материалы пользователей не возникают от установки панели.

**Зависимости.** Проверять отдельно адаптер, UI-компоненты и платные дополнения. Не подменять внутреннюю версию i18next версией приложения без проверки.

**Выборка npm** ([`yarn.lock`](https://github.com/SoftwareBrothers/adminjs/blob/9c2ee7f1b58c1471edc02f39d01db64d0764873e/yarn.lock)). [`react 18.2.0`](https://registry.npmjs.org/react/18.2.0) — MIT, [`adminjs 7.8.17`](https://registry.npmjs.org/adminjs/7.8.17) — MIT.

## Компоненты для рассмотрения

### Действия AdminJS

- **Исходник** — [`src/backend/decorators/action/action-decorator.ts`](https://github.com/SoftwareBrothers/adminjs/blob/9c2ee7f1b58c1471edc02f39d01db64d0764873e/src/backend/decorators/action/action-decorator.ts) — проверка доступа к действию и последовательность обработчиков.
- **Зависимости** — adminjs, адаптер модели и серверный контекст текущего администратора.
- **Готовая библиотека** — да, через настройки ресурса в adminjs и серверный адаптер, без импорта внутреннего класса.
- **Адаптация кода** — возможна, но класс связан с ресурсами и обработкой ошибок.
- **Интеграция** — средняя для типового CRUD, высокая для сложных ограничений между школами.
- **Условия** — при копировании кода или существенной части сохранить уведомление об авторских правах и текст разрешения MIT.
- **Своя реализация** — сохранить свои политики доступа. Панель рассматривать только после проверки прямых запросов API.
