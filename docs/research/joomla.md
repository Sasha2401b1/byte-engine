# Joomla — принципы расширяемой CMS

[Реестр](../RESEARCH.md) · [Репозиторий](https://github.com/joomla/joomla-cms) · [Срез 596538f90d](https://github.com/joomla/joomla-cms/commit/596538f90d4c88fcce6443719f71d8d48e8becc9) · линия 6.x, 6.2.3 по манифесту ассетов

**Сопровождение.** [Последние 10 коммитов](https://github.com/joomla/joomla-cms/commits/596538f90d4c88fcce6443719f71d8d48e8becc9/) в выборке от 2026-12-18 до 2026-12-18 включительно по UTC. Это показатель движения ветки, включая слияния и автоматизацию. Гарантий поддержки он не даёт.

## Устройство и точки расширения

Манифест [`plugins/content/pagebreak/pagebreak.xml`](https://github.com/joomla/joomla-cms/blob/596538f90d4c88fcce6443719f71d8d48e8becc9/plugins/content/pagebreak/pagebreak.xml) задаёт имя, пространство имён и файлы. [`plugins/content/pagebreak/services/provider.php`](https://github.com/joomla/joomla-cms/blob/596538f90d4c88fcce6443719f71d8d48e8becc9/plugins/content/pagebreak/services/provider.php) регистрирует сервис через DI. [`docs/general-concepts/dependency-injection/modules-and-plugins.md`](https://github.com/joomla/Manual/blob/10af719301f98767cea8a58c179ec43d48ff7c77/docs/general-concepts/dependency-injection/modules-and-plugins.md) описывает разницу между поставщиком модуля и плагина. Менеджер расширений вызывает события загрузки и boot, хранит готовые экземпляры. В BYTE ENGINE полезно различать функциональную область, визуальный блок и подписчик на событие.

## Данные, API и права

[`libraries/src/Plugin/PluginHelper.php`](https://github.com/joomla/joomla-cms/blob/596538f90d4c88fcce6443719f71d8d48e8becc9/libraries/src/Plugin/PluginHelper.php) запрашивает метаданные плагинов из БД. [`libraries/src/Access/Access.php`](https://github.com/joomla/joomla-cms/blob/596538f90d4c88fcce6443719f71d8d48e8becc9/libraries/src/Access/Access.php) оперирует правилами ресурсов и группами пользователя. [`libraries/src/Application/ApiApplication.php`](https://github.com/joomla/joomla-cms/blob/596538f90d4c88fcce6443719f71d8d48e8becc9/libraries/src/Application/ApiApplication.php) выделяет маршрутизацию API и группу api-authentication. Событие после публикации материала можно использовать для уведомлений, сохраняя проверку прав до изменения записи.

## Языки и кеширование

[`libraries/src/Language/Language.php`](https://github.com/joomla/joomla-cms/blob/596538f90d4c88fcce6443719f71d8d48e8becc9/libraries/src/Language/Language.php) отвечает за языковые ресурсы. PluginHelper кеширует список плагинов, менеджер расширений — экземпляры. [`libraries/src/Cache/CacheController.php`](https://github.com/joomla/joomla-cms/blob/596538f90d4c88fcce6443719f71d8d48e8becc9/libraries/src/Cache/CacheController.php) отделяет управление кешем. Предложение для Node — разделять долгоживущий реестр и изменяемый контекст запроса, чтобы пользователь одного сайта не сохранялся в экземпляре плагина.

## Условия запуска и оценка VDS

[`composer.json`](https://github.com/joomla/joomla-cms/blob/596538f90d4c88fcce6443719f71d8d48e8becc9/composer.json) задаёт PHP ^8.3.0. [`docs/get-started/technical-requirements.md`](https://github.com/joomla/Manual/blob/10af719301f98767cea8a58c179ec43d48ff7c77/docs/get-started/technical-requirements.md) для 6.x перечисляет MySQL, MariaDB и PostgreSQL. [`package.json`](https://github.com/joomla/joomla-cms/blob/596538f90d4c88fcce6443719f71d8d48e8becc9/package.json) допускает Node ≥20 для инструментов, но Node 24 не заменяет PHP-среду. Для малого VDS предлагается перенять отложенную загрузку нужных расширений без второго серверного стека.

## Коммерческое использование

**Код.** [`LICENSE.txt`](https://github.com/joomla/joomla-cms/blob/596538f90d4c88fcce6443719f71d8d48e8becc9/LICENSE.txt) — GPL-2.0-or-later по Composer. Коммерческая передача допускается при соблюдении выбранной версии GPL, включая уведомления, права получателя и доступ к соответствующим исходникам. Заимствование реализации не предлагается.

**Контент.** Шаблоны, статьи, изображения и переводы сайта оценивать по их собственным условиям.

**Зависимости.** В [`composer.lock`](https://github.com/joomla/joomla-cms/blob/596538f90d4c88fcce6443719f71d8d48e8becc9/composer.lock) для joomla/di и joomla/event версии 4.0.0 указана GPL-2.0-or-later. Проверять отдельно пакеты Composer, npm и условия конкретных расширений.

## Компоненты для рассмотрения

### Загрузка расширений

- **Исходник** — [`libraries/src/Extension/ExtensionManagerTrait.php`](https://github.com/joomla/joomla-cms/blob/596538f90d4c88fcce6443719f71d8d48e8becc9/libraries/src/Extension/ExtensionManagerTrait.php) — поиск поставщика услуг, создание и повторное использование расширения.
- **Зависимости** — PHP, Joomla DI, диспетчер событий, тип расширения.
- **Готовая библиотека** — как библиотека Node неприменимо.
- **Адаптация кода** — перевод реализации потребует пересмотра модели загрузки и GPL.
- **Интеграция** — низкая для спецификации манифеста, высокая для полного жизненного цикла.
- **Условия** — GPL-2.0-or-later для кода, без копирования примеров.
- **Своя реализация** — да, описать свой манифест с версией API, зависимостями и точками подключения. Проверять циклы и несовместимость до запуска.
