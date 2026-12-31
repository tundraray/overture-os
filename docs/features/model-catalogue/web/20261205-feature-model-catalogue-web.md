---
feature: model-catalogue
part: web
design: design-web.md
temporary: true
---

# Work Plan: Каталог моделей, загрузка у провайдера и выбор модели — web

## Snapshot

**Overview.** План строит часть `web` по `design-web.md` (DD) в четыре фазы поверх собранных частей `catalogue` и `runtime`: маршруты, поля, причины и событие `delta` с видом уже есть, правило уровня при смене модели (`choiceFor`) построено фазой 1 части `runtime` и здесь только используется. Фаза 1 — компонент `ModelList` и меню выбора модели в беседе; первой работой в ней идёт главный риск DD — поле поиска `Combobox` в подменю меню Base UI. Фаза 2 — поле «Модель» в панели и редакторе на `ModelList`, диалог модели с полями фичи и каталог с переключателями. Фаза 3 — окно загрузки моделей у провайдера; оно рисует строки проверки полями диалога модели из фазы 2. Фаза 4 — рассуждение в ленте по мере генерации. Подход — vertical по экранам: каждая фаза закрывает свои FR, фаза 3 читает поля фазы 2.

**Правила владельца для исполнителя:**
- **PoC.** Только финальное состояние: промежуточные куски частей `catalogue` и `runtime` заменяются целиком и удаляются (Notes, «Что заменяется»). Даты отключения модели нет нигде — ни поля, ни колонки, ни метки (решение владельца, DD §Part «Constraints»). Никаких защит сверх DD.
- **Пара исполнителей** — `task-executor-frontend` и `quality-fixer-frontend` (`apps/web/CLAUDE.md`).
- **Тесты.** Unit — только из Proof Obligations, test-first. Новые int/e2e не пишутся и не заготавливаются (Notes, «Входы для тестов»). Существующий спек (unit или int), который ломает фаза, правится в той же фазе: собирается и не ждёт удалённого поведения (Notes, «Что ломается»).
- **Конец фазы.** `pnpm --filter web lint`, `pnpm --filter web typecheck` (включает `src/test/int/**`) и `pnpm --filter web exec vitest run <тронутые unit-файлы>` — по одной тяжёлой команде за раз. Int-файлы не запускаются.
- **Проверка в браузере** — одна, после фазы 4, у оркестратора (Notes, «Проверка части»); фазы её не ждут.
- **Базы и ключи.** Исполнитель не трогает ни одну базу и не делает вызовов к провайдерам.
- **Git.** Исполнитель не коммитит. Оркестратор коммитит явным списком путей вне Пн–Пт 08:00–18:00 (сначала `date`), без строк атрибуции; файл плана — через `git add -f`.
- **Docs.** `docs/**` не править, кроме галочек и Investigation Notes этого плана.

- **Does not change**: сервер и контракты, «Мой доступ», диалог провайдера и проверка подключения, места выбора модели, путь чтения данных экранами (DD §Part «Out of scope»); тексты отказа выбора MC-6, ошибки формы MC-7 и сбоя MC-8, которые уже положила часть `catalogue` (Notes, «Факты»).
- **Biggest risk**: подменю меню Base UI забирает клавиши поля поиска `Combobox` (DD §Risks). Встречает фаза 1, пункт 2, первой работой после самого списка; окончательно — проверка в браузере (Notes, «Проверка части», пункт 2).
- **Open questions**: нет.
- **Design items no phase covers**: нет. Integration-доказательства — шаг тестов после проверки владельцем (Notes, «Входы для тестов»).

## Implementation Phases

### Phase 1: Список моделей и меню выбора модели в беседе
**Purpose**: компонент `ModelList` существует; меню выбора модели беседы показывает основные модели, подменю «Глубина» и «Другие модели», отправляемый уровень и причины недоступности.

#### Patterns
- `docs/code-system/patterns/read-on-open.md` — `ModelPicker` читает список при открытии меню, как сегодня (extended, KD-2)
- `docs/code-system/patterns/pure-decision.md` — строки меню, отбор и режим списка как чистые функции рядом с компонентами (KD-1, KD-2)
- `docs/code-system/patterns/interface-text.md` — тексты MC-6

#### Contracts
- DD KD-1, KD-2; C3 «web — выбор модели и глубины»; Flow 2 — implements
- DD §Contract Definitions «`ModelList`» — reproduce exactly: вход, порог режима (строки без закреплённой), события, состояния от места
- DD §Contract Definitions «Как экраны показывают ошибки сервера», пункт 409 `MODEL_REFUSED` — reproduce exactly
- design-runtime §Contract Definitions «Для части `web`» — consumes `recommendedReasoningLevel` и правило отправляемого уровня из `contracts`
- uxrd.md Screen 5 (MK-06) со всеми состояниями, KD-3 – KD-6, MC-6, Accessibility, Responsive Behavior (меню модели, кнопка уже 480 px) — reproduce exactly
- `apps/storybook/src/conversation/model-list.stories.tsx` (вариант «В меню», вариант «Список выбора» на узком экране), `model-picker.stories.tsx` (Anatomy, Variants & Sizes, States, Accessibility), `state-badge.stories.tsx` (состояние «Предупреждение») — reproduce exactly
- `docs/adr/ADR-0018-model-id-provider-prefix.md` — провайдер строки берётся из id модели; `ADR-0020-next-intl-client-layer.md` — тексты через каталоги

#### Work Items
- [x] 1. `ModelList` в варианте «в меню»: до восьми строк без закреплённой — радио-пункты меню, с девятой — `Combobox` внутри всплывающего окна с полем поиска и группами по провайдерам; отбор после каждого знака по названию и ID без регистра и без разницы «е» и «ё» — общей функцией сравнения, которая переехала из модуля палитры в `lib` (палитра зовёт её оттуда); недоступная строка показывает текст причины, который дал место; загрузку, ошибку с «Повторить» и «нечего выбрать» место передаёт — covers KD-1, §Contract `ModelList`, AC-18.4, NFR-03
- [x] 2. Подменю «Другие модели» с 20 моделями ведёт клавиши так, как требует DD §Risks (первый риск): ввод в поле отбирает строки, ↑ и ↓ ходят по строкам списка, Esc возвращает фокус на пункт «Другие модели». Исполнитель проверяет это в jsdom временным тестом (подменю открывается с клавиатуры, как в `live-feed-web.int.test.tsx`), временный файл удаляет. Если меню забирает клавиши — строится запасной путь DD §Risks: блок списка не пропускает события клавиш из поля к меню, кроме Esc. Итог проверки и выбранный путь — строкой в Investigation Notes; проверка в браузере повторяет его на настоящих событиях — covers DD §Risks (подменю и `Combobox`)
- [x] 3. Меню: сверху основные модели сотрудника по названию с описанием; ниже пункт «Глубина ›» (только у рассуждающей модели) и пункт «Другие модели ›» с остальными моделями списком `ModelList`; без основных моделей наверху стоит `ModelList` из всех моделей, а пункта «Другие модели» нет. Выключенных моделей в меню нет, кроме модели беседы — она первая с меткой «выключена»; модели с причиной провайдера, квоты или без вызова инструментов недоступны с причиной MC-6; модель беседы без вызова инструментов кнопка показывает «не работает», как модель выключенного провайдера — covers KD-2, C3 «выбор модели и глубины» (абзац под схемой), AC-18.2, AC-18.3, AC-18.7, AC-04.1, AC-04.2
- [x] 4. Кнопка, пункт «Глубина» и отметка в подменю показывают отправляемый уровень — правило отправляемого уровня из `contracts` над хранимым уровнем беседы и уровнями модели; у модели без уровней глубины нет, `off` не показывается никогда. Подменю «Глубина» — уровни модели по возрастанию, пояснение, «рекомендуется» у `recommendedReasoningLevel`, «дороже всего» у последнего уровня при двух и больше. Выбор модели или уровня уходит парой из `choiceFor` (построено частью `runtime`, не перестраивать). Новая беседа до первого сообщения показывает `startModel` с её рекомендуемым уровнем. Отказ сервера оставляет отметку на прежнем пункте и ставит строку ошибки MC-6 внизу той части меню, где был выбор; меню остаётся открытым — covers KD-2, Flow 2, AC-18.1, AC-18.5, AC-09.1, AC-09.3, MK-06 (состояние «Глубины беседы нет у модели»)
- [x] 5. На экране уже 768 px меню — нижний лист, подменю открывается своим листом поверх листа меню, не ниже его, и начинается строкой «назад» с названием пункта — covers KD-2 (последний абзац), DD §Risks (лист подменю), model-picker.stories.tsx Variants & Sizes
- [x] 6. Тексты MC-6 в `en` и `ru` с одинаковыми ключами: слова глубины в женском роде («минимальная» … «максимальная») с ключами `minimal` … `max`, «Глубина», пояснение, метки, «Другие модели», «Найти модель…», причины; ключ `off` среди уровней и прежние названия уровней удалены — covers DD §Part «Constraints» («Тексты»)

#### Proof Obligations
- AC-18.4, NFR-03 (отбор и режим): `unit`, одна таблица рядом с функциями строк и отбора `ModelList`: восемь строк — короткий список, девять — поиск и группы, закреплённая строка не считается; «ё» в запросе находит «е» в названии, запрос по части ID находит строку, регистр не важен; группы по провайдеру из id. Красная, если порог считает закреплённую строку, отбор идёт только по названию или «ё» не сворачивается.
- AC-18.2, AC-18.3, AC-18.7, AC-04.1, AC-04.2 (строки меню): `unit`, строки существующего `apps/web/src/features/chat/model-choice.test.ts` над правилом строк меню: основные сверху по названию, остальные в «Другие модели»; без основных — все сверху и «Других моделей» нет; выключенная модель пропадает, выключенная модель беседы первая; модель без вызова инструментов и с исчерпанной квотой недоступна. Красная, если выключенная модель остаётся в меню или основная попадает в «Другие модели».
- AC-18.5 (подменю «Глубина»): `unit`, строки той же таблицы над правилом пунктов глубины: уровни `high, low` идут `low, high`; «рекомендуется» у `medium`, а без `medium` — у самого низкого; «дороже всего» у последнего, у модели с одним уровнем — нет. Красная, если пункт `off` появляется у рассуждающей модели или метка стоит не на том уровне.
- Отправляемый уровень и `recommendedReasoningLevel` доказаны таблицей `packages/contracts` (часть `runtime`), AC-09.3 — `model-choice.test.ts` (часть `runtime`); не повторять.
- Клавиши подменю, лист, отказ в меню — проверка в браузере (Notes, «Проверка части», пункт 2).

#### Investigation Notes
- Риск DD §Risks (подменю и `Combobox`) проверен временным jsdom-тестом (подменю 20 моделей, открыто с клавиатуры; файл удалён): без защиты меню забирает буквы поля — запасной путь DD построен. Блок `SearchList` в `components/model-list.tsx` не пропускает к меню ни одной клавиши, кроме Esc; с ним ввод отбирает строки, ↑ ↓ ведут `aria-activedescendant` при фокусе в поле, Enter выбирает без закрытия, Esc закрывает подменю и ставит фокус на «More models». Повторить на настоящих событиях в браузере.
- `ModelList` пока только в варианте «в меню» (без пропса варианта и без закреплённой строки в разметке); фаза 2 добавляет вариант «в поле формы». Чистая функция `modelListView` (`components/model-list-view.ts`) уже принимает закреплённую строку: не считает её в пороге и не отбирает поиском. Провайдер строки берётся из id (`modelProvider`, ADR-0018), строка его не несёт.
- Радио-строка меню с отметкой слева (`MenuCheckItem`) переехала из `model-picker.tsx` в `components/model-list.tsx` и получила описание; её зовут меню модели и короткий `ModelList`.
- `foldForMatch` — `lib/fold-for-match.ts`; палитра импортирует его оттуда.
- `StateBadge` получил состояние `warning` (`TriangleAlert`, `--warning`) — «дороже всего» по state-badge.stories.tsx.
- Узкий экран: пока открыто подменю, лист меню скрыт (`max-md:has-data-popup-open:invisible` на `DropdownMenuContent` меню модели), лист подменю начинается строкой «назад» (`BackRow`, видна только уже 768 px) — подменю управляемые (`open` у `DropdownMenuSub`). Общий `dropdown-menu.tsx` не менялся.
- Причины меню: `menuReason` — сначала `unavailableReason`, затем квота, затем отсутствие вызова инструментов; «не работает» на кнопке — любая причина. Тексты провайдера и `model_disabled` — `admin.models.unavailable`, квота и «нет инструментов» — `chat.composer.model`.
- Тексты: `errors.modelChoice.reason.reasoning` приведён к MC-6 («у модели нет такой глубины» / “the model has no such depth”) — прежний текст «модель не умеет рассуждать» с MC-6 расходился; остальные отказы MC-6 совпадали. Тексты списка — `common.modelList`, объявления — `announce.modelsFound` / `modelsNotFound`. Ключи `chat.composer.model.reasoning`, `hint`, `levels.off` удалены.
- Не сделано здесь: проверка в браузере (по плану — у оркестратора после фазы 4).

Files changed: apps/web/src/lib/fold-for-match.ts, apps/web/src/components/model-list.tsx, apps/web/src/components/model-list-view.ts, apps/web/src/components/model-list-view.test.ts, apps/web/src/components/state-badge.tsx, apps/web/src/features/chat/model-choice.ts, apps/web/src/features/chat/model-choice.test.ts, apps/web/src/features/chat/thread/model-picker.tsx, apps/web/src/features/shell/palette/palette-commands.ts, apps/web/src/features/shell/palette/command-palette.tsx, apps/web/src/i18n/translations/{en,ru}/{chat,common,announce,errors}.json

### Phase 2: Поле «Модель» в панели и редакторе, диалог модели и каталог
**Purpose**: все поля выбора модели строятся `ModelList` с причинами места; запись на выключенной модели или модели без инструментов показывает предупреждение; диалог модели правит поля фичи; каталог показывает предел ответа и способности и сохраняет «Основная» и «Включена» на месте.
**Depends on**: Phase 1 — `ModelList`

#### Patterns
- `docs/code-system/patterns/web-api-client.md` — правка новых полей модели через `adminApi` (extended)
- `docs/code-system/patterns/model-capability-flag.md` — отметки модели в диалоге и каталоге
- `docs/code-system/patterns/interface-text.md` — MC-4, MC-5, MC-7

#### Contracts
- DD KD-1 (последний абзац), KD-4, KD-6; C3 «web — поле «Модель» в панели и редакторе» и абзац под ним — implements
- DD §Contract Definitions «`ModelList`» (вариант «в поле формы», закреплённая строка) — reproduce exactly
- DD §Contract Definitions «Как экраны показывают ошибки сервера»: `PATCH /api/admin/models/:id`, 422 `RECORD_REJECTED` и `MODEL_DEFAULT_INVALID` — reproduce exactly
- design-catalogue §Contract Definitions «Для части `web`»: `PATCH /api/admin/models/:id`, `PUT /api/admin/model-defaults`, «Поля модели каталога», `MyModel` — consumes
- uxrd.md Screen 1 MK-05 (с состояниями), Screen 4 MK-04 (с состояниями), Screen 6 MK-07 (таблица мест), KD-6, KD-7, MC-4, MC-5, MC-7, Accessibility («Фокус в каталоге»), Responsive Behavior — reproduce exactly
- `apps/storybook/src/conversation/model-list.stories.tsx` (вариант «В поле формы»), `settings-form.stories.tsx` («Сохранение на месте»), `record-editor.stories.tsx` (баннер), `state-badge.stories.tsx` — reproduce exactly

#### Work Items
- [x] 1. `ModelList` в варианте «в поле формы»: до восьми строк — существующий `Select`, с девятой — окно `Combobox` под кнопкой поля с полем поиска сверху, фокус при открытии в поле поиска, Enter выбирает и закрывает окно; закреплённая строка над списком; сохраняет кнопка формы — covers KD-1, §Contract `ModelList`, DD §Risks (третий риск), AC-19.1
- [x] 2. Правило выбора модели отдаёт причины места по таблице MK-07: в редакторе агента и в модели чата по умолчанию модель без вызова инструментов недоступна с «нет инструментов», в диалоге права она выбирается; в редакторе агента, который читает модели сотрудника, модель с исчерпанной квотой недоступна с «квота исчерпана» (DD KD-1); модель эмбеддингов по умолчанию — только модели эмбеддингов с размерностью в строке; выключенная модель не предлагается, а уже стоящая — первая, выбранная, недоступная, с «выключена» — covers KD-1, KD-6, AC-06.1, AC-06.3, AC-19.2, AC-19.3, AC-04.2
- [x] 3. Четыре поля — «Модель» редактора агента (закреплённая строка «Модель по умолчанию · {название}» у записи без своей модели), «Модель» диалога права, «Модель чата» и «Модель эмбеддингов» по умолчанию (на месте закреплённой строки — прежний пункт «Не выбрано») — строятся `ModelList` и читают модели там же, где сегодня — covers C3 «поле «Модель»», AC-19.1, AC-19.2
- [x] 4. Баннер редактора агента показывает MC-7 для выключенной модели и модели без вызова инструментов с «Заменить на {модель}»; предупреждение моделей по умолчанию называет причину «модель выключена»; такая запись и форма сохраняются без замены модели; отказ сохранения `tools_not_supported` — ошибка формы MC-7 существующими разборами — covers KD-6, AC-04.2, AC-06.2, MK-07
- [x] 5. Диалог модели чата: описание, «Вызывает инструменты» (у новой отмечено), «Видит картинки», «Читает PDF», шесть флажков-таблеток уровней (слово MC-4 и Mono имя уровня), предел ответа с ошибкой MC-4; отметки «Умеет рассуждать» и промежуточного набора уровней за ней нет; создание шлёт список из одной модели, правка — изменённые поля, `null` стирает предел и описание; смена назначения стирает поля чата. Поля и их правила вынесены так, что строку правки окна загрузки (фаза 3) рисуют те же поля — covers KD-4, C3 «загрузка и добавление» (поля диалога), AC-17.1, AC-03.2, MK-04
- [x] 6. Каталог: колонка «Ответ, токенов» после окна, способности в «Назначении» («рассуждает» при хотя бы одном уровне, «видит картинки», «читает PDF», «без инструментов»), переключатели «Основная» (у эмбеддингов «—») и «Включена» на `SavingSwitch` с `PATCH` одного поля; выключение модели по умолчанию сначала спрашивает подтверждение MC-5 своего назначения, «Отмена» оставляет её включённой; отказ возвращает переключатель и пишет причину MC-5 под строкой; после ответа экран перечитывает каталог — covers KD-4, AC-17.2, AC-17.3, MK-05, MC-5

#### Proof Obligations
- AC-06.1, AC-06.3, AC-19.2, AC-19.3, AC-04.2 (что предлагает место): `unit`, строки существующей таблицы `apps/web/src/features/admin/model-providers.test.ts` над правилом выбора модели: модель без инструментов — недоступна в редакторе и в модели чата по умолчанию, доступна в праве; модель с исчерпанной квотой — недоступна в редакторе агента; выключенная — не предлагается; эмбеддинги — только эмбеддинги. Красная, если право не предлагает модель без инструментов, выключенная модель или модель с исчерпанной квотой предлагается.
- AC-17.1, AC-17.3, AC-19.1, баннер, подтверждение и возврат переключателя — проверка в браузере (Notes, «Проверка части», пункт 3) и шаг тестов.

#### Investigation Notes
- `ModelList` получил вариант «в поле формы» (`variant: 'field'`): до восьми строк — `Select` с закреплённой строкой сверху (значение-заглушка `pinned`, id модели всегда со «/»), с девятой — `Combobox` с `Trigger` под полем и полем поиска в окне. Временный jsdom-тест (файл удалён): при открытии мышью и клавиатурой фокус в поле поиска, ввод отбирает, Enter выбирает и закрывает окно, Esc возвращает фокус на поле — третий риск DD закрыт в jsdom, браузер повторяет. После ввода подсвечена первая строка списка, а при закреплённой строке — она (она не отбирается); проверить в браузере, устраивает ли это.
- Правило места — `modelOptions({ place: 'agent' | 'grant' | 'default', selected, … })` и `choiceReason` в `features/admin/model-providers.ts`; меню беседы зовёт тот же `choiceReason` с местом `agent`. Модель провайдера, который не работает, и выключенная модель не предлагаются, кроме выбранной; «нет инструментов» и «квота исчерпана» остаются строкой с причиной. `catalogueReadiness` — выключенная по своему переключателю раньше провайдера. Причины `quota_exhausted` и `tools_not_supported` переименованы и в меню беседы; их тексты — `admin.models.unavailable`, ключи `chat.composer.model.quota` и `noTools` удалены.
- Поля модели и построение тел вынесены в `features/admin/models/model-fields.tsx` (`ChatModelFields`, `ChatPrices`, `EmbeddingPrice`, `NEW_CHAT_FIELDS`, `chatFieldsOf`, `createBodyOf`) на `AdminFormApi<ModelValues>` — фаза 3 строит такой API на строку. Слова уровней в таблетках — `chat.composer.model.levels`. Правка шлёт `name` и изменённые поля чата.
- В диалоге права модель, уже выданная, — недоступная строка с меткой «already given»; поле редактора агента не имеет состояния ошибки чтения (место отдаёт `undefined` до чтения — «загрузка»).
- Переключатели каталога — `SavingSwitch` с `PATCH` одного поля, `reloadAll` после ответа (и после отказа); подтверждение выключения модели по умолчанию — `ConfirmDialog` MC-5.
- Int-спеки поправлены чтением, не запускались: `model-providers-web.int.test.tsx` (тело создания с `toolCalling`/`pdfInput`, колонка «Output, tokens» в `catalogCells`, тексты и имена строк списка в редакторе и в праве). `enterprise-access-admin.int.test.tsx` выбирает модель по началу текста — не ломается.
- Не сделано здесь: проверка в браузере (у оркестратора после фазы 4).

Files changed: apps/web/src/components/model-list.tsx, apps/web/src/components/ui/select.tsx, apps/web/src/features/admin/model-providers.ts, apps/web/src/features/admin/model-providers.test.ts, apps/web/src/features/admin/models/model-fields.tsx, apps/web/src/features/admin/models/model-dialog.tsx, apps/web/src/features/admin/models/catalog-section.tsx, apps/web/src/features/admin/models/model-defaults-form.tsx, apps/web/src/features/admin/grants/grant-dialog.tsx, apps/web/src/features/admin/library/system-record-page.tsx, apps/web/src/features/library/agent-fields.tsx, apps/web/src/features/chat/model-choice.ts, apps/web/src/features/chat/model-choice.test.ts, apps/web/src/features/chat/thread/model-picker.tsx, apps/web/src/lib/form-rules.ts, apps/web/src/lib/form-rules.test.ts, apps/web/src/test/int/model-providers-web.int.test.tsx, apps/web/src/i18n/translations/{en,ru}/{admin,chat,errors}.json

### Phase 3: Окно загрузки моделей у провайдера
**Purpose**: администратор загружает список моделей провайдера, отмечает нужные, проверяет и дописывает строки и добавляет их одним запросом.
**Depends on**: Phase 2 — поля диалога модели и их правила

#### Patterns
- `docs/code-system/patterns/read-on-open.md` — окно читает список при монтировании и на «Повторить» (new block `ProviderModelsDialog`, KD-3)
- `docs/code-system/patterns/web-api-client.md` — загрузка моделей провайдера в `adminApi` (extended)
- `docs/code-system/patterns/pure-decision.md` — перевод ответа ошибки в строку и поле (KD-3)

#### Contracts
- DD KD-3; C3 «web — загрузка и добавление моделей» и абзац под ним; Flow 1; §State Transitions and Invariants (схема и четыре инварианта) — implements
- DD §Contract Definitions «Как экраны показывают ошибки сервера»: `ProviderModelsLoad`, `POST /api/admin/models` — reproduce exactly: варианты `result`, разбор пути `models.<номер>.<поле>`, `MODEL_ID_TAKEN`, прочие ошибки
- design-catalogue §Contract Definitions «Для части `web`»: `GET /api/admin/model-providers/:name/models`, `POST /api/admin/models`, `ProviderModelsLoad`, `ProviderModel` — consumes
- DD §Security Considerations — ничего в `localStorage` и адресе; лог ошибки через `describeApiError` без тел
- uxrd.md Screen 1 MK-01, Screen 2 MK-02, Screen 3 MK-03 (все состояния), KD-1, KD-2, MC-1, MC-2, MC-3, Accessibility («Фокус в окне загрузки», «Фокус после отказа добавления», «Объявления»), Responsive Behavior («Окно загрузки») — reproduce exactly
- `apps/storybook/src/layout/data-table.stories.tsx` (варианты «Строка выбора» и «Строка правки», состояния), `state-badge.stories.tsx` («Предупреждение», «Источник»), `bottom-sheet.stories.tsx` (вариант «Диалог») — reproduce exactly

#### Work Items
- [x] 1. В строке каждого провайдера стоит «Загрузить модели» MC-1 перед «⋯»; пока окно этого провайдера открыто, кнопка показывает загрузку и недоступна; окно открывается на шаге «Выбор» и читает список у сервера при каждом открытии — covers KD-3, MK-01, AC-01.6
- [x] 2. Шаг «Выбор»: состояния загрузки, списка, «Нет совпадений», «Пусто» и Error с «Повторить», который перечитывает список; отбор по названию и ID после каждого знака; модели в порядке ответа; «уже в каталоге» — флажок недоступен и метка; флажок шапки отмечает видимые доступные строки; отметки скрытых строк сохраняются; счётчик и «Далее», недоступное с описанием MC-2, пока ничего не отмечено — covers MK-02, AC-16.1, AC-16.2, Invariant 3
- [x] 3. Шаг «Проверка»: строки — отмеченные модели в порядке шага «Выбор», заполненные тем, что сообщил провайдер, а несообщённые отметки — как у новой модели; ячейки и раскрытая часть — поля диалога модели, а раскрытая часть рисуется, только пока строка раскрыта; метка «нужно заполнить», пока пусто обязательное поле; «Убрать из списка» снимает отметку, последняя убранная строка возвращает на «Выбор»; «Назад» и снова «Далее» не теряют правок — covers KD-2 UXRD, KD-3, MK-03, AC-16.3, Invariant 2, DD §Risks (сотня полей)
- [x] 4. «Добавить»: при пустом обязательном поле — ошибки MC-3, строки раскрыты, фокус в первом таком поле, запроса нет; иначе один `POST /api/admin/models` со всеми строками. Отказ сервера переводится в ошибку строки и поля, метку «уже в каталоге» или ошибку формы MC-3 по DD §Contract Definitions, правки остаются. После 201 окно закрывается, экран перечитывает каталог, провайдеров и модели по умолчанию, уведомление MC-3 называет число и даёт «Выбрать по умолчанию», когда модели по умолчанию нужного назначения нет — covers KD-3, Flow 1, AC-16.4, AC-02.1, AC-04.6, Invariant 1, Invariant 4
- [x] 5. Фокус и объявления окна по UXRD Accessibility; на экране уже 768 px окно — нижний лист «Диалог» с полями строки правки в раскрытой части одной колонкой — covers NFR-04, uxrd.md Accessibility, Responsive Behavior

#### Proof Obligations
- AC-16.4 (перевод отказа): `unit`, одна таблица рядом с окном над функцией перевода ответа ошибки: `VALIDATION_FAILED` с путём `models.2.<поле>` — третья строка и это поле; `MODEL_ID_TAKEN` с `model` — строка этой модели; `MODEL_PROVIDER_INVALID` и незнакомая ошибка — ошибка формы. Красная, если номер строки смещён на единицу или отказ модели теряет строку.
- AC-16.1 – AC-16.3, инварианты, фокус — шаг тестов и проверка в браузере (Notes, «Проверка части», пункт 4).

#### Investigation Notes
- Окно — `features/admin/models/provider-models-dialog.tsx` (`ProviderModelsDialog`), чистые части — `provider-models.ts` (`addRefusalOf`, `reviewErrors`, `needsInput`) с таблицей `provider-models.test.ts`. `VALIDATION_FAILED` разбирается по первому `models.<N>.<путь>: <текст>` из `message` (сервер шлёт пути через «; »); путь, которого строка не рисует (например `reasoningLevels`), — ошибка формы. Отказ поля сервера: ошибка поля текстом сервера (английский, как прочие тексты сервера в панели), строка раскрыта, над таблицей MC-3 «…не заполнено поле…» — тем же текстом, что и проверка на экране.
- Кнопка «Загрузить модели» — новый `inline` у `DataTableAction`: при меню «⋯» такое действие — кнопка `outline` 28 px перед меню с именем «{действие}: {запись}»; `pending` — пока окно этого провайдера открыто. Фокус после закрытия возвращает Base UI на кнопку (явного `finalFocus` нет) — проверить в браузере.
- Таблицы шагов собраны на примитивах `Table` и сетке строк внутри окна, общий `DataTable` вариантов «Строка выбора» и «Строка правки» не получил. Строка правки ниже 768 px — название, метки и `X`, остальные поля (назначение, цены, размерность) уходят в раскрытую часть подписанными полями диалога (`useIsMobile`, чтобы id полей не дублировались).
- Из `model-fields.tsx` теперь общие `setPurpose` (смена назначения, её зовут диалог и строка), `LongContextPrices` (часть `ChatPrices`), `priceText`, `tokensText`; уведомление «Добавлено…» с «Выбрать по умолчанию» — `notifyAdded` из `model-dialog.tsx`, его зовут оба окна.
- Тексты MC-1 – MC-3 — `admin.models.load.*`, ошибки полей «Введите цену» / «Введите размерность» — `errors.admin.field.priceRequired` / `dimensionsRequired`, «Не удалось добавить модели: …» — `errors.failed.add_models` (`failedText`). Объявление «Загружено моделей: {N}» — `announce.modelsLoaded`; «Найдено» объявляет общий `useFoundAnnouncement` списка моделей текстом «Найдено моделей: {N}», а не «Найдено: {N}» MC-2 — одно объявление на оба места. Ошибка запроса (не ответ провайдера) — «Не удалось загрузить модели» `common.modelList`.
- Поток окна (отбор, отметка всех найденных, «Далее» с фокусом на первое пустое поле, проверка с MC-3 и фокусом, «Назад» без потери правок, 409 `MODEL_ID_TAKEN` с меткой и фокусом на «Убрать из списка», убрать строку с фокусом на соседнюю, 201 закрывает и перечитывает) проверен временным jsdom-тестом; файл удалён. Int `model-providers-web.int.test.tsx` прочитан: `providerCells` берёт первые четыре ячейки, кнопки ищутся по имени — новая кнопка ничего не ломает.
- Не сделано здесь: проверка в браузере (у оркестратора после фазы 4), нижний лист на узком экране в jsdom не проверялся.

Files changed: apps/web/src/features/admin/models/provider-models-dialog.tsx, apps/web/src/features/admin/models/provider-models.ts, apps/web/src/features/admin/models/provider-models.test.ts, apps/web/src/features/admin/models/model-fields.tsx, apps/web/src/features/admin/models/model-dialog.tsx, apps/web/src/features/admin/models/model-providers-table.tsx, apps/web/src/features/admin/admin-api.ts, apps/web/src/components/data-table.tsx, apps/web/src/components/model-list.tsx, apps/web/src/i18n/server-text.tsx, apps/web/src/i18n/translations/{en,ru}/{admin,errors,announce}.json

### Phase 4: Рассуждение в ленте по мере генерации
**Purpose**: строка рассуждения черновика появляется до ответа, дописывается частями и сворачивается с первым словом ответа, не теряя текста.

#### Patterns
- `docs/code-system/patterns/feed-widget.md` — черновик ленты и строка рассуждения (extended, KD-5)

#### Contracts
- DD KD-5; C3 «web — рассуждение в ленте» и абзац под ним; Flow 3 — implements
- design-runtime §Contract Definitions «Для части `web`», событие `delta` — consumes: поле `kind`, смещение по виду
- DD §Security Considerations — текст рассуждения не пишется в лог
- uxrd.md Screen 7 MK-08 — reproduce exactly

#### Work Items
- [x] 1. Хранилище живого потока отдаёт слушателям ленты части обоих видов; ограничение «только `text`» части `runtime` удалено — covers C3 «рассуждение» (стор живых данных), Notes «Что заменяется»
- [x] 2. Черновик ленты — пара текстов ответа и рассуждения; правило смещения действует для каждого вида отдельно (0 — свой вид заново, равное длине — дописать, иначе отбросить); правило «история заменяет черновик» сравнивает оба вида — covers KD-5, AC-20.1
- [x] 3. Сообщение черновика ставит часть рассуждения перед частью ответа; строка рассуждения черновика идёт (раскрыта, прижата к низу, подпись мерцает), пока у черновика нет текста ответа; первая часть ответа сворачивает её с текстом; длительность до коммита — по времени первой части рассуждения и первой части ответа, после перечитывания — из истории. Так в ленте главной беседы и в ленте страницы агента — covers KD-5, MK-08, AC-20.1, AC-11.3

#### Proof Obligations
- AC-20.1 (черновик двух видов): `unit`, строки существующей таблицы черновика в `apps/web/src/features/chat/feed/to-feed.test.ts`: рассуждение со смещением 0, затем ответ со смещением 0 — рассуждение на месте; новая часть рассуждения со смещением 0 начинает только рассуждение; часть после пропуска своего вида отброшена; строка «история заменяет черновик», где поменялся только вид рассуждения. Красная, если часть ответа со смещением 0 стирает рассуждение.
- Строка рассуждения идёт, сворачивается и берёт текст из истории — проверка в браузере (Notes, «Проверка части», пункт 5).

#### Investigation Notes
- Черновик — тип `Draft` в `to-feed.ts`: `text`, `reasoning` и время первой части каждого вида (`textAt`, `reasoningAt`, мс). `applyDraftPart` берёт часть с `kind` и `at`; время ставит `FeedStore.applyDelta` (`Date.now()`), слушатели ленты не менялись. `draftAfterRead` сравнивает оба текста по значению.
- Строка рассуждения черновика «идёт» по правилу `reasonsInDraft` в `thread.aui.tsx`: сообщение `draft` без части `text`. Длительность до коммита — `timing` части рассуждения (`startedAt` = первая часть рассуждения, `completedAt` = первая часть ответа, только если она пришла позже); после перечитывания история длительности не несёт, строка показывает «Рассуждения» без секунд, как и раньше.
- Новая часть рассуждения со смещением 0 текст ответа не трогает (KD-5): если следующий вызов модели начнёт рассуждать до перечитывания, строка будет свёрнута, пока не придёт история.
- Тест таблицы `to-feed.test.ts`: строки смещения по видам и таблица «история заменяет черновик» (поменялось только рассуждение — черновик остаётся). Int `agent-platform-web.int.test.tsx` шлёт только `kind: 'text'` — верен без правок.
- Не сделано здесь: проверка в браузере (у оркестратора, Notes «Проверка части», пункт 5).

Files changed: apps/web/src/lib/live/live-store.ts, apps/web/src/features/chat/feed/to-feed.ts, apps/web/src/features/chat/feed/to-feed.test.ts, apps/web/src/features/chat/feed/feed-store.ts, apps/web/src/features/chat/thread/thread.aui.tsx, apps/web/src/features/agents/agent-feed-provider.tsx

## Notes

**Что заменяется** (промежуточные куски частей `catalogue` и `runtime`; удалить, а не держать рядом):
- Фаза 1: в `features/chat/thread/model-picker.tsx` список уровней из всех значений `ReasoningLevelSchema` с пунктом `off`, прежние названия уровней (`chat.composer.model.levels`, мужской род) и показ хранимого уровня как есть; новая беседа показывает `startModel` с `off`. `menuRows` в `features/chat/model-choice.ts` заменяется правилом строк меню. `choiceFor` остаётся как есть (runtime, фаза 1).
- Фаза 2: в `features/admin/models/model-dialog.tsx` `STANDARD_REASONING_LEVELS`, флажок `CapabilityMark mark="reasoning"` и ветка уровней в `updateBodyOf`; поле `reasoning` в `ModelValues` (`lib/form-rules.ts`); ключи `admin.models.dialog.reasoning` и `reasoningHint` в обоих каталогах.
- Фаза 4: в `lib/live/live-store.ts` ветка `delta` пропускает только `kind: 'text'`.

**Факты для исполнителя** (на 2026-12-05):
- Уже построено частью `catalogue`: тексты отказа выбора модели (`errors.modelChoice.reason.*`, `access-texts.ts`), ошибка формы `tools_not_supported` (`lib/admin-errors.ts`, `library-errors.ts`), тексты сбоя MC-8 (`errors.replyFailure.*`, `failureReason.*`), `providerNotStarting.model_disabled`. Сверить с UXRD и не дублировать; текста баннера «не умеет вызывать инструменты — агент не запустится» ещё нет.
- `MyModel` несёт `reasoningLevels`, `toolCalling`, `description`, `main`; выключенная модель приходит с `unavailableReason: 'model_disabled'`. `isWorking` в `model-choice.ts` смотрит только `unavailableReason` и `exhausted`.
- `foldForMatch` — `features/shell/palette/palette-commands.ts`, потребители — `palette-commands.ts` и `command-palette.tsx`; тестов, импортирующих его, нет.
- Подменю на Base UI уже стоит в меню истории бесед (пункт «Notifications»); в jsdom подменю открывается с клавиатуры (`live-feed-web.int.test.tsx`, функция `levels`).
- `Combobox` из `@base-ui/react/combobox` стоит в `agent-fields.tsx` (поле записей) и в `plugins/plugin-dialogs.tsx` — образцы частей `Root`/`Input`/`Popup`/`List`/`Item`.
- Правило выбора модели `modelOptions` — `features/admin/model-providers.ts`; потребители — `agent-fields.tsx` (`chatOptions`, `ModelField`, `ModelBanner`), `grants/grant-dialog.tsx`, `models/model-defaults-form.tsx` (`warningOf`). Его причина сегодня — `ModelUnavailableReason`; «нет инструментов» и «квота исчерпана» в этот перечень не входят.
- `SavingSwitch` (`components/saving-switch.tsx`) уже умеет `confirmOff`; образец — строка провайдера в `model-providers-table.tsx`. `reloadAll` — `models-screen.tsx`.
- Черновик: `applyDraftPart`, `draftAfterRead`, `draftMessage`, `toFeed(view, draft, optimistic)` — `features/chat/feed/to-feed.ts`; `draft` и `applyDelta` — `feed-store.ts`; слушатели частей — `shell/shell-services.ts` и `agents/agent-feed-provider.tsx`. Строка рассуждения истории рисуется в `thread.aui.tsx` (`group-reasoning`: `ReasoningRoot streaming`, `ReasoningTrigger active duration`).
- Веб-тесты шлют события через `src/test/live-source.ts`, `emit` типизирован по `LiveEvent`.
- Ключи i18n типизированы (`src/i18n/next-intl.d.ts`): удалённый ключ ломает typecheck там, где его читают; `i18n.test.tsx` сверяет каталоги `en` и `ru`.

**Что ломается в существующих спеках** (правит фаза, которая ломает; остальное — `rg` по `apps/web/src` на удалённые и переименованные имена, включая `src/test/**`):
- Фаза 1: `features/chat/model-choice.test.ts` (строки `menuRows`). Int: меню модели беседы не открывает ни один int-файл (`rg "Conversation model" src/test` — пусто).
- Фаза 2: `lib/form-rules.test.ts` (литералы `ModelValues` с `reasoning:`), `features/admin/model-providers.test.ts` (вход `modelOptions`). Int: `src/test/int/model-providers-web.int.test.tsx` — INT-3 (тела диалога модели, около строк 730–760), INT-4 (`combobox` «Model» и его `option`: при восьми строках и меньше поле остаётся `Select`, проверить чтением); `enterprise-access-admin.int.test.tsx` около строки 1814 (поле «Model» диалога права); литералы моделей каталога в `src/test/fixtures.ts`.
- Фаза 3: `model-providers-web.int.test.tsx` — строки провайдеров с новой кнопкой (поиски кнопок по роли без имени); MSW-обработчик по умолчанию новому маршруту не нужен — его читает только открытое окно.
- Фаза 4: `features/chat/feed/to-feed.test.ts` (таблицы `applyDraftPart` и `draftAfterRead`, строка около 1058); вызовы `toFeed` с черновиком в `features/chat/cards/run-code.test.tsx`, `feed/to-feed.window.test.ts`, `features/schedules/chat-scheduling.test.tsx`; `src/test/int/agent-platform-web.int.test.tsx` — три `emit('delta', …)` с `kind: 'text'` остаются верными, проверить чтением.

**Проверка части (оркестратор, после фазы 4).**
1. По одной команде: `pnpm --filter web lint`, `pnpm --filter web typecheck`, `pnpm knip`. Int локально не запускаются, их гоняет CI на PR; сказать об этом один раз.
2. Skill `browser-check`, меню модели беседы. Нужно ≥20 разрешённых сотруднику разработки моделей чата, часть основных, одна без вызова инструментов, одна с уровнями: модели — через окно загрузки (пункт 4) или `POST /api/admin/models` списком (`curl` с `Origin`), права — диалогом права; после проверки права и модели убрать. Проверить: ввод в поле «Другие модели» отбирает строки, ↑ ↓ ходят по списку, Esc возвращает фокус на «Другие модели» (если меню забирает клавиши — запасной путь DD §Risks, вернуть в фазу 1); при 360 px лист подменю встаёт не ниже листа меню и начинается строкой «назад»; «Глубина» — уровни модели, метки, отправляемый уровень на кнопке у беседы на `off`; отказ выбора — строка MC-6.
3. Поле «Модель» редактора агента при ≥9 моделях: фокус при открытии в поле поиска, Enter выбирает и закрывает окно (DD §Risks, третий риск); баннер MC-7 у агента на модели без инструментов; диалог модели с уровнями; переключатели каталога, подтверждение у модели по умолчанию.
4. Окно загрузки у провайдера `anthropic` (запрос списка бесплатный): отбор, «уже в каталоге», шаг «Проверка» с ценами, пустое поле блокирует «Добавить», добавление двух моделей, уведомление, фокус по UXRD.
5. **Только оркестратор, платно (Anthropic).** Одно сообщение беседы на модели с уровнями на `low`: строка рассуждения появляется до ответа, дописывается, сворачивается с первым словом ответа, после перезагрузки страницы — полный текст. Оценка — один короткий вызов Haiku, меньше $0.05; фактическую стоимость назвать.
6. Три ширины, обе темы.

**Входы для тестов** (после проверки владельцем, в лимитах `integration-e2e-testing` на часть, MSW, без платных вызовов; правила unit-таблиц не повторяются):
- AC-16.1 – AC-16.4: окно загрузки целиком — отметка, «уже в каталоге» не отмечается, пустая цена блокирует запрос, 409 `MODEL_ID_TAKEN` ставит метку строке и сохраняет правки, 201 закрывает окно и перечитывает каталог.
- AC-18.1, AC-18.5, Flow 2: меню беседы — основные сверху, подменю «Глубина» шлёт `PUT` с выбранным уровнем, 409 оставляет отметку и показывает строку ошибки.
- AC-17.3: переключатель «Включена» у модели по умолчанию спрашивает подтверждение; отказ `PATCH` возвращает переключатель с причиной.
- AC-20.1: через `live-source` — части рассуждения, затем части ответа; строка рассуждения не теряет текст, после перечитывания несёт текст истории.
