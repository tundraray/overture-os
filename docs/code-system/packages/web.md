# Приложение `apps/web`

Web на Next.js показывает чат с разделами сотрудника, панель администратора и вход. Оболочку чата и экраны разделов Web берёт из `@overture-os/ui` и делит с Desktop, а клиент API, операции чата, сторы и разбор адресов — из `@overture-os/client`. В `apps/web` лежат маршруты Next.js, панель администратора, вход и то, что знает только вкладка браузера: заполнение `AppPlatform` ([app-platform.md](../patterns/app-platform.md)), push, cookie темы, язык страницы, запасная запись истории для несохранённой правки и передача исхода входа MCP в Desktop. Как раздел получает адрес и экран, описывает [shell-route.md](../patterns/shell-route.md). Контракты API и общий логгер приходят из `contracts` и `common`. Данные запрашивает браузер. Сервер Next пересылает запросы `/api`.

```mermaid
---
title: "web · экран читает данные"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  flowchart:
    curve: step
  themeCSS: |
    @keyframes litr_web{0%,12.85%{stroke:#1d4ed8;stroke-width:6px}14.28%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart LR
    entry(["▶ экран открыт"])
    comp["1 · компонент<br/>useResource или стор"]
    area["2 · модуль API<br/>client или область Web"]
    core["3 · apiRequest<br/>пакет client"]
    next["4 · сервер Next<br/>пересылает /api"]
    api(["apps/api"])
    entry --> comp
    comp e1@-->|"операция"| area
    area e2@-->|"путь и схема"| core
    core e3@-->|"/api на адресе веба"| next
    next e4@-->|"запрос с cookie"| api
    api e5@-->|"JSON"| next
    next e6@-->|"JSON"| core
    core e7@-->|"разобрано схемой"| comp
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_web 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_web 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_web 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_web 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_web 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_web 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_web 8.4s linear 7.2s infinite
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class entry entry
    class comp,area,core,next,api unchanged
```

Компонент зовёт функцию модуля API, а та — ядро `apiRequest` из `@overture-os/client`. Модуль, нужный обоим приложениям, лежит в `client`, нужный только Web — в своей области `apps/web/src/features/`. Своего `fetch` к API в Web нет ([web-api-client.md](../patterns/web-api-client.md)). Экран, которому данные нужны только пока он открыт, читает их хуком `useResource` ([read-on-open.md](../patterns/read-on-open.md)); данные, которые видят несколько экранов оболочки, держит стор ([shell-store.md](../patterns/shell-store.md)). Живые обновления приходят потоком `GET /api/events` в стор живых данных; пока на экране вкладка беседы рядом или сабагента, второй такой стор держит поток этой беседы или этого агента и отдаёт только части ответа ([design-beside.md](../../features/feed-widgets/design-beside.md), KD-3). Вкладка, скрытая дольше пяти секунд, закрывает свой поток. Поток оставляют вкладка с Web Lock сотрудника, скрытая или видимая, и скрытая вкладка, чья беседа или чей сабагент сейчас отвечает. Первая передаёт скрытым вкладкам `change`, `attention`, `notice` и каждый `ready` по `BroadcastChannel` (`createTabRelay` из `@overture-os/client`). Вкладка, ставшая видимой, открывает поток, и его `ready` заставляет перечитать данные, поэтому данные на экране слушают `ready`, а не только `change`.

## Правила

- Код делится по областям `features/<область>`: общие с Desktop лежат в `packages/ui/src/features/`, те, что есть только в Web, — в `apps/web/src/features/`. Обучение агентов — область `training`.
  - Области импортируют друг друга в одну сторону. В `ui`: `shell` собирает все; `agents`, `training`, `schedules`, `apps` ([app-builder/design-web.md](../../features/app-builder/design-web.md), KD-2), `tracker`, `search` и `notification-centre` → `chat` → `library` → `account`; `archive` → `search`; `space` (раздел Space и страницы его элементов, [space/design-screen.md](../../features/space/design-screen.md)) → `apps`. В Web: `shell` собирает остальные области и наполняет общую оболочку, а `admin` берёт из `account` возврат из входа MCP. Ни одна область не импортирует `shell`.
  - Что область берёт у оболочки, лежит в `packages/ui/src/lib/shell/`: типы, контексты и хуки `ShellServices` и `ShellActions`. Там же лежит чтение, нужное нескольким областям, как `usePluginActions` (панель, вкладка приложения, страница плагина). Web берёт их из `@overture-os/ui`, а в `apps/web/src/lib/shell/` держит только свои файлы, как `sidebar-settings.ts` с именами cookie сайдбара (их значения разбирает `packages/ui/src/shell.ts`). Код вне областей (в Web — `lib`, `components` и `hooks`) импортирует область только как `import type`.
  - То, что область рисует из области выше себя, приходит слотом `ShellServices.slots`: общая оболочка заполняет виджеты ленты, подвал беседы тренера, строку на месте поля сообщения при проверке тренера, блок обучения и переключатель самообучения на странице записи агента; приложение добавляет меню панели администратора (в Desktop пустое).
  - Направление проверяет правило `no-restricted-imports`: `packages/ui/.oxlintrc.json` для общих областей, `apps/web/eslint.config.mjs` для областей Web.
  - Операции списка бесед — закрепить, положить в раздел, порядок разделов, переименовать, удалить, архивировать — живут в сторе мест (`createPlacesStore`, служба оболочки `places`).
- Форматированный текст правит один редактор блоков на Milkdown Kit в `packages/ui/src/documents/block-editor/`, ниже областей; версия библиотеки закреплена точно, а код редактора загружается по требованию. Текст хранится в Markdown. Редактор не знает, чей это текст и куда он сохраняется: это решает экран, который его поставил ([document-coediting/design-web.md](../../features/document-coediting/design-web.md), KD-8, KD-9, KD-11).
- Комментарии к документу: правило места фразы — в `packages/ui/src/documents/comment-place.ts`, список комментариев — в области `chat` (`packages/ui/src/features/chat/comments/`). Показывает их вид документа, а отметки в тексте рисует редактор блоков ([space/design-comments.md](../../features/space/design-comments.md)).
- Все значения вида — темы, шкалы, переменные оболочки, правила фокуса и движения, среди них отключение анимаций при `prefers-reduced-motion` — лежат в общих стилях `packages/ui/src/styles.css`, которые оба приложения подключают как `@overture-os/ui/styles.css` ([shell-layout/design-web.md](../../features/shell-layout/design-web.md), «Слой токенов»). `apps/web/src/app/globals.css` добавляет правила одного Web.
