# PrairieLearn — автоматическая проверка заданий

[Реестр](../RESEARCH.md) · [Репозиторий](https://github.com/PrairieLearn/PrairieLearn) · [Срез 51f8d1be9f](https://github.com/PrairieLearn/PrairieLearn/commit/51f8d1be9f1785c10e4ee93888b456a8fb46d158) · приложение 1.0.0 по манифесту

**Сопровождение.** [Последние 10 коммитов](https://github.com/PrairieLearn/PrairieLearn/commits/51f8d1be9f1785c10e4ee93888b456a8fb46d158/) в выборке от 2026-12-14 до 2026-12-17 включительно по UTC. Это показатель движения ветки, включая слияния и автоматизацию. Гарантий поддержки он не даёт.

## Устройство и точки расширения

[`apps/prairielearn/src/server.ts`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/apps/prairielearn/src/server.ts) собирает Express-приложение, сессии, кеш и внешнюю проверку. [`docs/devElements.md`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/docs/devElements.md) описывает расширение через элементы с Python-обработчиками и шаблонами Mustache, в том числе фазу grade. Задание может использовать другой путь — отдельный образ проверяющей системы по [`docs/externalGrading.md`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/docs/externalGrading.md). Это разные уровни расширения.

## Данные, API и права

[`apps/prairielearn/package.json`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/apps/prairielearn/package.json) фиксирует Express и pg. В сервере маршруты /pl/api/v1 используют проверку токена, отдельно подключён tRPC. [`apps/prairielearn/src/lib/authz-data.ts`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/apps/prairielearn/src/lib/authz-data.ts) загружает контекст PostgreSQL и рассчитывает права курса и его конкретного запуска. [`apps/prairielearn/src/lib/question-render.ts`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/apps/prairielearn/src/lib/question-render.ts) связывает отображение с вариантом и разрешениями.

## Языки и кеширование

Подтверждена локальная структура с параметром expirySec в [`apps/prairielearn/src/lib/local-cache.ts`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/apps/prairielearn/src/lib/local-cache.ts) и подключение общего пакета кеша в сервере. Локальные записи не стоит считать общими для нескольких процессов. Механизм перевода всего интерфейса в этих файлах не выявлен.

## Условия запуска и оценка VDS

[`package.json`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/package.json) требует Node ≥24.15.0 и pnpm ^12.17.0. [`docs/dev-guide/installingNative.md`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/docs/dev-guide/installingNative.md) перечисляет PostgreSQL 18, Python через uv и Redis 7 или Valkey для нативной разработки. Для внешних проверок нужен исполнитель с образами. На небольшом сервере ограничивать параллелизм, выносить исполнение недоверенных работ за пределы веб-процесса и его секретов.

## Коммерческое использование

**Код.** [`LICENSE`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/LICENSE) — смешанные условия. CE и клиентский JavaScript подпадают под AGPL, для отдельных вкладов указан MIT. Каталоги apps/course-agent и apps/prairielearn/src/ee исключены из CE, см. [`apps/prairielearn/src/ee/LICENSE`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/apps/prairielearn/src/ee/LICENSE). Для производственного использования этой EE требуется договор с PrairieLearn. Нельзя считать весь файл MIT по отдельным вкладам. Для изменённой сетевой версии под AGPLv3 предусмотреть доступ взаимодействующих пользователей к соответствующему исходному коду (§13). При передаче копий выполнить также §§4–6.

**Контент.** Проверять отдельно задания, тесты и эталонные решения каждого курса.

**Зависимости.** Состав образа проверки, системные утилиты и Python-пакеты образуют дополнительный перечень лицензий.

**Выборка npm** ([`pnpm-lock.yaml`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/pnpm-lock.yaml)). [`pg 8.23.1`](https://registry.npmjs.org/pg/8.23.1) — MIT.

## Компоненты для рассмотрения

### Диспетчер внешней проверки

- **Исходник** — [`apps/prairielearn/src/lib/externalGrader.ts`](https://github.com/PrairieLearn/PrairieLearn/blob/51f8d1be9f1785c10e4ee93888b456a8fb46d158/apps/prairielearn/src/lib/externalGrader.ts) — инициация задания, обработка отправки, получения, результата и ошибки.
- **Зависимости** — локальный исполнитель или SQS, модель задания, PostgreSQL.
- **Готовая библиотека** — внутренний модуль CE.
- **Адаптация кода** — требует отделения от схемы данных и очереди.
- **Интеграция** — высокая из-за таймаутов и повторной доставки результата.
- **Условия** — учитывать AGPL и проверять авторство, исключить EE.
- **Своя реализация** — да, описать идентификатор попытки и однократное применение оценки при повторном ответе.
