---
feature: history-organisation
part: web
design: design-web.md
temporary: true
---

# Work Plan: История бесед: закрепление, разделы, архив, переходы — web

## Snapshot

**Overview.** План строит часть `web` по `design-web.md` (DD) в семь фаз, вертикальными срезами по FR. Каждая фаза кончается проверкой в настоящем браузере. Фаза 1 — закреплённые и разделы в списке бесед с меню беседы и раздела (FR-05 без перетаскивания). Фаза 2 — ссылки на беседу и сообщение и стор цели ленты (FR-12). Фаза 3 — архив: пункт меню, уведомление с «Вернуть», экран `/chat/archive`, строка «В архиве» (FR-06–FR-08). Фаза 4 — палитра команд и горячие клавиши (FR-10, FR-11). Фаза 5 — вид «Оглавление» (FR-13). Фаза 6 — перетаскивание (HO-04). Фаза 7 — выгрузка и загрузка (FR-09). Подход — вертикальные срезы: каждый даёт сотруднику видимое поведение. Порядок задают общие куски: стор мест фазы 1 берут меню, палитра и перетаскивание. Стор цели ленты фазы 2 нужен поиску экрана архива (фаза 3), палитре (фаза 4) и оглавлению (фаза 5). Действия архива фазы 3 зовёт палитра.

Ветка — `feat/agent-essentials`. Контракт строит план `server/20261202-feature-history-organisation-server.md`. Каждая фаза этого плана начинается, когда часть `server` завершена и базы пересозданы (её Notes): до этого API на базе разработки не стартует, и проверку в браузере не провести. Строка **Gate** фазы называет фазы сервера, которые она читает.

**Правила владельца для исполнителя:**
- **PoC.** Одна версия. Заменённое удаляется в той же фазе вместе с его тестами. Слоёв совместимости и защит сверх DD нет (корневой `CLAUDE.md`).
- **Тесты.** Unit-тесты — только перечисленные в Proof Obligations, test-first. Integration и E2E в фазах не пишутся: их пишут отдельным шагом после проверки владельцем (входы — в Notes). Фаза, которая меняет поведение, в той же фазе удаляет или правит утверждения существующих тестов о старом поведении (они названы в фазе); int-файлы веба локально не запускаются, их гоняет CI.
- **Конец фазы (исполнитель).** `pnpm --filter web typecheck`, `pnpm --filter web lint` и `pnpm --filter web exec vitest run <тронутые unit-файлы>`, по одной тяжёлой команде за раз.
- **Проверка в браузере (оркестратор, после фазы).** Skill `browser-check`, chrome-devtools MCP; ширины ≥1280, ~900 и 360 с касанием; светлый и тёмный режим; скриншоты — `D:\git\github\ai\overture-os-ui-check\history-organisation\<экран>-<ширина>-<режим>.png`. База разработки `overture_os` после пересоздания в конце части `server`. Ни одной команды `vitest` во время проверки. Отказ сервера для проверки текста ошибки — подмена ответа через `initScript`, как в `browser-check`.
- **Git.** Исполнитель не коммитит и не трогает чужие незакоммиченные правки. Оркестратор коммитит после проверки фазы в браузере явным списком путей, вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции. Файл плана — в `.gitignore`, его добавляют через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана. Правка DD, UXRD или спецификации DS — через их владельца с точным текстом.
- **Тексты и журнал.** Все тексты — в каталогах `en` и `ru` (`docs/code-system/patterns/interface-text.md`), тесты утверждают английский. Текст поиска, имя файла и названия бесед и разделов в лог не идут (DD §Security Considerations).

- **Does not change**: группы по датам, поиск в сайдбаре (кроме метки «В архиве»), окно удаления беседы, сочетания Ctrl/⌘+Shift+O и Ctrl/⌘+B; боковой чат, страница агента и вложенная лента сабагента не получают строки «В архиве» и кнопки ссылки (DD §Snapshot, §Part «Out of scope»).
- **Biggest risk**: браузер не отдаёт странице Ctrl/⌘+K (DD §Risks). Проверку в четырёх браузерах владелец делает при первой проверке части, после фазы 1 (Notes); итог не меняет план: палитра остаётся одним сочетанием, её команды есть на кнопках и в меню. Технический риск плана — переход Alt+↑/↓ и список расходятся в порядке; его закрывает одна функция групп (фаза 1) и её таблица.
- **Open questions**: нет.
- **Design items no phase covers**: integration и E2E доказательства — отдельный шаг тестов после проверки владельцем (Notes, «Входы для тестов»). Остальное покрыто.

## Implementation Phases

### Phase 1: Закреплённые и разделы в списке бесед
**Purpose**: список показывает закреплённые, разделы сотрудника и группы по датам; беседу закрепляют и перекладывают из её меню, раздел переименовывают, переставляют и удаляют из его меню.
**Gate**: server 1

#### Target Files
- новый стор мест в `apps/web/src/features/shell/history/` и его место в `createShellServices` (`features/shell/shell-services.ts`, уведомления MC-6 в `OperationNotifier`)
- `features/shell/history/thread-list-adapter.ts` (+ `.test.ts`): ответ без курсора кладёт `pinned` и `sections` в стор мест, строки всех трёх групп — библиотеке; отметка «страница по курсору загружена»
- `features/shell/history/group-threads-by-date.ts` и его тест — заменяются функцией групп и её тестом в той же папке
- `features/shell/history/thread-history-list.tsx` (+ `.test.tsx`), `thread-history-item.tsx` (+ `.test.tsx`), новый заголовок раздела в `features/shell/history/`
- `features/chat/threads-api-client.ts` (место, разделы)
- `src/i18n/translations/{en,ru}/shell.json`, `announce.json`
- `src/test/int/shell.new-chat.int.test.tsx` — только сборка типов `ThreadListEntry`

#### Patterns
- `docs/code-system/patterns/shell-store.md` — стор мест (new, DD KD-1)
- `docs/code-system/patterns/web-api-client.md` — операции места и разделов (extended)
- `docs/code-system/patterns/owner-ordered-list.md` — перестановка одним списком id
- `docs/code-system/patterns/interface-text.md`, `logging.md`

#### Contracts
- DD KD-1; C3 «web — список читает место беседы», «web — место беседы меняется»; Flow 1 и абзац под ним — implements
- design-server §Contract Definitions «Список и место беседы», «Разделы», «Сводка беседы», «Раздел списка» — consumes
- `uxrd.md` HO-01, HO-02, HO-03 (пункты этой фазы на их местах), Accessibility «Фокус после действий» (новый раздел, беседа переложена из меню, раздел удалён), Responsive Behavior, MC-1, MC-2, MC-3, MC-4, MC-6, и `apps/storybook/src/shell/history-group.stories.tsx` (без перетаскивания), `bottom-sheet.stories.tsx` — reproduce exactly
- DD FR-05 DC-1, DC-3

#### Work Items
- [x] 1. Адаптер на ответ без курсора кладёт в стор мест id закреплённых по порядку и разделы с названиями и id бесед, а библиотеке отдаёт строки всех трёх групп, и снимает отметку о странице по курсору; на страницу по курсору ставит эту отметку. Список перечитывает первую страницу на прежние поводы, пока отметки нет — covers KD-1, AC-01.1
- [x] 2. Функция групп собирает из строк библиотеки и стора мест закреплённые в порядке стора, разделы в порядке стора с беседами по времени активности, затем группы по датам из остальных строк; беседа, которой нет в строках библиотеки, в группу не попадает. Группировка по датам `groupThreadsByDate` удалена вместе с её тестом — covers KD-1, AC-05.1–AC-05.4
- [x] 3. Список рисует подпись закреплённых (MC-1), заголовки разделов с «⋯» и пустым состоянием и группы по датам по `history-group.stories.tsx`; заголовок раздела — `h2` и кнопка действий, видимая как «⋯» строки беседы — covers HO-01, HO-02, NFR-05
- [x] 4. Стор мест держит действия: закрепить, открепить, положить в раздел, убрать из раздела, новый раздел с беседой (два запроса), переименовать, переместить выше и ниже (весь список id одним запросом), удалить раздел. Каждое применяется после ответа сервера; при отказе список прежний и уведомление MC-6 называет действие; у «Нового раздела» отказ переноса оставляет созданный раздел пустым, а беседу — на прежнем месте (Flow 1) — covers KD-1, DC-1, AC-01.2, AC-05.5 (меню), AC-05.6
- [x] 5. Меню беседы получает «Закрепить»/«Открепить» и подменю «Переложить в раздел»: разделы пунктами выбора одного с отметкой текущего, затем «Новый раздел» и, у беседы в разделе, «Убрать из раздела». «Новый раздел» открывает поле названия в конце блока разделов (`ThreadTitleField`); Esc ничего не создаёт — covers HO-03, AC-05.5 (меню), Flow 1
- [x] 6. Меню раздела: «Переименовать» (то же поле), «Переместить выше»/«Переместить ниже» (фокус остаётся на «⋯», объявление MC-3), «Удалить раздел» с окном MC-4 (`ConfirmDialog`) — covers HO-02, DC-3, AC-05.4, AC-05.6
- [x] 7. Фокус после действий — по таблице UXRD: ссылка беседы в новом разделе и на новом месте, ссылка первой беседы удалённого раздела; фокус ставится, когда строка нарисована на новом месте — covers `uxrd.md` Accessibility, NFR-04

#### Proof Obligations
- AC-05.1–AC-05.4, KD-1 (порядок групп): `unit`, одна таблица над функцией групп. Строки: две закреплённые — порядок стора, а не времени активности; новый ответ в закреплённой — порядок прежний; открепленная — в своей группе по датам; разделы в порядке стора, беседы внутри — по активности; пустой раздел — группа без строк; id из стора без строки библиотеки — пропущен; остальные — прежние корзины по дням. Красная, если закреплённые сортируются по активности, раздел теряет пустую группу или беседа стоит в двух группах.
- DC-1, DC-3, AC-05.5 (меню), AC-05.6, AC-01.2 — `integration`, шаг тестов (Notes).

#### Operational Verification
- Проверка в браузере. Закрепить А, затем Б — Б выше А, их нет в датах (AC-05.1); ответ в А не меняет порядок (AC-05.2). Беседу из дат — «Новый раздел» «Клиент X», фокус на её ссылке; ещё раздел «Отчёты»; «Переместить выше» — фокус на «⋯», объявление; перезагрузка — порядок тот же (AC-05.4). Закреплённую положить в раздел — не закреплена (AC-01.2). Переименовать и удалить раздел с окном — беседы в датах, фокус на первой из них (AC-05.6). Вторая вкладка без перезагрузки после `summary` — тот же порядок (AC-01.1). Отказ `PUT …/place` подменой — список прежний, MC-6. 360 px: «⋯» раздела видна, меню — нижний лист.

#### Investigation Notes
- Стор мест — `features/shell/history/places-store.ts`, поле `places` в `ShellServices`. Действия меняют стор только после ответа сервера и не отклоняются: при отказе — лог, уведомление MC-6 (ключи `shell.thread.pinFailed` … `sectionDeleteFailed`) и `false`. Имя отказа «Убрать в даты» выбирается по прежнему месту: закреплённая → «открепить», иначе «переложить». Фазы 4 и 6 зовут `place`, `createSectionWith`, `moveSection` того же стора.
- Функция групп — `groupThreads(entries, { pinned, sections }, now)` в `group-threads.ts`; группа — union `kind: 'pinned' | 'section' | 'date'`. Таблицы по датам из удалённого `group-threads-by-date.test.ts` перенесены в `group-threads.test.ts` (правило дат осталось), добавлена таблица закреплённых и разделов.
- Место строки берётся из стора мест, не из `custom`: адаптер `custom` не менял. `onePageLoaded` списка = `!places.nextPageLoaded`.
- `ThreadTitleField` получил `requiredText` (ошибка «Enter a name» раздела) и `creating` (поле нового раздела: Enter сохраняет начальный текст «New section», уход фокуса ничего не создаёт — `history-group.stories.tsx`, «Новый раздел»).
- Фокус: после переноса из меню и нового раздела — эффект списка ставит фокус на ссылку, когда строка нарисована в целевой группе; после удаления раздела — `returnFocus` окна `ConfirmDialog` читается при закрытии (ссылка первой беседы раздела, у пустого — следующая остановка списка, при отказе — «⋯» раздела); после перестановки — заголовок раздела сам возвращает фокус на «⋯» и объявляет MC-3 (`announce.sectionMoved`). Esc в поле нового раздела возвращает фокус на «⋯» строки.
- Не проверено в браузере (правило владельца «build first, verify later»): весь пункт Operational Verification фазы 1, включая фокус после действий, вид заголовка раздела (24 px, «⋯» 24 × 24, под пальцем всегда видна), нижний лист меню на 360 px и порядок фокуса при закрытии меню/окна. Отложено до проверки фичи.
- Files changed: `apps/web/src/features/chat/threads-api-client.ts`, `apps/web/src/features/shell/history/{places-store.ts, group-threads.ts, group-threads.test.ts, section-header.tsx, thread-list-adapter.ts, thread-list-adapter.test.ts, thread-history-list.tsx, thread-history-list.test.tsx, thread-history-item.tsx, thread-history-item.test.tsx}` (удалены `group-threads-by-date.ts` и его тест), `apps/web/src/features/shell/shell-services.ts`, `apps/web/src/features/shell/thread-title-field.tsx`, `apps/web/src/i18n/translations/{en,ru}/{shell,announce}.json`, `apps/web/src/test/int/shell.new-chat.int.test.tsx` (комментарий).

### Phase 2: Ссылки на беседу и сообщение, стор цели ленты
**Purpose**: «Скопировать ссылку» в меню беседы, кнопка «Ссылка на сообщение» в action bar основной беседы и адрес `/chat/{threadId}?m={seq}`, который открывает беседу на сообщении. Цель ленты переезжает из стора поиска в свой стор; стор поиска готов к нескольким экземплярам.
**Gate**: server 1

#### Target Files
- новый стор цели ленты в `apps/web/src/features/search/` или `features/shell/` и его место в `createShellServices`
- `features/search/search-store.ts` (открытие совпадения задаёт цель в сторе цели), `search-target.tsx` (`useFeedSearchMark` берёт цель из стора цели), `conversation-search.tsx`
- `features/shell/chat-runtime-provider.tsx` или `chat-shell.tsx` — чтение `m` при открытии беседы и снятие его из адреса
- `features/chat/thread/thread.aui.tsx` (новый слот после «Копировать» у обоих сообщений), `features/shell/main-view.tsx` (`THREAD_COMPONENTS`), `features/shell/history/thread-history-item.tsx` («Скопировать ссылку»)
- `src/i18n/translations/{en,ru}/shell.json`, `chat.json`, `announce.json`

#### Patterns
- `docs/code-system/patterns/shell-store.md` — стор цели ленты (new), стор поиска (extended)

#### Contracts
- DD KD-3; C3 «web — сообщение на экране: ссылка, оглавление, палитра»; Flow 3 и абзац под ним — implements
- DD §Contract Definitions «Адрес сообщения», «Цель ленты», «Слоты `ThreadComponents`» (кнопка после «Копировать»), «Ошибки на экране» (буфер обмена); §Security Considerations (`m` — только целое положительное)
- `uxrd.md` HO-14, HO-03 («Скопировать ссылку» на его месте), Accessibility (ссылка на сообщение открыта), MC-14 — reproduce exactly
- DD FR-12 DC-12

#### Work Items
- [x] 1. Цель ленты — беседа, `seq` или `callId` и источник открытия — живёт в своём сторе оболочки. Открытие совпадения в любом экземпляре стора поиска задаёт её; лента берёт цель своей беседы, когда нарисовала историю, и ведёт себя как прежде: дочитывает старую историю, прокручивает в верхнюю треть, отмечает, ставит фокус, пишет источник в лог — covers KD-3
- [x] 2. Оболочка читает `m` один раз при открытии беседы: целое положительное число становится целью, адрес без `m` заменяет текущий. Номер, которого в беседе нет, открывает беседу без отметки и без ошибки; чужая и удалённая беседа — экран «Беседа не найдена», как сегодня — covers KD-3, DC-12, AC-12.1, AC-12.2
- [x] 3. Кнопка «Ссылка на сообщение» — новый необязательный слот после «Копировать» у сообщения сотрудника и ответа агента; его передаёт только экран беседы. Кнопка есть у сообщения с `seq` записи, кладёт в буфер полный адрес сообщения, меняет значок на галочку, как «Копировать», и объявляет MC-14 без уведомления; сбой буфера — уведомление MC-14 — covers HO-14, DD §Contract «Слоты `ThreadComponents`»
- [x] 4. «Скопировать ссылку» в меню беседы кладёт полный адрес беседы и показывает уведомление MC-14 — covers HO-14, AC-12.3 (адрес)

#### Proof Obligations
- AC-12.1, AC-12.2, DC-12 — `integration`, шаг тестов (Notes): путь адрес → оболочка → лента.
- Поиск в сайдбаре открывает совпадение как прежде: существующие unit-тесты `search-result.test.ts` и int `conversation-search-thread` (CI); новых unit-тестов нет — у переезда цели нет нового ветвления.

#### Operational Verification
- Проверка в браузере. Кнопка у старого сообщения длинной беседы — галочка, объявление; адрес открыть в новой вкладке — беседа на этом сообщении, отметка и фокус, `m` исчез из адреса (AC-12.1). `?m=999999` — беседа без ошибки. Ссылка под вторым сотрудником — «Беседа не найдена» (AC-12.2). Совпадение поиска сайдбара открывается как раньше. Кнопки нет в боковом чате и на странице агента. 360 px: кнопка видна у последнего сообщения и под пальцем.

#### Investigation Notes
- Стор цели ленты — `features/search/feed-target-store.ts`, поле `feedTargets` в `ShellServices` (создаётся сразу). Цель — `{ source: FeedSource, seq, callId, opener }`; `opener` — `{ kind: 'search', place, position }` или `{ kind: 'link' }` (фазы 3–5 добавляют свои виды). `open(target | null)` считает открытия (`openings`); `null` — открытие без места (совпадение в названии), оно снимает ждущую цель и отметку, как раньше. `take(source)` отдаёт цель только своей ленте.
- Стор поиска потерял `target`, `takeTarget`, `SearchTarget`; фабрика берёт `feedTargets` и в `open` задаёт цель (у совпадения с агентом источник — экран агента). Каждый новый экземпляр (палитра, архив) передаёт тот же `services.feedTargets`.
- `useFeedSearchMark` снимает отметку, когда `openings` сменился (раньше — `openedKey` стора поиска); ключи источников — `sourceKeyOf`/`viewSourceKeyOf` из `feed-store.ts` (свой `keyOf` удалён). Лог: `feed target opened` с `opener`, деталями и `found`; совпадение в названии по-прежнему пишет `conversation search match opened` в сторе поиска.
- `m`: `MESSAGE_PARAM`, `messagePath`, `messageSeqOf` в `lib/shell-route.ts` (только `^[1-9]\d*$` и безопасное целое). `MessageLinkTarget` в `chat-shell.tsx` на каждой смене пути `/chat/<id>` читает `m`, снимает его из адреса (`replaceState(null, …)`, как `connect-return.ts`), даже неверный, и задаёт цель с `opener: link`. Чужая/удалённая беседа — прежний 404 «Беседа не найдена».
- Слот `MessageLink` в `ThreadComponents` сразу после «Копировать» у обоих action bar (у сотрудника — до звезды `UserTrailingActions`); передаёт только `THREAD_COMPONENTS` в `main-view.tsx`, вложенная лента сабагента получает пустые слоты. Кнопка — `features/chat/thread/message-link-button.tsx`: есть у сообщения с `seq` в ленте беседы, галочка 2 с, объявление `announce.linkCopied`; сбой — `toast.error`.
- Буфер — `features/shell/copy-link.ts` `copyLink(path)`: полный адрес от `window.location.origin`, сбой — лог (имя ошибки) и `false`. `useCopyToClipboard` не взят: он молча глотает сбой, а MC-14 требует уведомление. Тексты MC-14 и «Скопировать ссылку» — блок `shell.link` (`copy`, `copied`, `copyFailed`, `toMessage`) и `announce.linkCopied`. «Скопировать ссылку» в меню беседы стоит после «Уведомлений» (у строки без `remoteId` пункта нет); фаза 7 ставит «Выгрузить в файл» после него.
- Тест меню `thread-history-item.test.tsx` получил «Copy link» в списке пунктов.
- Не проверено в браузере (правило владельца «build first, verify later»): весь пункт Operational Verification фазы 2 — кнопка и галочка, объявление, открытие адреса с `m` в новой вкладке (отметка, фокус, `m` снят), `?m=999999`, 404 под другим сотрудником, поиск сайдбара как раньше, отсутствие кнопки в боковом чате и на странице агента, 360 px. Отложено до проверки фичи.
- Files changed: `apps/web/src/features/search/{feed-target-store.ts (новый), search-store.ts, search-target.tsx}`, `apps/web/src/features/shell/{chat-shell.tsx, copy-link.ts (новый), main-view.tsx, shell-services.ts}`, `apps/web/src/features/shell/history/{thread-history-item.tsx, thread-history-item.test.tsx}`, `apps/web/src/features/chat/thread/{thread.aui.tsx, message-link-button.tsx (новый)}`, `apps/web/src/lib/shell-route.ts`, `apps/web/src/i18n/translations/{en,ru}/{shell,announce}.json`.

### Phase 3: Архив — пункт меню, уведомление, экран и строка «В архиве»
**Purpose**: беседу убирают в архив из меню и сразу возвращают из уведомления; экран `/chat/archive` листает, ищет, возвращает и удаляет архивные беседы; открытая архивная беседа показывает строку «В архиве».
**Gate**: server 1, server 2
**Depends on**: Phase 2 — стор цели ленты (совпадения поиска экрана архива)

#### Target Files
- `features/shell/history/thread-list-adapter.ts` (+ `.test.ts`: `archivedAt` в `custom`, `updateCustom` шлёт архив; `archive` по-прежнему отказывает, `unarchive` нет), `thread-history-list.tsx` (строки с `archivedAt` скрыты), `thread-history-item.tsx` («Архивировать»)
- `lib/shell-route.ts` (+ `shell-route.test.ts`), `features/shell/url-sync.ts` (+ `url-sync.test.ts`), новая пустая страница `src/app/(chat)/chat/archive/page.tsx`; потребители вида маршрута — `main-view.tsx`, `app-sidebar.tsx` (строка «Архив» под «Новым чатом»), `chat-header.tsx`, `document-title.tsx`, `nav-rail.tsx`, `chat-runtime-provider.tsx`, `chat-shell.tsx`
- новый экран архива в `features/shell/` или `features/archive/`, экземпляр стора поиска с отбором архива (`features/search/search-store.ts`), `search-result.tsx` (метка «В архиве · »)
- `features/chat/thread/thread.aui.tsx` (слот над областью лотка), `main-view.tsx`
- `features/chat/threads-api-client.ts` (архив, список архива, `archived` в поиске), `shell-services.ts` (уведомления MC-5)
- `src/i18n/translations/{en,ru}/shell.json`, `chat.json`, `announce.json`

#### Patterns
- `docs/code-system/patterns/shell-route.md` — вид `archive` (extended)
- `docs/code-system/patterns/page-container.md`, `read-on-open.md` — экран архива (reused)
- `docs/code-system/patterns/shell-store.md` — экземпляр стора поиска экрана архива (extended)
- `docs/code-system/patterns/web-api-client.md`

#### Contracts
- DD KD-2, KD-5 (абзац о трёх экземплярах стора поиска); C3 «web — архив»; Flow 2 и абзац под ним; §Constraints «Уведомление архива держится дольше обычного» — implements
- DD §Contract Definitions «Адрес экрана архива», «Слоты `ThreadComponents`» (строка над областью лотка), «Ошибки на экране» (архив)
- design-server §Contract Definitions `PUT …/archived`, `GET /api/archive`, `GET /api/search` (`archived`, `archivedAt`) — consumes
- `uxrd.md` HO-03 («Архивировать» на его месте), HO-05, HO-06, HO-07, HO-08, Accessibility (строки архива и возврата), Responsive Behavior, MC-5, MC-7, MC-8, MC-9, и `apps/storybook/src/shell/archive-row.stories.tsx`, `message-queue.stories.tsx` (вариант «В архиве»), `search-result.stories.tsx` (метка архива), `page-container.stories.tsx` — reproduce exactly
- DD FR-06 DC-4, FR-07 DC-5, FR-08 DC-6

#### Work Items
- [x] 1. «Архивировать» в меню беседы — обновление `custom` строки с `archivedAt`: строка сразу скрыта, адаптер шлёт архив, при отказе строка возвращается и показывается MC-5; уведомление MC-5 с «Вернуть» держится время HO-05. Фокус — по таблице UXRD; открытая беседа остаётся на экране — covers KD-2, DC-4, AC-06.1, AC-06.2
- [x] 2. «Вернуть» из уведомления, строки «В архиве» и экрана архива шлёт возврат и перечитывает первую страницу, даже если загружены следующие; фокус — ссылка вернувшейся строки (или первая ссылка списка) либо поле ввода; отказ — MC-5 — covers KD-2, DC-5, AC-06.1, AC-07.3, AC-08.1
- [x] 3. Маршрут `archive`: `/chat/archive` разбирается раньше сегмента беседы, у него своя пустая страница; синхронизация адреса сверяет вид маршрута и не переписывает адрес архива; главный вид, сайдбар, заголовок, название документа и полоса разбирают новый вид; строка «Архив» под «Новым чатом» выбрана на экране архива, полоса отмечает «Чаты» — covers HO-06, DD §Contract «Адрес экрана архива»
- [x] 4. Экран архива в колонке страницы: поле поиска экземпляром стора поиска с отбором архива, строки архива с датой в формате списка, подгрузка по 20 и «Показать ещё», пусто, «Ничего не нашлось», загрузка, ошибка с «Повторить»; меню строки — «Скопировать ссылку» и «Удалить» через окно удаления беседы и удаление адаптера; возврат и удаление перечитывают экран с первой страницы; совпадение открывает беседу на найденном месте — covers HO-07, AC-07.1–AC-07.4, NFR-05
- [x] 5. Строка «В архиве» — новый слот над областью лотка, его передаёт только экран беседы; она читает `archivedAt` сводки беседы и появляется и уходит и после действия на другом устройстве — covers HO-08, DC-6, AC-08.1, AC-08.2, AC-12.3
- [x] 6. Совпадение архивной беседы в поиске сайдбара показывает «В архиве · » перед датой — covers AC-02.5 (вид)

#### Proof Obligations
- `/chat/archive` — вид `archive`, а не беседа `archive`: `unit`, строка в существующей таблице `lib/shell-route.test.ts`. Красная, если разбор ставит сегмент беседы раньше архива.
- Адрес архива не переписывается при уходе из беседы: `unit`, строка в `features/shell/url-sync.test.ts`. Красная, если синхронизация сверяет начало пути `/chat/`.
- DC-4, DC-5, DC-6, AC-06.1, AC-07.1–AC-07.4, AC-08.1 — `integration`, шаг тестов (Notes).

#### Operational Verification
- Проверка в браузере. Архивировать беседу из раздела — строка ушла, фокус на соседней, уведомление 6 с с «Вернуть»; «Вернуть» — беседа снова в разделе (AC-06.1, AC-02.1). Архивировать открытую — она на экране со строкой «В архиве»; вторая вкладка — строка появилась без перезагрузки; отправить сообщение — агент отвечает, беседа в архиве (AC-08.2). «Архив» — экран, архивные новые сверху (AC-07.1); поиск слова — только архивные (AC-07.2); «Вернуть» — строка ушла, беседа в списке на месте (AC-07.3); удаление с подтверждением (AC-07.4). Поиск сайдбара — метка «В архиве». Перезагрузка на `/chat/archive` — экран архива, адрес прежний. 360 px: строка «В архиве» в одну строку, узкие строки архива.

#### Investigation Notes
- Маршрут: вид `{ kind: 'archive' }` и `archivePath()` в `lib/shell-route.ts`, разбор до сегмента беседы. `syncUrlWithThread` сам сверяет вид маршрута (не `chat` — ничего не делает; уход из беседы — только с адреса беседы), проверка в `chat-runtime-provider.tsx` убрана. `CHAT_PATH_PREFIX` больше не экспортируется (knip). Заголовок «Архив» — `ROUTE_TITLES` шапки, как у «Агентов»; панели на экране архива нет.
- Архив: `custom` строки несёт `archivedAt`; `updateCustom` адаптера шлёт `PUT …/archived` с `archived` по `archivedAt` и при отказе зовёт `notify.archiveFailed` (MC-5) и бросает — библиотека возвращает строку. Список прячет строки с `archivedAt` (и открытую архивную). «Архивировать» зовёт `updateCustom` через runtime строки (`__internal_getRuntime`), уведомление «в архиве» с «Вернуть» (6 с) — только после ответа сервера; фокус ставит эффект списка, когда строка ушла (соседняя ссылка по `focusTargetAfterRemoval` или поле ввода у открытой).
- Возврат — один хук `features/shell/history/use-restore-from-archive.ts` (`PUT archived:false`, лог, MC-5 при отказе, затем `aui.threads.reload()` без условия `onePageLoaded`); его зовут уведомление (фокус — ссылка вернувшейся строки, иначе первая ссылка списка), строка «В архиве» (фокус — поле ввода) и экран архива (уведомление «снова в списке»). Фаза 4 (палитра) зовёт тот же хук.
- Экран архива — `features/archive/archive-screen.tsx` (`usePagedResource` над `listArchive`, `PageContainer` `wide`), строка — `archive-row.tsx` (схлопывание `grid-rows` 150 ms, `motion-reduce` мгновенно). Поиск — экземпляр `services.archiveSearch` стора поиска с `archived: true` (`searchConversations(q, { cursor, archived })`). Удаление — `DeleteThreadDialog` и `services.listAdapter.delete`. «Выгрузить в файл» в меню строки архива ставит фаза 7 (сейчас — «Скопировать ссылку», «Удалить»); `CopyThreadLinkItem` экспортирован из `thread-history-item.tsx`.
- Строка «В архиве» — `features/archive/archived-strip.tsx`, слот `ArchivedNotice` над `FeedTray` (только обычная ветка композера), его передаёт только `THREAD_COMPONENTS`. «Вернуть» держит индикатор, пока живое `summary` не перечитало сводку; схлопывания строки нет — она уходит вместе с отметкой.
- Метка поиска: `search.archivedDate` («Archived · {date}») и `search.archivedTitle` в имени; `useWhere` экспортирован для найденных строк архива.
- Unit: строка `/chat/archive` в `shell-route.test.ts`; строки `/chat/archive` и `/agents/a-1` в `url-sync.test.ts`. Тесты адаптера, пункта меню и списка получили `archivedAt`, «Archive» и пропсы архива; нового unit-теста на `updateCustom` нет (DC-4 — шаг integration).
- Не проверено в браузере (правило владельца «build first, verify later»): весь пункт Operational Verification фазы 3 — архив из раздела и открытой беседы, фокус, уведомление 6 с и «Вернуть», строка «В архиве» во второй вкладке и после ответа агента, экран архива (порядок, поиск, возврат, удаление, пусто/ошибка, перезагрузка на `/chat/archive`), метка в поиске сайдбара, 360 px. Отложено до проверки фичи.
- Files changed: `apps/web/src/lib/{shell-route.ts, shell-route.test.ts}`, `apps/web/src/app/(chat)/chat/archive/page.tsx` (новый), `apps/web/src/features/archive/{archive-screen.tsx, archive-row.tsx, archived-strip.tsx}` (новые), `apps/web/src/features/chat/{threads-api-client.ts, thread/thread.aui.tsx}`, `apps/web/src/features/search/{search-store.ts, search-result.tsx}`, `apps/web/src/features/shell/{url-sync.ts, url-sync.test.ts, chat-runtime-provider.tsx, app-sidebar.tsx, chat-header.tsx, document-title.tsx, nav-rail.tsx, main-view.tsx, shell-services.ts}`, `apps/web/src/features/shell/history/{thread-list-adapter.ts, thread-list-adapter.test.ts, thread-history-list.tsx, thread-history-list.test.tsx, thread-history-item.tsx, thread-history-item.test.tsx, use-restore-from-archive.ts (новый)}`, `apps/web/src/i18n/translations/{en,ru}/{shell,chat}.json`.

### Phase 4: Палитра команд и горячие клавиши
**Purpose**: Ctrl/⌘+K открывает палитру с командами экрана и поиском бесед; Alt-сочетания переходят между беседами, вкладками и в поле ввода; окно «Горячие клавиши» показывает все сочетания.
**Gate**: server 1, server 2
**Depends on**: Phase 1 — функция групп и действия стора мест; Phase 2 — стор цели ленты; Phase 3 — действия архива

#### Target Files
- `lib/keyboard-shortcuts.ts` (+ `keyboard-shortcuts.test.ts`), `features/shell/use-global-shortcuts.ts` (+ `.test.tsx`), `features/shell/shell-actions.tsx` (палитра и окно клавиш)
- функция групп фазы 1 (+ её тест): соседняя беседа
- `features/shell/workspace/panel-store.ts` (+ `panel-store.test.ts`): соседняя вкладка по кругу
- новые палитра, функция команд с её тестом, окно «Горячие клавиши» и плашки клавиш — в `features/shell/` или `components/`; `features/shell/user-menu.tsx` (пункт над «Выйти»), подсказки `app-sidebar.tsx`, `chat-header.tsx`, `nav-rail.tsx` (знак системы)
- экземпляр стора поиска палитры (`features/search/search-store.ts`), `search-result.tsx` (вариант «В палитре»)
- `src/i18n/translations/{en,ru}/shell.json`, `announce.json`

#### Patterns
- `docs/code-system/patterns/shell-store.md` — экземпляр стора поиска палитры, действия оболочки (extended)
- Палитра, окно клавиш — new, без паттерна (DD §Building-block Inventory)

#### Contracts
- DD KD-4, KD-5; C3 «web — клавиши и палитра» — implements
- `uxrd.md` HO-11 (группы, второй шаг, таблица состояний), HO-12 (таблица сочетаний и правила под ней), HO-13, Accessibility (Alt-сочетания, сочетания у кнопок), Responsive Behavior, MC-12, MC-13, MC-16, и `apps/storybook/src/shell/command-palette.stories.tsx`, `shortcut-keys.stories.tsx`, `tab-pill.stories.tsx` (соседняя вкладка), `search-result.stories.tsx` (вариант «В палитре») — reproduce exactly
- DD FR-10 DC-10, FR-11 DC-11; §Constraints «Палитра и клавиши без новых операций»

#### Work Items
- [x] 1. Таблица сочетаний знает Ctrl/⌘+K, Ctrl/⌘+/ и Alt+↑, ↓, Enter, [, ] по `event.code`; прежние сочетания не меняются; подсказки и плашки показывают ⌘ и ⌥ на macOS — covers KD-4, HO-12
- [x] 2. Один обработчик окна в фазе захвата: совпавшее сочетание останавливает событие, поэтому Alt+Enter в поле ввода не отправляет и текст не меняется; при открытом модальном окне, меню, нижнем листе и в поле названия сочетания фичи ничего не делают; Ctrl/⌘+K в палитре закрывает её своей клавишей, фокус возвращается — covers KD-4, DC-10, DC-11, AC-10.1, AC-10.2, AC-11.2, AC-11.5
- [x] 3. Alt+↑/↓ на экранах «Чатов» открывает соседнюю беседу по функции групп; на последней загруженной строке Alt+↓ подгружает страницу и открывает её первую беседу; из беседы вне списка Alt+↓ открывает первую; фокус — в поле ввода. Alt+Enter — фокус в поле ввода. Alt+[/] — соседняя вкладка панели по кругу, скрытая панель показывается, объявление MC-16 — covers AC-11.1, AC-11.3, AC-11.4
- [x] 4. Палитра — `Combobox` Base UI в режиме `inline` в диалоге вверху экрана. Команды строит одна функция по положению: маршрут, открытая беседа с её местом и архивом, права администратора, сайдбар, панель; отбор — вхождение без учёта регистра и разницы «е» и «ё»; у команды с сочетанием — плашки. Каждая команда зовёт действие своей кнопки или меню: место и раздел (фаза 1), ссылка (фаза 2), архив и возврат (фаза 3), переименование, новый чат, экран архива, сайдбар, панель, виды из меню «+», пункты полосы, «Мой доступ», разделы администратора только администратору, окно клавиш — covers KD-5, AC-10.4–AC-10.6
- [x] 5. Второй шаг палитры: выбор раздела, «Новый раздел…» с полем названия и «Убрать из раздела»; «Переименовать беседу…» с текущим названием и ошибкой пустого — covers HO-11 «Второй шаг»
- [x] 6. Группа «Беседы» с двух знаков — первая страница поиска экземпляром стора палитры, архивные с меткой; «Ищем…», «Ничего не нашлось», ошибка с «Повторить»; выбор открывает беседу на найденном месте через стор цели; запрос очищается при закрытии — covers AC-10.3
- [x] 7. Окно «Горячие клавиши» строится из той же таблицы, группы «Везде» и «В беседе»; его открывают Ctrl/⌘+/, команда палитры и пункт меню пользователя над «Выйти» — covers HO-13

#### Proof Obligations
- AC-11.2, AC-11.5, DC-11 (сочетания): `unit`, строки в существующей таблице `lib/keyboard-shortcuts.test.ts`. Строки: каждое новое сочетание по `event.code` в латинской и русской раскладке; Alt+стрелка с Ctrl — не сочетание фичи; прежние Ctrl/⌘+Shift+O и Ctrl/⌘+B — прежние; блокировка под открытым модальным окном. Красная, если Alt по-прежнему отвергается, сочетание узнаётся по `event.key` или окно не блокирует.
- AC-11.1 (соседняя беседа): `unit`, вторая таблица в тесте функции групп. Строки: середина списка, первая при Alt+↑, последняя загруженная при Alt+↓ (сигнал «подгрузить»), беседа вне списка при Alt+↓ и Alt+↑, переход из закреплённых в раздел и из раздела в даты. Красная, если порядок перехода расходится с порядком групп.
- AC-11.4 (вкладка по кругу): `unit`, строки в `panel-store.test.ts`: последняя → первая, первая → последняя назад, без вкладок — ничего. Красная, если круг не замкнут.
- AC-10.5, AC-10.6 (состав команд): `unit`, таблица над функцией команд. Строки: открыта беседа в датах, закреплённая, в разделе, архивная (нет закрепления и раздела); экран без беседы — нет «Этой беседы» и видов; не администратор — нет разделов администратора; отбор «ПЕЧАТЬ», «ё» против «е». Красная, если администраторские пункты видит сотрудник или команды беседы стоят без беседы.
- AC-10.1–AC-10.3, DC-10 — `integration`, шаг тестов (Notes).

#### Operational Verification
- Проверка в браузере (Chrome). Ctrl+K в поле ввода — палитра, браузер своего не делает (AC-10.1); при открытом окне удаления — нет (AC-10.2); «оплат» — команды и беседы, архивная с меткой, выбор — беседа на совпадении (AC-10.3); плашки у команд (AC-10.4); состав групп в беседе и на `/account` под обычным сотрудником (AC-10.5, AC-10.6); второй шаг «Новый раздел…». Alt+↓ по списку из закреплённых в раздел и даты, фокус в поле (AC-11.1); Alt+Enter с текстом в поле — текст прежний, сообщение не ушло (AC-11.2); Alt+] на последней вкладке — первая, объявление (AC-11.4); при открытом меню ничего (AC-11.5). Ctrl+/ — окно; пункт меню пользователя. 360 px: палитра вверху во всю ширину, окно клавиш — нижний лист. Владелец проверяет Ctrl/⌘+K, ⌘ и ⌥ на macOS (Notes).

#### Investigation Notes
- Сочетания: `lib/keyboard-shortcuts.ts` — одна таблица `COMBINATIONS` (Ctrl/⌘ или Alt, Shift, `event.code`, подпись) и `SHORTCUT_GROUPS` (группы окна клавиш); `shortcutKeys` — плашки (⌘ ⌥ ⇧ на macOS), `shortcutLabel` — подсказки (Shift словом). Alt вместе с Ctrl — AltGr, не сочетание фичи. `useGlobalShortcuts` — один слушатель окна в фазе захвата, совпавшее сочетание `preventDefault` + `stopPropagation`; Ctrl/⌘+B по-прежнему у `SidebarProvider`. `useApplePlatform` вынесен из `useShortcutLabel`.
- Base UI не ставит `aria-modal` на `Dialog.Popup` (видно в jsdom), поэтому палитра и окно клавиш ставят `aria-modal="true"` сами: иначе `isShortcutBlocked` их не видит, а собственный Ctrl/⌘+K палитры (обработчик `onKeyDown` попапа) перехватывал бы общий слушатель. Прочие `DialogContent` оболочки по-прежнему без `aria-modal` — сочетания под ними не блокируются (вне фазы; проверить в браузере).
- Действия оболочки (`shell-actions.tsx`): `openPalette`, `openShortcuts`, `closeShellDialog`, `openAdjacentThread`, `selectAdjacentTab`; открытое окно — отдельный контекст `useShellDialog()`. Соседняя беседа считается в момент нажатия из состояния библиотеки и стора мест: строки списка — общая функция `history/list-entries.ts` (`listEntriesOf`, вынесена из `ThreadHistoryList`), порядок — `adjacentThread(groupThreads(…))` в `group-threads.ts`. Вкладка по кругу — `panel.selectAdjacent(step)`; MC-16 читает видимое имя выбранной таблетки из DOM через кадр.
- Палитра — `features/shell/palette/command-palette.tsx`, смонтирована в `ShellMain` (там лента и `chatTasks` для видов); тело монтируется только при открытой палитре. Команды — `palette-commands.ts` (`paletteGroups`, `filterGroups`, `foldForMatch`), виды — экспортированный `menuViews` из `panel-tabs.tsx`. Команда выполняется в `onOpenChangeComplete` после закрытия окна, чтобы её фокус не забрал возврат фокуса окна. `Combobox` (`inline`) не подсвечивает первую строку при открытии (только после ввода): эффект шлёт полю синтетический ↓. Esc на втором шаге — `onOpenChange` диалога с `escape-key` (Combobox сам Esc не обрабатывает, проверено в jsdom).
- Архив из палитры — тот же путь, что в меню: `history/use-archive-thread.ts` (`useArchiveThread` — `updateCustom` строки, вынесен из списка; `useArchivedNotice` — уведомление MC-5 с «Вернуть»). «Скопировать ссылку» — `useCopyThreadLink` из `thread-history-item.tsx`. Поиск палитры — `services.paletteSearch` (третий экземпляр, без отбора архива); открытие совпадения пишет в лог `opener: search`, отдельного вида `palette` нет. `useMatchText` и `matchHref` вынесены из `SearchResult` для строки палитры.
- Значки строк «Открыть вид беседы» и «Перейти» — общие (`SquareStackIcon`, `ArrowRightIcon`), не значки вкладок и полосы. Команды «Выгрузить в файл» и «Загрузить беседу из файла» ставит фаза 7. `ThreadTitleField` берёт предел `THREAD_TITLE_MAX_LENGTH` из contracts вместо своей константы.
- Окно «Горячие клавиши» — `palette/shortcut-keys.tsx` (`ShortcutsDialog`, плашки `ShortcutKeys`, `useSpokenShortcut`); пункт «Горячие клавиши» в меню пользователя над «Выйти». Int `enterprise-access-admin` получил пункт в списке `userMenuItems`; `user-menu.test.tsx` — провайдер действий оболочки в обвязке.
- Итог проверки Ctrl/⌘+K владельцем в Edge, Firefox, Safari пока не записан.
- Не проверено в браузере (правило владельца «build first, verify later»): весь пункт Operational Verification фазы 4 — Ctrl+K в поле ввода и под окном удаления, поиск «оплат» и выбор совпадения, плашки, состав групп в беседе и на `/account`, второй шаг «Новый раздел…», Alt+↓ по группам и фокус в поле, Alt+Enter с текстом, Alt+] по кругу и объявление, блокировка при открытом меню, Ctrl+/ и пункт меню пользователя, 360 px (палитра вверху, окно клавиш — нижний лист), подсветка первой строки при открытии, ⌘ и ⌥ на macOS. Отложено до проверки фичи.
- Files changed: `apps/web/src/lib/{keyboard-shortcuts.ts, keyboard-shortcuts.test.ts}`, `apps/web/src/features/shell/{use-global-shortcuts.ts, shell-actions.tsx, shell-services.ts, chat-shell.tsx, user-menu.tsx, user-menu.test.tsx, thread-title-field.tsx}`, `apps/web/src/features/shell/palette/{command-palette.tsx, palette-commands.ts, palette-commands.test.ts, shortcut-keys.tsx}` (новые), `apps/web/src/features/shell/history/{group-threads.ts, group-threads.test.ts, thread-history-list.tsx, thread-history-item.tsx, list-entries.ts (новый), use-archive-thread.ts (новый)}`, `apps/web/src/features/shell/workspace/{panel-store.ts, panel-store.test.ts, panel-tabs.tsx}`, `apps/web/src/features/search/search-result.tsx`, `apps/web/src/i18n/translations/{en,ru}/{shell,announce}.json`, `apps/web/src/test/int/enterprise-access-admin.int.test.tsx`.

### Phase 5: Вид «Оглавление»
**Purpose**: в меню «+» панели беседы есть «Оглавление»: строка на сообщение сотрудника и главного агента, отбор «Все, Мои, Агента»; выбор строки показывает сообщение в ленте.
**Gate**: server 3 (проверка в браузере создаёт беседу маршрутом загрузки server 5)
**Depends on**: Phase 2 — стор цели ленты; Phase 4 — группа палитры «Открыть вид беседы»

#### Target Files
- `features/shell/workspace/panel-store.ts` (`TabSchema`, `CONVERSATION_VIEWS`), `panel-tabs.tsx` (`PANEL_TABS`, `ViewName`, `menuViews` — после «Схемы»), новое тело оглавления в `features/shell/workspace/`
- `features/chat/threads-api-client.ts` (оглавление)
- `src/i18n/translations/{en,ru}/shell.json`, `announce.json`

#### Patterns
- `docs/code-system/patterns/feed-widget.md` — вид беседы `outline` (extended)
- `docs/code-system/patterns/read-on-open.md` — чтение при открытии вкладки

#### Contracts
- DD C3 «web — сообщение на экране» (пункт об оглавлении), KD-3; §Constraints «Оглавление длинной беседы открывается в срок NFR-03» — implements
- design-server §Contract Definitions `GET /api/threads/:threadId/outline`, «Строка оглавления» — consumes
- `uxrd.md` HO-15, Accessibility (строка оглавления выбрана), Responsive Behavior (уже 768 px), MC-15, и `apps/storybook/src/shell/conversation-outline.stories.tsx`, `tab-pill.stories.tsx` (пункт меню «+») — reproduce exactly
- DD FR-13 DC-13

#### Work Items
- [x] 1. Вид `outline` — запись реестра вкладок, вид в схеме вкладки и среди видов беседы, пункт «Оглавление» в меню «+» сразу после «Схемы»; сохранённая панель с этой вкладкой возвращается после перезагрузки; палитра видит его в группе «Открыть вид беседы» тем же списком — covers HO-15, AC-13.5, AC-10.5 (вид)
- [x] 2. Тело читает оглавление при открытии вкладки и перечитывает его на живые изменения беседы, как вид «Документы»; строки — все сразу обычным списком; отбор «Все, Мои, Агента» — состояние тела; отметка вложения, «Ответ без текста», пустые состояния по отбору, загрузка, ошибка с «Повторить» — covers AC-13.1–AC-13.4, NFR-03
- [x] 3. Выбор строки задаёт цель ленты с источником «оглавление»: фокус остаётся на строке; уже 768 px панель закрывается, лента показывает сообщение, фокус на нём, вкладка остаётся — covers KD-3, DC-13, AC-13.1

#### Proof Obligations
- AC-13.1–AC-13.5, DC-13 — `integration`, шаг тестов (Notes). Unit нет: отбор — условие без ветвления сверх автора.
- NFR-03 — измерение в проверке в браузере.

#### Operational Verification
- Проверка в браузере. Беседа на 1 000 сообщений создаётся загрузкой сгенерированного файла выгрузки через `POST /api/threads/import` (`curl` с `Origin`; файл — выгрузка небольшой беседы, записи `user_message`/`model_answer` размножены с новыми `seq`). Открыть «Оглавление» — время от нажатия до списка ≤ 2 с (NFR-03, Performance-панель или `performance.now()` в `evaluate_script`); строка из начала — лента дочитала историю и отметила сообщение (AC-13.1). «Мои» и «Агента» (AC-13.2); отметка вложения (AC-13.3); новый ответ агента — строка появилась (AC-13.4); перезагрузка — вкладка на месте (AC-13.5). 360 px: выбор строки закрывает панель, фокус на сообщении. Если NFR-03 не выполняется — отчёт оркестратору: DD §Risks (отрисовка видимой части), без правки плана.

#### Investigation Notes
- Тело — `features/shell/workspace/outline-tab.tsx` (`OutlineTab`): `useResource` над `apiClient.getThreadOutline` и `useReloadOnChange` (как «Файлы» и «Документы»). Отбор — `RadioGroup` с `SEGMENT_CLASS` правила расписания; скелетон — восемь строк через `SKELETON_DELAY_MS` (вынесен из `tab-state.tsx`). Разметку из текста строки снимает локальный `plainLine` (заборы кода, знаки заголовков, цитат и списков, ссылки, `*` `` ` `` `~`, `_` на границе слова); готового помощника в коде не было. Unit-теста на него нет: план не назначил.
- Палитра видит вид через `menuViews` (оглавление сразу после «Схемы»); в `command-palette.tsx` добавлено только имя вида.
- Фокус: у цели ленты новый источник `{ kind: 'outline' }`. `useFeedSearchMark` не ставит фокус на сообщение у этого источника, пока экран не уже 768 px (`isMobileViewport` из `hooks/use-mobile.ts`). Уже 768 px строка сначала прячет панель (`panel.toggle()`), затем задаёт цель; `returnFocusElement` полки в `chat-shell.tsx` возвращает `false`, когда фокус уже ушёл из полки на страницу, чтобы закрытие полки не забрало фокус с сообщения.
- Выбранная строка — состояние тела: уже 768 px панель закрывается и отметка выбора теряется вместе с телом.
- Не проверено в браузере (правило владельца «build first, verify later»): весь пункт Operational Verification фазы 5 — NFR-03 на беседе в 1 000 сообщений, дочитывание истории и отметка (AC-13.1), отбор (AC-13.2), скрепка (AC-13.3), живой ответ (AC-13.4), вкладка после перезагрузки (AC-13.5), 360 px — закрытие панели и фокус на сообщении (порядок возврата фокуса полки Base UI и фокус-ловушка закрывающейся полки не проверены), прокрутка к концу и при отборе, клавиши ↑/↓/Home/End. Отложено до проверки фичи.
- Files changed: `apps/web/src/features/shell/workspace/{outline-tab.tsx (новый), panel-store.ts, panel-tabs.tsx, tab-state.tsx, workspace-panel.tsx}`, `apps/web/src/features/shell/{chat-shell.tsx, palette/command-palette.tsx}`, `apps/web/src/features/chat/threads-api-client.ts`, `apps/web/src/features/search/{feed-target-store.ts, search-target.tsx}`, `apps/web/src/hooks/use-mobile.ts`, `apps/web/src/i18n/translations/{en,ru}/shell.json`.

### Phase 6: Перетаскивание бесед и разделов
**Purpose**: мышью или тачпадом беседу перетаскивают на раздел, а заголовок раздела — между другими разделами; результат тот же, что у пунктов меню.
**Gate**: server 1
**Depends on**: Phase 1 — действия стора мест, заголовок раздела

#### Target Files
- `features/shell/history/thread-history-list.tsx`, `thread-history-item.tsx`, заголовок раздела фазы 1; новый код перетаскивания на событиях указателя в `features/shell/history/`

#### Patterns
- Перетаскивание в списке — new, без паттерна (DD §Building-block Inventory, KD-6)

#### Contracts
- DD KD-6 — implements
- `uxrd.md` HO-04, Responsive Behavior (под пальцем перетаскивания нет), и `apps/storybook/src/shell/history-group.stories.tsx` (состояния перетаскивания: порог сдвига, источник, приёмник, линия вставки, reduced motion) — reproduce exactly
- DD FR-05 DC-2

#### Work Items
- [x] 1. Перетаскивание начинается только у указателя мыши после сдвига из спецификации, с захватом указателя на исходной строке или заголовке; под пальцем его нет — covers KD-6, DC-2
- [x] 2. Приёмник ищется по элементу под указателем: раздел целиком для беседы, промежуток между разделами для раздела; вид источника, приёмника и линии вставки — по спецификации — covers HO-04
- [x] 3. Отпускание на приёмнике зовёт то же действие стора мест, что пункт меню (закреплённая перестаёт быть закреплённой); Esc и отпускание вне приёмника ничего не меняют; клик после перетаскивания гасится, ссылка не открывается — covers DC-2, AC-05.5, AC-01.2

#### Proof Obligations
- DC-2, AC-05.5 (перетаскивание) — `integration`, шаг тестов (Notes); поведение указателя проверяет браузер.

#### Operational Verification
- Проверка в браузере (`drag` chrome-devtools или `evaluate_script` с событиями указателя `pointerType: 'mouse'`). Сдвиг меньше порога — клик открывает беседу; беседа из дат на раздел — в разделе (AC-05.5), закреплённая — в разделе и не закреплена; заголовок между разделами — новый порядок после перезагрузки; Esc во время перетаскивания и отпускание вне раздела — без изменений, ссылка не открылась. Касание (`pointerType: 'touch'`) не начинает перетаскивания. Reduced motion — без анимации.

#### Investigation Notes
- Модуль перетаскивания — общий хук `apps/web/src/hooks/use-pointer-drag.ts` (`usePointerDrag`), сразу на месте Reference паттерна `pointer-drag.md`, а не в `features/shell/history/`: tracker-extras берёт его без переноса. Хук отдаёт `onPointerDown` для контейнера источников; источники и приёмники — селекторы вызывающего; нажатие на кнопку или поле внутри источника перетаскивания не начинает. Только `pointerType === 'mouse'` и левая кнопка, порог 4 px, затем `setPointerCapture` на источнике; слушатели — на `window` в фазе захвата, пока нажатие живо; `dragstart` и `selectstart` гасятся; клик после перетаскивания (и после отмены по Esc) гасится до задачи после отпускания кнопки; прокрутка колесом пересчитывает приёмник; новое нажатие снимает зависшее прежнее.
- Список: источники — строка беседы (`data-thread-row`) и заголовок раздела (`data-section-header`), приёмник — группа раздела (`data-section-group`). Беседа над своим разделом — не приёмник. Раздел: промежуток выбирается по середине группы под указателем; промежутки по обе стороны самого раздела — без линии и без действия. Линия — 2 px `bg-ring` в зазоре 12 px над группой или под последним разделом; название раздела-приёмника — `text-foreground` через `data-drop-target` на группе.
- `moveSection` стора мест теперь берёт индекс нового места (`moveSection(sectionId, to)`): меню считает ±1, перетаскивание — место линии; запрос по-прежнему один `PUT /api/sections/order`, объявление MC-3 — и после перетаскивания. Тип `SectionMove` переехал в `section-header.tsx`. Отпускание беседы зовёт `places.place` без переноса фокуса (таблица фокуса UXRD — про меню).
- У строки беседы необязательный проп `dragged` (непрозрачность 50 %); у `RowControls` — поле `dragged`.
- Unit-тестов нет: план их не назначил (DC-2, AC-05.5 — шаг integration).
- Не проверено в браузере (правило владельца «build first, verify later»): весь пункт Operational Verification фазы 6 — порог 4 px и клик без перетаскивания, беседа из дат и закреплённая на раздел, перестановка раздела и порядок после перезагрузки, Esc и отпускание вне раздела без открытия ссылки, касание без перетаскивания, вид приёмника, источника и линии, отсутствие родного перетаскивания ссылки (допущение: после погашенного `dragstart` Chrome продолжает слать `pointermove`). Отложено до проверки фичи.
- Files changed: `apps/web/src/hooks/use-pointer-drag.ts` (новый), `apps/web/src/features/shell/history/{places-store.ts, section-header.tsx, thread-history-item.tsx, thread-history-list.tsx}`.

### Phase 7: Выгрузка и загрузка беседы
**Purpose**: «Выгрузить в файл» скачивает файл выгрузки под именем MC-10; кнопка у «Нового чата» загружает файл и открывает новую беседу; загруженная беседа отмечена «Загружена из файла».
**Gate**: server 4, server 5
**Depends on**: Phase 3 — меню строки экрана архива; Phase 4 — функция команд палитры

#### Target Files
- `lib/api/api-request.ts` (+ `api-request.test.ts`): тело `FormData` уходит как есть; `ApiRequestError` получает `fileName` из тела ответа, как `limitMb`
- `apps/web/CLAUDE.md` — строка правила доступа к API (KD-7)
- `features/chat/threads-api-client.ts` (выгрузка через `downloadFile`, загрузка через `apiRequest`), новая функция имени файла выгрузки и её тест в `features/chat/` или `features/shell/history/`
- `features/shell/history/thread-history-item.tsx`, меню строки экрана архива (фаза 3), функция команд палитры (фаза 4) — пункты и команды выгрузки и загрузки
- `features/shell/app-sidebar.tsx` (кнопка загрузки в строке «Нового чата»), `shell-services.ts` (уведомления MC-10, MC-11)
- `features/shell/history/thread-list-adapter.ts` (+ `.test.ts`: признак загруженной беседы в `custom`, ветка — только при непустом `threadId`), `thread-history-item.tsx` (значок), `features/chat/cards/event-line.tsx` (разделитель MC-17)
- `src/i18n/translations/{en,ru}/shell.json`, `chat.json`, `agents.json`, `errors.json`

#### Patterns
- `docs/code-system/patterns/web-api-client.md` — `apiRequest` с телом `FormData`, операции выгрузки и загрузки (extended)

#### Contracts
- DD KD-7; Flow 4 и абзац под ним; C3 «web — клавиши и палитра» (пункт о кнопке загрузки) — implements
- DD §Contract Definitions «Ошибки на экране» (выгрузка, загрузка) — reproduce exactly: какой код даёт какой текст и откуда берутся `limitMb` и `fileName`
- design-server §Contract Definitions `GET /api/threads/:threadId/export`, `POST /api/threads/import`, «Сводка беседы» (`forkedFrom.threadId: null`), «Ошибки» — consumes
- `uxrd.md` HO-03 («Выгрузить в файл» на его месте), HO-09, HO-10, HO-07 (меню строки архива), HO-11 (команды), Accessibility (беседа из файла открыта), MC-10, MC-11, MC-12, MC-17, и `apps/storybook/src/conversation/feed-divider.stories.tsx` — reproduce exactly
- DD FR-09 DC-7, DC-8, DC-9

#### Work Items
- [x] 1. `apiRequest` отправляет тело `FormData` как есть, с границей частей от браузера; строка правила API в `apps/web/CLAUDE.md` разрешает тело `FormData` через `apiRequest`, а байты файла беседы по-прежнему идут через `uploadFile` и функцию скачивания; `ApiRequestError` несёт `fileName` из тела ошибки — covers KD-7
- [x] 2. «Выгрузить в файл» в меню беседы, в меню строки архива и командой палитры скачивает файл через `downloadFile` под именем MC-10 на языке интерфейса; `EXPORT_TOO_LARGE` — уведомление MC-10 с пределом из ответа, другой сбой — общий текст MC-10 — covers HO-09, DC-7, AC-09.1, AC-03.5 (вид)
- [x] 3. Кнопка загрузки справа в строке «Нового чата» и команда палитры открывают выбор файла JSON. Файл больше `MAX_FILE_MB_MAX` отклоняется до отправки MC-11 с пределом; иначе — уведомление-статус MC-11 с индикатором и `POST /api/threads/import` с отметкой `titleSuffix` из каталога без ведущего пробела. Принят — переход в новую беседу через защиту ухода; отказ — MC-11 по коду (`FILE_TOO_LARGE`, `IMPORT_INVALID`, `IMPORT_FILE_TOO_LARGE` с именем и пределом, иначе общий текст) — covers HO-10, DC-8, AC-09.2, AC-04.7–AC-04.9 (вид)
- [x] 4. Загруженная беседа (`forkedFrom.threadId` без значения) — значок «Загружена из файла» в строке вместо значка ветки и разделитель MC-17 без ссылки над перенесёнными сообщениями — covers KD-7, DC-9, MC-17

#### Proof Obligations
- DC-7 (имя файла): `unit`, таблица над функцией имени. Строки: обычное название; беседа без названия — имя MC-10 на языке теста; знаки, недопустимые в имени файла, — замена на «-»; кириллица сохраняется. Красная, если недопустимый знак уходит в имя или беседа без названия даёт «.json».
- KD-7 (`FormData`): `unit`, строка в существующей `lib/api/api-request.test.ts`: тело `FormData` уходит без заголовка JSON и без сериализации. Красная, если `apiRequest` ставит `Content-Type: application/json` или превращает тело в строку.
- DC-8, DC-9, AC-09.1, AC-09.2 — `integration`, шаг тестов (Notes).

#### Operational Verification
- Проверка в браузере. Выгрузить беседу из списка и с экрана архива — файл с названием в имени (AC-09.1); беседа с «/» в названии — «-»; беседа без названия — «Новая беседа.json» в русском интерфейсе. Загрузить этот файл кнопкой — статус, затем новая беседа «… (импорт)» открыта и первая в «Сегодня», значок и разделитель «Загружена из файла» (AC-09.2, AC-04.1). Файл больше 25 МБ — MC-11 без запроса (вкладка «Сеть»); не JSON — MC-11 «не файл выгрузки»; файл с вложением больше пониженного `maxFileMb` — MC-11 с именем. Команды палитры «Выгрузить в файл» и «Загрузить беседу из файла». 360 px: кнопка загрузки 28 × 28 в строке «Нового чата».

#### Investigation Notes
- `apiRequest`: тело `FormData` уходит как есть, без заголовка JSON. `ApiRequestError` берёт `limitMb` из тел `FILE_TOO_LARGE`, `EXPORT_TOO_LARGE`, `IMPORT_FILE_TOO_LARGE` (схемы contracts) и `fileName` из последнего. Строка правила API в `apps/web/CLAUDE.md` переписана. Unit: строка `IMPORT_FILE_TOO_LARGE` в таблице ошибок и тест тела `FormData` в `api-request.test.ts`; в jsdom undici не читает `File` jsdom, поэтому тест проверяет заголовок multipart и текстовую часть `titleSuffix`, а не байты файла.
- Выгрузка — `features/shell/history/export-thread.tsx`: `exportFileName` (таблица в `export-thread.test.ts`; недопустимые знаки `<>:"/\|?*` и управляющие → «-», пустое или пробельное название → `shell.export.untitled`), `useExportThread` (`threadsApiClient.exportThread` → `downloadFile`; лог, MC-10 с `limitMb` у `EXPORT_TOO_LARGE`), `ExportThreadItem`. Меню беседы — после «Скопировать ссылку»; меню строки архива — первым, до «Скопировать ссылку» (`archive-row.stories.tsx`). Хук зовёт `threadsApiClient` напрямую, как `delete-thread-dialog.tsx`: тест пункта меню рендерит строку без `ShellServicesContext`.
- Загрузка — `features/shell/history/import-thread.tsx` (`ThreadImportInput`, скрытый `input type=file`, `accept` JSON) смонтирован в `ShellActionsProvider`, а не в сайдбаре: шторка уже 768 px закрыта — размонтирована. Действие оболочки `importFromFile` кликает его; зовут кнопка `SidebarMenuAction` (28 px, `FileUpIcon`, подсказка) в строке «Нового чата» и команда палитры `import`. Размер больше `MAX_FILE_MB_MAX * MEGABYTE` — MC-11 без запроса; иначе `toast.loading` MC-11, ответ — `toast.dismiss` и переход `leaveThenGo` → `router.push(threadPath(id))`; отказ заменяет статус уведомлением по коду (`IMPORT_INVALID`, `FILE_TOO_LARGE`, `IMPORT_FILE_TOO_LARGE`, иначе общий). Отметка `titleSuffix` — `shell.import.titleSuffix` («(import)»/«(импорт)»). Лог — размер и id, без имени файла. Уведомления — `toast` в хуках, как `useCopyThreadLink`, а не через `OperationNotifier` в `shell-services.ts`.
- Под пальцем кнопка загрузки закрывает шторку до выбора файла (`onMobilePick`): отмена выбора оставляет шторку закрытой.
- Палитра: команды `export` (в «Этой беседе» после «Переименовать», и у архивной) и `import` (в «Общих» после «Нового чата»); строки таблицы `palette-commands.test.ts` обновлены. Выбор файла из палитры идёт после закрытия окна (`onOpenChangeComplete`) — держится на временной активации пользователя.
- Признак строки: `ThreadListEntry.forked` заменён на `origin: 'fork' | 'import' | null` (адаптер: `forkedFrom.threadId === null` → `import`); строка показывает `FileUpIcon` и `shell.thread.importedMark`. Разделитель `ForkDivider` у `threadId: null` — `FileUpIcon` и `agents.fork.imported` без ссылки, со временем, как ветка. Иконки разделителя у загруженной беседы `feed-divider.stories.tsx` не задаёт; взята иконка строки списка (UXRD HO-10: «отмечена так же, как ветка»). Сервер ставит `threadId: null` и ветке, исходная беседа которой стёрта окончательно (`on delete set null`), — она тоже покажется загруженной (DD KD-7 принимает).
- Не проверено в браузере (правило владельца «build first, verify later»): весь пункт Operational Verification фазы 7 — имя файла (в том числе «/» и «Новая беседа.json»), выгрузка с экрана архива и из палитры, загрузка кнопкой и из палитры (статус, переход, «Сегодня», значок, разделитель), отказ больше 25 МБ без запроса, не JSON, файл внутри больше предела, 28 × 28 на 360 px, выбор файла из палитры в Safari и Firefox.
- Files changed: `apps/web/CLAUDE.md`, `apps/web/src/lib/api/{api-request.ts, api-request.test.ts}`, `apps/web/src/features/chat/{threads-api-client.ts, cards/event-line.tsx}`, `apps/web/src/features/shell/history/{export-thread.tsx (новый), export-thread.test.ts (новый), import-thread.tsx (новый), group-threads.ts, group-threads.test.ts, list-entries.ts, thread-list-adapter.ts, thread-list-adapter.test.ts, thread-history-item.tsx, thread-history-item.test.tsx, thread-history-list.test.tsx}`, `apps/web/src/features/shell/{app-sidebar.tsx, shell-actions.tsx, user-menu.test.tsx}`, `apps/web/src/features/shell/palette/{command-palette.tsx, palette-commands.ts, palette-commands.test.ts}`, `apps/web/src/features/archive/archive-row.tsx`, `apps/web/src/i18n/translations/{en,ru}/{shell,agents}.json`.
- Fix round (post-verification): `aria-modal="true"` ставит один `DialogPopup` в `components/ui/dialog.tsx` (им пользуются `DialogContent` и палитра); ручные отметки в `command-palette.tsx` и `shortcut-keys.tsx` сняты. `AlertDialog` (и `ConfirmDialog` поверх него) Base UI рендерит с `role="alertdialog"` — его уже ловит `MODAL_LAYER_SELECTOR`, строки таблицы `keyboard-shortcuts.test.ts` есть, тест не менялся. Разбор файлов без изменения поведения: из `thread-history-list.tsx` вынесены `use-list-drag.ts` (`useListDrag`, `SECTION_GROUP_ATTRIBUTE`), `use-section-deletion.tsx` (`useSectionDeletion`: состояние, фокус и диалог MC-4) и `list-rows.ts` (поиск строк и остановок списка в DOM — общий для списка и удаления раздела); из `command-palette.tsx` — `palette-choice.ts` (`usePaletteChoice` — бывшие `runCommand` и `choose`, типы `PaletteStep`, `PaletteOption`).
- Files changed (fix round): `apps/web/src/components/ui/dialog.tsx`, `apps/web/src/features/shell/palette/{command-palette.tsx,shortcut-keys.tsx,palette-choice.ts (новый)}`, `apps/web/src/features/shell/history/{thread-history-list.tsx,list-rows.ts (новый),use-list-drag.ts (новый),use-section-deletion.tsx (новый)}`.
- Browser-check fixes: строка действий сообщения (`message-action.ts`) больше не задаёт кнопкам ширину 20 px, а только высоту и минимальную ширину, поэтому «Спросить в стороне» с подписью не наезжает на «Ссылку на сообщение» (1440 и 360). Фокус после строки оглавления уже 768 px уходил на кнопку панели, потому что Base UI спрашивает `finalFocus` полки, когда её узла уже нет в странице: `returnFocusElement` в `chat-shell.tsx` теперь считает фокус вне полки и без её узла. Подсветка первой строки палитры ставится один раз на шаг (повторный запуск эффекта в Strict Mode давал вторую). `plainLine` вынесен в `lib/plain-line.ts` (таблица `plain-line.test.ts`) и чистит разметку в отрывке совпадения палитры. Под пальцем подсказка «Esc» в поле палитры скрыта, и подсказка поля помещается на 360. Поля 8 px строки архива перенесены внутрь ссылки, поэтому кольцо фокуса не касается названия и даты.
- Files changed (browser-check fixes): `apps/web/src/features/chat/thread/message-action.ts`, `apps/web/src/features/shell/{chat-shell.tsx, palette/command-palette.tsx, workspace/outline-tab.tsx}`, `apps/web/src/features/archive/archive-row.tsx`, `apps/web/src/lib/{plain-line.ts (новый), plain-line.test.ts (новый)}`.

## Notes

**Перед фазой 1 (оркестратор).** В целевых файлах `apps/web` лежат чужие незакоммиченные правки: `threads-api-client.ts`, `api-request.ts`, `thread.aui.tsx`, `panel-store.ts`, `panel-tabs.tsx`, `tab-state.tsx`, `shell-status-store.ts`, `fixtures.ts`, `msw-server.ts`, каталоги i18n, `apps/web/CLAUDE.md` и другие (`git status -- apps/web`). Коммит по списку путей унёс бы их с фазой. Фаза начинается, когда хозяин этих правок их закоммитил или подтвердил, что их можно взять. Если целевой файл фазы всё ещё несёт чужие правки, исполнитель останавливается и сообщает об этом.

**Проверка Ctrl/⌘+K владельцем (при проверке фазы 1).** В Edge, Firefox и Safari (macOS) на открытой странице Overture OS в консоли: `addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK') { e.preventDefault(); console.log('captured'); } }, true)`, затем Ctrl/⌘+K с фокусом на странице и в поле ввода. Итог — в Investigation Notes фазы 4; план он не меняет (DD §Risks). В фазе 4 владелец ещё смотрит знаки ⌘ и ⌥ и Alt/Option-сочетания на macOS.

**Гейт после фазы 7.** По одной команде: `pnpm turbo lint typecheck`, `pnpm knip`. Полный `pnpm --filter web test` и int-наборы локально не запускаются: их гоняет CI на PR. Затем — проверка владельцем в браузере и шаг тестов.

**Факты для исполнителя** (подробности — `.temp/side_reserch/history-organisation-web-facts.md`).
- **Список.** `ThreadHistoryList` читает строки библиотеки (`s.threads.threadItems`, только `regular`) и данные строки из `custom` адаптера. Перечитывание первой страницы сбрасывает страницы 2+ (`aui.threads.reload()`), сегодня оно включено, пока строк не больше `THREAD_PAGE_SIZE` (`onePageLoaded`) — фаза 1 заменяет этот счёт отметкой стора мест (DD KD-1). Фокус после удаления строки — `focusTargetAfterRemoval`; правило «Архивировать» из меню строки совпадает с ним.
- **Адаптер и тесты.** Новые поля `custom` ломают `toEqual` в `thread-list-adapter.test.ts`; новые поля `ThreadListEntry` — литералы в `thread-history-item.test.tsx`, `thread-history-list.test.tsx` и типы в `shell.new-chat.int.test.tsx`. `archive` адаптера отказывает, `unarchive` нет, `fetch` отдаёт любую беседу `regular` (DD KD-2: библиотечный архив уводит открытую беседу и возвращает архивную при переходе).
- **Меню.** Подменю — `DropdownMenuSub` (образец `ThreadNotificationsMenu`), отметка текущего раздела — `DropdownMenuRadioItem`. У `SidebarGroupLabel` нет места для действия, а `SidebarMenuAction showOnHover` держится на `group/menu-item` строки (DD §Building-block «Заголовок раздела»). `ThreadTitleField` — единственный элемент с `data-shortcuts-blocked`; поле названия раздела берёт его же.
- **Маршрут.** `parseShellRoute` кончается одиночным сегментом `/chat/<id>`, `ThreadIdSchema` — не uuid, поэтому сегодня `/chat/archive` — беседа `archive`. `syncUrlWithThread` переписывает путь, начинающийся с `/chat/`. Параметр адреса читают из `window.location.search` один раз и снимают `history.replaceState` (образец `features/admin/connect-return.ts`); `useSearchParams` под `cacheComponents` требует `Suspense` (DD KD-3). Перед правкой страниц — `node_modules/next/dist/docs/` (`apps/web/AGENTS.md`).
- **Цель ленты.** Сегодня цель — `SearchTarget` в `search-store.ts` (`open`, `takeTarget`), лента берёт её в `useFeedSearchMark` (`search-target.tsx`). `ConversationView` держит один `Thread` через смену бесед, `AgentScreen` не ключуется по агенту: цель берёт лента своей беседы и снимает её только для своей беседы; снятие при размонтировании стёрло бы цель следующего экрана. Ссылки в сайдбаре закрывают полку своим `setOpenMobile(false)`.
- **Слоты.** `UserActions` стоит до «Копировать», `AssistantActions` — после; новый слот кнопки ссылки — после «Копировать» у обоих (DD «Слоты»). Слоты передают экраны: `THREAD_COMPONENTS` в `main-view.tsx`, боковой чат и страница агента их не получают. Номер записи сообщения — `feedSeqOf(message.id)`. Область над полем ввода — `FeedTrayArea` в `thread.aui.tsx`.
- **Сочетания.** `matchShortcut` сегодня отвергает `altKey`; `isShortcutBlocked` блокирует всё под открытым `alertdialog`, `menu` и модальным `dialog`, пропуская только Ctrl/⌘+B для полки. Поле ввода assistant-ui отправляет по Enter с любым модификатором, кроме Shift — отсюда фаза захвата (DD KD-4). Поле ввода — `[data-shell-focus="composer"]`, `focusShellTarget('composer')`.
- **Палитра.** `cmdk` не установлен; образец `Combobox` Base UI — `features/library/agent-fields.tsx`. Диалог оболочки (`components/ui/dialog.tsx`) уже 768 px становится нижним листом, а палитре нужен верх экрана — своё место окна (DD KD-5). Переход к беседе — `leaveTo` в `shell-actions.tsx` (защита ухода).
- **Панель.** `TabSchema` — дискриминированный union, `PANEL_TABS` — отображение на каждый вид, `menuViews` даёт порядок меню «+»; сохранённая панель с неизвестным видом читается пустой. Выбор вкладки — `panel.select(key)`.
- **Уведомления.** sonner, уведомление с кнопкой — `toast(text, { action })` (образец `features/library/record-editor.tsx`); длительность по умолчанию не задана. Объявления — `announcer.getState().announce(key, values)` с ключом из `announce.json`.
- **Файлы.** `downloadFile({ path, name })` уже доводит сбой до `ApiRequestError`; `uploadFile` привязан к `/api/files` и остаётся загрузкой файла беседы. Мегабайт для проверки до отправки — `MEGABYTE` из contracts.
- **Загруженная беседа.** Потребители `forkedFrom`: `thread-list-adapter.ts` (`forked`), `event-line.tsx` (`ForkDivider`; фаза 5 сервера временно ведёт `threadId: null` веткой удалённого источника), `to-feed.ts` и `read-entry.ts` (только `throughSeq`, менять не нужно), `test-run-footer.tsx`.
- **Тесты.** MSW с `onUnhandledRequest: 'error'`; новый запрос, который шлёт каждое открытие беседы или оболочки, получает обработчик по умолчанию в `src/test/msw-server.ts` в той же фазе. Фикстуры `threadSummary`, `threadList`, `conversationMatch` типизированы контрактами; их новые поля заполнил план `server`.

**Входы для тестов** (пишутся после проверки владельцем, в пределах лимитов `integration-e2e-testing` на часть; правила, доказанные unit-таблицами, не повторяются; существующие файлы, которые фазы задели, — `shell.list`, `shell.new-chat`, `shell.open-thread`, `shell.workspace`, `conversation-search-sidebar`, `conversation-search-thread`, `feed-widgets-web`, `enterprise-access-admin` (точный список пунктов меню пользователя `userMenuItems`)):
- DC-1, DC-3, AC-05.5 (меню), AC-05.6, AC-01.2: действия стора мест через меню, отказ — список прежний и MC-6, фокус и объявление перестановки.
- DC-2, AC-05.5: перетаскивание мышью на раздел, Esc, касание.
- AC-12.1, AC-12.2, DC-12: адрес с `m` — отметка и фокус, `m` снят, неизвестный номер без ошибки, 404 — «Беседа не найдена».
- DC-4, DC-5, DC-6, AC-06.1, AC-06.2, AC-07.1–AC-07.4, AC-08.1: архив из меню, отказ, «Вернуть» при загруженных страницах, экран архива, строка «В архиве» только в основной беседе.
- AC-10.1–AC-10.3, DC-10, DC-11: Ctrl/⌘+K в поле ввода, под модальным окном, закрытие палитры и возврат фокуса, совпадение — беседа на найденном месте; Alt+Enter не отправляет.
- AC-13.1–AC-13.5, DC-13: строки, отбор, вложение, живой ответ, вкладка после перезагрузки, узкий экран.
- DC-8, DC-9, AC-09.1, AC-09.2: проверка размера до отправки, коды отказов загрузки, значок и разделитель загруженной беседы.
