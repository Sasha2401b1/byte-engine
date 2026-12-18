# H5P-Nodejs-library — воспроизведение H5P на Node.js

[Реестр](../RESEARCH.md) · [Репозиторий](https://github.com/LumiEducation/H5P-Nodejs-library) · [Срез ed595d840d](https://github.com/LumiEducation/H5P-Nodejs-library/commit/ed595d840d5c5817652e6af0f5113208f2fc32cf) · h5p-server 11.0.10

**Сопровождение.** [Последние 10 коммитов](https://github.com/LumiEducation/H5P-Nodejs-library/commits/ed595d840d5c5817652e6af0f5113208f2fc32cf/) в выборке от 2026-12-17 до 2026-12-18 включительно по UTC. Это показатель движения ветки, включая слияния и автоматизацию. Гарантий поддержки он не даёт.

## Устройство и точки расширения

[`docs/usage/architecture.md`](https://github.com/LumiEducation/H5P-Nodejs-library/blob/ed595d840d5c5817652e6af0f5113208f2fc32cf/docs/usage/architecture.md) разделяет библиотеку сервера, сервер хоста и клиентские части. Монорепозиторий npm workspaces документирован в [`docs/development/getting-started.md`](https://github.com/LumiEducation/H5P-Nodejs-library/blob/ed595d840d5c5817652e6af0f5113208f2fc32cf/docs/development/getting-started.md). Проигрыватель H5PPlayer получает реализации хранилищ при создании. Расширение форматов идёт через библиотеки H5P, интеграция с приложением — через интерфейсы и настройки конструктора.

## Данные, API и права

ILibraryStorage, IContentStorage и IContentUserDataStorage разделяют библиотеки, материалы и состояние пользователя. Конкретную БД интерфейс проигрывателя не фиксирует. HTTP-обвязка вынесена в [`packages/h5p-express/package.json`](https://github.com/LumiEducation/H5P-Nodejs-library/blob/ed595d840d5c5817652e6af0f5113208f2fc32cf/packages/h5p-express/package.json). По [`docs/advanced/authorization.md`](https://github.com/LumiEducation/H5P-Nodejs-library/blob/ed595d840d5c5817652e6af0f5113208f2fc32cf/docs/advanced/authorization.md) и [`packages/h5p-server/src/implementation/LaissezFairePermissionSystem.ts`](https://github.com/LumiEducation/H5P-Nodejs-library/blob/ed595d840d5c5817652e6af0f5113208f2fc32cf/packages/h5p-server/src/implementation/LaissezFairePermissionSystem.ts) без явно заданной системы прав разрешены все операции. Хосту нужно сопоставить сессию с пользователем и передать IPermissionSystem также редактору.

## Языки и кеширование

Проигрыватель принимает переводчик ключей в формате i18next. [`packages/h5p-server/src/ContentTypeCache.ts`](https://github.com/LumiEducation/H5P-Nodejs-library/blob/ed595d840d5c5817652e6af0f5113208f2fc32cf/packages/h5p-server/src/ContentTypeCache.ts) сохраняет сведения о типах из H5P Hub. Этот кеш метаданных не заменяет хранение прогресса ученика.

## Условия запуска и оценка VDS

[`packages/h5p-server/package.json`](https://github.com/LumiEducation/H5P-Nodejs-library/blob/ed595d840d5c5817652e6af0f5113208f2fc32cf/packages/h5p-server/package.json) требует Node ≥22.12.0, [`.nvmrc`](https://github.com/LumiEducation/H5P-Nodejs-library/blob/ed595d840d5c5817652e6af0f5113208f2fc32cf/.nvmrc) указывает 24. В руководстве разработчика упомянута более низкая граница, ориентиром служит манифест пакета. Для малого VDS сначала оценивать только воспроизведение локального доверенного набора. Импорт и редактор проверять отдельно по CPU, диску и пиковой памяти.

## Коммерческое использование

**Код.** [`LICENSE`](https://github.com/LumiEducation/H5P-Nodejs-library/blob/ed595d840d5c5817652e6af0f5113208f2fc32cf/LICENSE) — GPL-3.0-or-later для серверного пакета и адаптера Express. При распространении производной работы соблюдать GPLv3, сохранить уведомления, обозначить изменения и предоставить соответствующий исходный код по §§4–6. Для закрытой поставки отдельно оценить границы связанного произведения. Вынос за HTTP сам по себе правового заключения не заменяет.

**Контент.** Уточнить права на каждую загруженную работу, мультимедиа и переводы до публикации.

**Зависимости.** Помимо пакетов npm проверить лицензии клиентского ядра H5P и всех загружаемых библиотек типов контента.

**Выборка npm** ([`package-lock.json`](https://github.com/LumiEducation/H5P-Nodejs-library/blob/ed595d840d5c5817652e6af0f5113208f2fc32cf/package-lock.json)). [`ajv 8.17.1`](https://registry.npmjs.org/ajv/8.17.1) — MIT, [`@lumieducation/h5p-server 11.0.10`](https://registry.npmjs.org/@lumieducation/h5p-server/11.0.10) — GPL-3.0-or-later.

## Компоненты для рассмотрения

### H5PPlayer

- **Исходник** — [`packages/h5p-server/src/H5PPlayer.ts`](https://github.com/LumiEducation/H5P-Nodejs-library/blob/ed595d840d5c5817652e6af0f5113208f2fc32cf/packages/h5p-server/src/H5PPlayer.ts) — подготовка воспроизведения материала с библиотеками и пользовательскими данными.
- **Зависимости** — интерфейсы хранилищ, конфигурация, права, в пакете Ajv, axios и cache-manager.
- **Готовая библиотека** — да, через пакет `@lumieducation/h5p-server`, HTTP-адаптер выбирается отдельно.
- **Адаптация кода** — возможна при соблюдении GPL, предпочтительнее реализация интерфейсов хоста.
- **Интеграция** — высокая из-за авторизации, загрузки библиотек и хранения состояния.
- **Условия** — GPL-3.0-or-later, проверить модель распространения до включения.
- **Своя реализация** — собственный проигрыватель неоправдан для первого выпуска. Собственными должны быть правила доступа и разделения школ.
