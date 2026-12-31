# Тренер-оптимизатор агентов — Design Document — training-web

**Status:** На утверждении · **Date:** 2026-12-14 · **PRD:** [prd.md](./prd.md) · **UXRD:** [uxrd.md](./uxrd.md) · **Depends on:** [design-training.md#contract-definitions](./design-training.md#contract-definitions), [design-components.md#contract-definitions](./design-components.md#contract-definitions)

## Snapshot

**Overview.** Часть строит экраны тренера-оптимизатора поверх экранов self-learning. «Обучить» открывает окно с необязательной целью, вкладка «Обучение» показывает итог раунда и список попыток, а окно включения называет непройденную проверку и новые скиллы попытки. Всё, что вкладка говорит словами, — строки итога, метки попыток, «чем не лучше», экономию — веб выводит одной чистой функцией из `TrainingView`, где сервер уже отдал итог каждой попытки и её место среди рекомендаций. Одни и те же «баллы ответа» показывают оценку задачи в попытке и теста на вкладке «Проверка». Форма скрипта получает поля схем входа и результата, форма настроек самообучения — четыре поля.

- **Не меняется**: беседа обучения, её низ и «Повторить» (TN-01, TN-02); открытие, ширина и перечитывание вкладки (TR-02, TN-04); ход раунда — строки пула в том виде, в каком их пишет сервер; вкладки повторов и запусков; маршруты и права.
- **Главный риск**: строки итога и меток зависят от значений вида, которые добавили части `training` и `components` ([Contract Definitions](#contract-definitions)).
- **Открытые вопросы**: нет.

### Key Decisions

#### KD-1: Строки итога, метки и «чем не лучше» веб выводит одной чистой функцией по `TrainingView`; экономию стоимости считает `costSaving` из `contracts`

Сервер отдаёт у каждой оценённой попытки итог `AttemptOutcome` и место `standing`, а окупаемость — числом `payback`. Какие строки MC-3 и MC-6 из этого следуют, решает одна функция веба ([pure-decision.md](../../code-system/patterns/pure-decision.md)): основная попытка итога (UXRD KD-3), строки рекомендаций с причинами и строки недостающих рекомендаций, «Лучшая пока», метка и строка проверки каждой попытки, отметка о малом числе оценённых задач, «Попыток: {k} из {n}» с причиной по `roundEnd`. Её зовут вкладка и последняя карточка обучения в ленте, поэтому они не расходятся. Экономию стоимости решённой задачи считает `costSaving` из `contracts`: долю, на которую решённая задача у попытки дешевле, чем у основы. `null` значит, что экономия не определена, например когда одна из сторон ничего не решила.

Тексты с сервера нарушили бы правило веба «код вне React не строит текст» и не знали бы языка сотрудника. Поля экономии в `TrainingView` хранили бы производное от `AttemptOutcome` вторым фактом, а своя формула в вебе стала бы второй копией правила.

#### KD-2: Средний блок вкладки — список блоков попытки; что раскрыто, держит вкладка по номеру попытки

`TrainingTab` вместо показа последней попытки ставит `h2` «Попытки» и по блоку [попытки обучения](../../../apps/storybook/src/training/training-attempt.stories.tsx) на каждый элемент `TrainingView.attempts`, по номеру. Раскрытие — состояние вкладки «номер попытки → выбор сотрудника»; пока сотрудник не выбирал, действует правило спецификации: идущая попытка открыта, у законченного раунда открыта попытка основной кнопки. Так выбор переживает перечитывание вида ([read-on-open.md](../../code-system/patterns/read-on-open.md)), а умолчание само меняется, когда раунд кончается. Блок сравнения `Comparison` удаляется: задачи и цифры теперь в блоке своей попытки.

Состояние внутри блока зафиксировало бы умолчание в момент первого показа: попытка, открытая, пока шла, осталась бы открытой и после итога, хотя основной стала другая.

#### KD-3: Одни «баллы ответа» для задачи попытки и теста проверки

Компонент [баллов ответа](../../../apps/storybook/src/training/answer-scores.stories.tsx) строится один, с вариантами «Пара» и «Один ответ». Оценку он берёт из `Assessment`: `assessed` — качество, критические ошибки, причина и таблица баллов в порядке `QualityDimension`; `no_result` — «Нет результата» с качеством 0; `not_assessed` — причина по `cause`; `null` — «ждёт оценки». В тесте проверки (OP-07) метку «прошёл», «не прошёл» или «не проверен» даёт `verdict` слота, который записал код (FR-16), а качество и баллы — `assessment` того же слота; голая строка вердикта уходит. В паре метку «решена» или «не решена» даёт `solved` пары вида, веб порог не применяет.

#### KD-4: Изменения попытки и исправления прогона — один блок `VersionChanges` по части 8 попытки обучения

`VersionChanges` уже общий у вкладки «Обучение» и вкладки «Проверка». Он становится частью 8 «Изменения» [попытки обучения](../../../apps/storybook/src/training/training-attempt.stories.tsx): инструкции блоками «Было» и «Стало» один под другим, добавленные и убранные сабагенты по имени, процедуры, скрипты вариантом «Изменение» [скрипта агента](../../../apps/storybook/src/library/agent-script.stories.tsx) и скиллы. Скиллы веб сравнивает с `base.skills` по `recordId`: есть только в основе — «убран»; в версии с `draft` `null` — «подключён»; `new` — «новый»; `version` — «новая версия»; у двух последних «Показать текст» раскрывает текст скилла чтением [скилла в библиотеке](../../../apps/storybook/src/library/skill-record.stories.tsx), которое уже строит `DefinitionView`. Строка «Почему» с текстом изменений уходит: в попытке объяснение — гипотеза (часть 7), а исправление прогона показывает только изменения (create-and-test UXRD, CT-04). Строки моделей и серверов агента и каждого сабагента берутся из `model` и `servers` текстов версии. У скилла с `draft` `version` блок «Было» строится по `baseContent`, «Стало» — по `content`; при `baseContent` `null` показывается только «Стало».

#### KD-5: Окно старта — диалог блока «Самообучение» с полем цели; `useStartTraining` шлёт цель

«Обучить» в `TrainingBlock` открывает окно OP-01 по образцу окна скиллов на карточке агента: диалог, поле, ошибка формы, «Отмена» и основное действие. Старт шлёт `{ language, goal? }`: `language` — язык страницы, `goal` — цель с обрезанным текстом; пустую цель он не шлёт (AC-23.1). Отказ показывается ошибкой формы в окне текстом `describeLibraryError` (MC-11), цель остаётся, а блок перечитывает `TrainingState`, как сейчас. Строка «Потратит не больше …» берёт потолок из `TrainingState.capUsd`, а число попыток — из `TrainingState.attemptLimit`.

Форма панели `AdminForm` не подходит: её отказы называет каталог панели `describeAdminError`, а коды обучения знает `describeLibraryError`.

#### KD-6: Окно включения — `ConfirmDialog` с узлом под текстом; отказ закреплённого скилла называет `describeLibraryError`

Окно OP-05 — общий `ConfirmDialog`, который получает необязательное содержимое под текстом: предупреждение о непройденной проверке и строку о новых скиллах. Ожидание ответа, отказ в окне и запрет закрыть окно посреди запроса остаются одной логикой окна подтверждения, поэтому своего окна у попытки нет. `describeLibraryError` для включения узнаёт 409 `TRAINING_SKILL_UNAVAILABLE` и называет скилл из поля `skill` с причиной по `reason`. После успеха — уведомление MC-10, перечитывание вида и фокус на заголовке включённой попытки; так же вкладка «Проверка» после включения ставит фокус на вкладку.

#### KD-7: Схемы скрипта — два поля Mono со списком полей в JSON; проверяет их `ScriptSchema` до запроса

Схема скрипта — списки полей `inputFields` и `outputFields` той же формы, что поля процедуры ([design-components.md](./design-components.md#contract-definitions), KD-6). Форма скрипта получает два поля Mono, как поле кода: «Схема входа» с пустым списком у нового скрипта и необязательная «Схема результата», пустая — `null`. Перед запросом форма разбирает JSON и проверяет скрипт `ScriptSchema`; ошибка встаёт под полем своей схемы, запрос не уходит. На карточке строка «Вход» перечисляет имена полей входа или «нет полей», «Результат» — имена полей результата, когда схема есть, а «Показать схемы и код» раскрывает оба списка и код блоками кода.

Редактор строк «имя, тип, описание» — новый компонент без спецификации: правки полей в вебе нет нигде, процедуры только читаются. JSON Schema, которую называет UXRD, не совпадает с контрактом.

## Part

Часть покрывает FR-23 – FR-29 и показывает окупаемость FR-13 (AC-25.2) и подсказку редактора скилла OP-10.

- **Prerequisite ADRs**: [ADR-0020](../../adr/ADR-0020-next-intl-client-layer.md) (тексты интерфейса), [ADR-0025](../../adr/ADR-0025-settings-key-table.md) (настройки в базе и панели), [ADR-0026](../../adr/ADR-0026-agent-version-pins-skill-versions.md) (скиллы версии парами).

**Constraints**

- Веб берёт контракты как они лежат в `@overture-os/contracts`; своих полей и копий схем веб не заводит.
- Временные правки, которыми части `training` и `components` собрали веб (только последняя попытка, форма скрипта без схем), заменяются экранами этой части; их код уходит в той же фазе.
- Тексты, которые описывают вкладку «Обучение» и карточку обучения в [self-learning design-training-web.md](../self-learning/design-training-web.md), [trainer-continue design-web.md](../trainer-continue/design-web.md) и [create-and-test design-chat-web.md](../create-and-test/design-chat-web.md), приведены к этому состоянию в том же изменении.

## Building-block Inventory

Follows the [code system](../../code-system/README.md).

| Building block | Pattern | Status | Note |
|---|---|---|---|
| Вкладка «Обучение» `TrainingTab` | [read-on-open.md](../../code-system/patterns/read-on-open.md) | extended | цель, итог раунда, список попыток (KD-2) |
| Сводка раунда — функция веба по `TrainingView` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | new | искали в `run-tab.tsx` и `training-card.tsx`: там только «первая рекомендованная»; заменяет её (KD-1) |
| `costSaving` | [pure-decision.md](../../code-system/patterns/pure-decision.md) | extended | экономия стоимости решённой задачи; лежит в `contracts` со своим тестом (KD-1) |
| Блок попытки | [training-attempt.stories.tsx](../../../apps/storybook/src/training/training-attempt.stories.tsx) | new | искали в `training-comparison.tsx` и `test-run-rounds.tsx`: строка на задачу без гипотезы, метки и действия; `Comparison` удаляется (KD-2) |
| Баллы ответа | [answer-scores.stories.tsx](../../../apps/storybook/src/training/answer-scores.stories.tsx) | new | искали строку теста с `StateBadge` в `test-run-rounds.tsx`: только вердикт и причина (KD-3) |
| `VersionChanges` | [training-attempt.stories.tsx](../../../apps/storybook/src/training/training-attempt.stories.tsx), часть 8 | extended | скиллы, сабагенты, без «Почему» (KD-4) |
| Окно старта, `useStartTraining` | — | extended | цель в теле старта (KD-5) |
| `ConfirmDialog` | — | extended | содержимое под текстом (KD-6) |
| `describeLibraryError` | [web-api-client.md](../../code-system/patterns/web-api-client.md) | extended | `TRAINING_SKILL_UNAVAILABLE` (KD-6) |
| Скрипт: карточка, форма, изменение | [agent-script.stories.tsx](../../../apps/storybook/src/library/agent-script.stories.tsx) | extended | схемы входа и результата (KD-7) |
| Форма настроек самообучения | [keyed-settings.md](../../code-system/patterns/keyed-settings.md) | extended | четыре поля с правилами в `form-rules` |
| Карточка обучения и строка итога в ленте | [feed-widget.md](../../code-system/patterns/feed-widget.md) | extended | строка итога MC-5 |

## Acceptance Criteria

### FR-23: Цель на старте

- Цель из одних пробелов не уходит на сервер, и обучение идёт без цели (DC-1).
- Отказ старта оставляет окно открытым с введённой целью и ошибкой формы (DC-2).

### FR-24: Ход раунда на экране

- Перечитывание вида по событиям беседы не меняет, какие попытки сотрудник раскрыл или свернул (DC-3).

### FR-26: Решение начавшего

- «Сделать активной» шлёт номер версии своей попытки; отказ 409 `TRAINING_SKILL_UNAVAILABLE` оставляет окно открытым и называет скилл (DC-4).
- После включения фокус стоит на заголовке включённой попытки, а кнопок включения на вкладке нет (DC-5).

### FR-27: Настройки в панели

- Число прошлых задач меньше 3, попыток вне 1–5, порог или снижение вне 0–4 — ошибка поля без запроса; порог и снижение принимают запятую и точку (DC-6).

### FR-28: Оценка теста в панели прогона

- Метка теста — `verdict` слота как есть; веб «прошёл» не пересчитывает (DC-7).

### FR-29: Схемы скрипта в редакторах

- Неразбираемый JSON или список полей не по контракту — ошибка под полем этой схемы без запроса; введённое остаётся (DC-8).

## Design

### Architecture (C1–C4)

Контейнеры и связи не меняются: веб зовёт API через пересылку `/api` и получает живые события из `/api/events`, поэтому C1 и C2 не нарисованы. Меняется устройство веба — три C3 ниже.

#### C3 · Components: web — старт обучения

```mermaid
---
title: "C3 · Components — web: старт обучения"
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
    @keyframes lit_towc1{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_towc1{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ сотрудник жмёт «Обучить»"])
    subgraph web["web"]
        block["1 · TrainingBlock<br/>блок «Самообучение»"]
        dialog["2 · окно старта<br/>цель"]
        client["3 · libraryApi<br/>старт обучения"]
    end
    api(["api"])
    entry --> block
    block e1@-->|"открыть окно"| dialog
    dialog e2@-->|"цель"| client
    client e3@-->|"POST training"| api
    api e4@-->|"trainingId"| client
    client e5@-->|"беседа обучения"| dialog
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_towc1 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_towc1 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_towc1 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_towc1 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_towc1 6s linear 4.8s infinite
    class entry entry
    class block,client changed
    class dialog new
    class api unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    class e5 r5
```

После старта окно закрывается, и сотрудник переходит в беседу обучения тем же путём, что сейчас (SL-01). Блок «Самообучение» на карточке агента остаётся прежним, кроме того, что «Обучить» открывает окно.

#### C3 · Components: web — вкладка «Обучение»

```mermaid
---
title: "C3 · Components — web: вкладка «Обучение»"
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
    @keyframes litr_towc2{0%,12.85%{stroke:#1d4ed8;stroke-width:6px}14.28%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Ход и итог» или событие беседы"])
    subgraph web["web"]
        tab["1 · TrainingTab<br/>цель, итог, попытки"]
        client["2 · libraryApi<br/>вид обучения"]
        summary["3 · сводка раунда<br/>строки, метки, основная"]
        attempt["4 · блок попытки<br/>голова и подробности"]
        scores["5 · баллы ответа<br/>задачи попытки"]
        changes["VersionChanges<br/>изменения версии"]
    end
    api(["api"])
    entry --> tab
    tab e1@-->|"прочитать вид"| client
    client e2@-->|"GET training"| api
    api e3@-->|"TrainingView"| client
    client e4@-->|"вид"| tab
    tab e5@-->|"вид"| summary
    summary e6@-->|"строки попытки"| attempt
    attempt e7@-->|"пары"| scores
    attempt -.-> changes
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef r1 stroke:#9ec1f7,stroke-width:2px,animation:litr_towc2 8.4s linear 0s infinite
    classDef r2 stroke:#9ec1f7,stroke-width:2px,animation:litr_towc2 8.4s linear 1.2s infinite
    classDef r3 stroke:#9ec1f7,stroke-width:2px,animation:litr_towc2 8.4s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_towc2 8.4s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_towc2 8.4s linear 4.8s infinite
    classDef r6 stroke:#9ec1f7,stroke-width:2px,animation:litr_towc2 8.4s linear 6s infinite
    classDef r7 stroke:#9ec1f7,stroke-width:2px,animation:litr_towc2 8.4s linear 7.2s infinite
    class entry entry
    class tab,changes changed
    class summary,attempt,scores new
    class client,api unchanged
    class e1 r1
    class e2 r2
    class e3 r3
    class e4 r4
    class e5 r5
    class e6 r6
    class e7 r7
```

Вкладка показывает OP-02 – OP-04 из одного `TrainingView`. Строку «Цель: …» даёт `goal`. Итог вкладки и строку последней карточки обучения в ленте (MC-5) строит сводка раунда (KD-1); ход раунда — прежний `PoolProgress` по `pool`. Попытка без итога при статусе `running` — вариант «Идёт», при другом статусе — «Не оценена» с причиной по статусу, `cappedAt` и `failureReason`. Строка проверки непрошедшей попытки называет задачу первой критической ошибки по позиции пары, а «мало оценённых задач» читает `outcome.assessed` и `outcome.tasks`. Повтор задачи открывает вкладку сабагента повтора по `replay.conversationId` (AC-25.3).

Прежние карточки обучения и строка итога тренера в ленте берут итог из `notice` с `trainingRound`; строку MC-5 по нему строит та же сводка, а номера попыток, номер основы и причину конца раунда она берёт из `attempt`, `baseVersion` и `roundEnd` в `TrainingRound`.

#### C3 · Components: web — схемы скрипта

```mermaid
---
title: "C3 · Components — web: схемы скрипта"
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
    @keyframes lit_towc3{0%,18%{stroke:#991b1b;stroke-width:6px}20%,100%{stroke:#f4a5a5;stroke-width:2px}}
    @keyframes litr_towc3{0%,18%{stroke:#1d4ed8;stroke-width:6px}20%,100%{stroke:#9ec1f7;stroke-width:2px}}
---
flowchart TB
    entry(["▶ «Сохранить скрипт» или «Готово»"])
    subgraph web["web"]
        form["1 · форма скрипта<br/>схемы входа и результата"]
        host["2 · скрипты карточки<br/>или редактора скилла"]
        client["3 · libraryApi<br/>сохранение записи"]
        view["4 · скрипт на карточке<br/>«Вход», «Результат»"]
    end
    api(["api"])
    entry --> form
    form e1@-->|"скрипт по ScriptSchema"| host
    host e2@-->|"скрипты записи"| client
    client e3@-->|"PUT library"| api
    api e4@-->|"запись"| client
    client e5@-->|"сохранённый скрипт"| view
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    classDef w1 stroke:#f4a5a5,stroke-width:2px,animation:lit_towc3 6s linear 0s infinite
    classDef w2 stroke:#f4a5a5,stroke-width:2px,animation:lit_towc3 6s linear 1.2s infinite
    classDef w3 stroke:#f4a5a5,stroke-width:2px,animation:lit_towc3 6s linear 2.4s infinite
    classDef r4 stroke:#9ec1f7,stroke-width:2px,animation:litr_towc3 6s linear 3.6s infinite
    classDef r5 stroke:#9ec1f7,stroke-width:2px,animation:litr_towc3 6s linear 4.8s infinite
    class entry entry
    class form,view changed
    class host,client unchanged
    class api unchanged
    class e1 w1
    class e2 w2
    class e3 w3
    class e4 r4
    class e5 r5
```

Путь сохранения скрипта — прежний: на карточке агента `PUT` записи со всеми скриптами, в редакторе скилла форма меняет несохранённую форму скилла, а версию создаёт его сохранение ([self-learning design-training-web.md](../self-learning/design-training-web.md), KD-5). На карточке форма проверяет схему `ScriptSchema` до отправки, поэтому неверная схема на сервер не уходит; любой отказ сервера показывается общим текстом `describeLibraryError`. В редакторе скилла ту же проверку делает «Готово», поэтому неверная схема до сохранения скилла не доходит.

Форма настроек самообучения (OP-09) получает четыре поля `AdminTextField` под потолком расхода и отправляет их вместе с прежними тремя; правила полей — в правиле формы самообучения `form-rules`. Подсказка редактора сохранённого скилла (OP-10) получает вторую фразу MC-15 — только текст каталога.

### Runtime Flows

#### Flow 1: старт обучения с целью

**Starts when:** сотрудник с правом жмёт «Начать обучение» в окне старта, for AC-23.1, AC-23.2, DC-1, DC-2

```mermaid
---
title: "Flow 1 · старт обучения с целью"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_towf1{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_towf1{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_towf1 12s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_towf1 12s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_towf1 12s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_towf1 12s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_towf1 12s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:lit_towf1 12s linear 6s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:lit_towf1 12s linear 7.2s infinite}
    .messageLine0[data-id='i9'],.messageLine1[data-id='i9']{animation:litr_towf1 12s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:litr_towf1 12s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:litr_towf1 12s linear 10.8s infinite}
---
sequenceDiagram
    actor Emp as сотрудник
    box Overture OS
    participant Web as web
    participant Api as api
    end
    Emp->>Web: «Обучить»
    Web-->>Emp: окно старта, фокус в поле «Цель»
    Emp->>Web: цель и «Начать обучение»
    Web->>Api: POST training с goal или без неё
    alt обучение началось
    Api-->>Web: 201 trainingId
    Web-->>Emp: окно закрыто, беседа обучения
    else отказ
    Api-->>Web: 409 или 403 с кодом
    Web->>Api: GET training
    Api-->>Web: TrainingState
    Web-->>Emp: ошибка формы в окне, цель на месте
    end
```

Цель хранит сервер в строке обучения; веб её не запоминает. Пустая цель не попадает в тело (DC-1).

#### Flow 2: включение попытки

**Starts when:** начавший жмёт «Сделать активной попытку {k}» в итоге или «Сделать активной» в голове попытки, for AC-26.1, AC-26.2, AC-22.1, AC-22.2, DC-4, DC-5

```mermaid
---
title: "Flow 2 · включение попытки"
config:
  theme: base
  look: classic
  themeVariables:
    primaryColor: "#eef1f5"
    primaryBorderColor: "#4b5563"
    primaryTextColor: "#1a1a1a"
    lineColor: "#6b7280"
  themeCSS: |
    @keyframes lit_towf2{0%,9%{stroke:#991b1b;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    @keyframes litr_towf2{0%,9%{stroke:#1d4ed8;stroke-width:6px}10%,100%{stroke:#37474f;stroke-width:2px}}
    .messageLine0[data-id='i0'],.messageLine1[data-id='i0']{animation:lit_towf2 12s linear 0s infinite}
    .messageLine0[data-id='i1'],.messageLine1[data-id='i1']{animation:lit_towf2 12s linear 1.2s infinite}
    .messageLine0[data-id='i2'],.messageLine1[data-id='i2']{animation:lit_towf2 12s linear 2.4s infinite}
    .messageLine0[data-id='i3'],.messageLine1[data-id='i3']{animation:lit_towf2 12s linear 3.6s infinite}
    .messageLine0[data-id='i5'],.messageLine1[data-id='i5']{animation:lit_towf2 12s linear 4.8s infinite}
    .messageLine0[data-id='i6'],.messageLine1[data-id='i6']{animation:litr_towf2 12s linear 6s infinite}
    .messageLine0[data-id='i7'],.messageLine1[data-id='i7']{animation:litr_towf2 12s linear 7.2s infinite}
    .messageLine0[data-id='i8'],.messageLine1[data-id='i8']{animation:litr_towf2 12s linear 8.4s infinite}
    .messageLine0[data-id='i10'],.messageLine1[data-id='i10']{animation:lit_towf2 12s linear 9.6s infinite}
    .messageLine0[data-id='i11'],.messageLine1[data-id='i11']{animation:lit_towf2 12s linear 10.8s infinite}
---
sequenceDiagram
    actor Emp as начавший
    box Overture OS
    participant Web as web
    participant Api as api
    end
    Emp->>Web: «Сделать активной» у попытки k
    Web-->>Emp: окно включения, проверка и новые скиллы
    Emp->>Web: «Сделать активной»
    Web->>Api: POST activate с version попытки
    alt включено
    Api-->>Web: 200 version
    Web->>Api: GET training
    Api-->>Web: TrainingView
    Web-->>Emp: уведомление MC-10, «Активна с …», фокус на заголовке попытки
    else отказ
    Api-->>Web: 409 с кодом и причиной
    Web-->>Emp: ошибка формы в окне с причиной
    end
```

Отказ — `TRAINING_SKILL_UNAVAILABLE`, `TRAINING_NOT_ACTIVATABLE` или `TRAINING_BASE_CHANGED`; после него окно остаётся открытым, вкладка тоже перечитывает вид, а активная версия на экране прежняя. Фокус встаёт на заголовок включённой попытки, когда перечитанный вид убрал кнопки (DC-5).

### Contract Definitions

Часть не предлагает контрактов другим частям. Она потребляет как есть [design-training.md](./design-training.md#contract-definitions) — старт с `goal`, `TrainingState.attemptLimit`, `TrainingView` с `attemptLimit`, `openAttempt`, `model` и `servers` в текстах версии и сабагента, `threshold` и `drop` в `AttemptOutcome` и `solved` в паре, `TrainingRound` в `notice` с `attempt`, `baseVersion` и `roundEnd`, включение по `{ version }` с его 409, `TestRunView.tests[].rounds[].assessment`, `hypothesis` раундов прогона, четыре поля настроек — и [design-components.md](./design-components.md#contract-definitions) — скиллы версии с `draft` и `baseContent` у `version`, `content.skills` парами в `RecordDetail` и id записей в телах сохранения, `inputFields` и `outputFields` скрипта, 409 `TRAINING_SKILL_UNAVAILABLE`.

**Компоненты, которые ставят другие экраны**

- **`VersionChanges`** — вход: тексты основы и тексты версии в форме `TrainingView.base`. Показывает часть 8 попытки обучения; ставят его блок попытки и «Что меняет исправление {n}» вкладки «Проверка». Событий наружу нет.
- **Баллы ответа** — вход: вариант («Пара» или «Один ответ»), номер задачи для доступных имён и ответы — название, `Assessment` или `null`, метка итога, запуск (`agentId`, подпись, имя) или `null`; подпись запуска открывает вкладку сабагента. Ставят блок попытки и строка теста вкладки «Проверка». Событий наружу нет.

**Как ошибки доходят до сотрудника**

- Старт: отказ — ошибка формы в окне старта текстом `describeLibraryError` (MC-11), затем перечитывание `TrainingState`.
- Включение: `TRAINING_SKILL_UNAVAILABLE` — «Не удалось включить: {причина}» (MC-10) с именем скилла и причиной по `reason`; `TRAINING_NOT_ACTIVATABLE` и `TRAINING_BASE_CHANGED` — прежние причины; всё — в окне включения.
- Сохранение скрипта на карточке: ошибка неверной схемы встаёт под полем схемы до запроса (MC-14); любой отказ сервера — общий текст `describeLibraryError` в ошибке формы.
- Настройки: 400 с причиной — ошибка поля или формы AS-01 (MC-13).
- Чтение вида: 404 — «Не найдено», прочее — ошибка с «Повторить», как сейчас (TR-02).

### State Transitions and Invariants

Состояния блока попытки и баллов ответа — в их спецификациях; веб выбирает состояние по `outcome`, `standing`, `canActivate`, `activatedAt` и статусу обучения, своего поля состояния не держит.

**Invariants**

1. Основная кнопка итога одна — у попытки по UXRD KD-3 — и стоит, только пока ни у одной попытки вида нет `activatedAt`.
2. «Сделать активной» в голове есть только у попытки с `canActivate`, кроме попытки основной кнопки.
3. Метку «лучшая …» попытка получает только из `standing` вида `recommended`, словами её `as`.
4. Перечитывание вида не меняет выбора сотрудника «раскрыта или свёрнута».
5. Итог теста проверки — `verdict` слота; веб его не пересчитывает.

## Security Considerations

- **Authentication & Authorization**: новых входов нет; вкладку и включение по-прежнему открывает только начавший, права проверяет сервер на каждом маршруте.
- **Input Validation**: цель — длина по `TRAINING_GOAL_MAX` в поле; схемы скрипта и настройки проверяются схемами контракта до запроса, окончательно — на сервере.
- **Sensitive Data Handling**: в лог веба идут код и путь отказа, без цели, текстов скиллов, кода и схем скриптов ([logging.md](../../code-system/patterns/logging.md)).

## Risks and Mitigation

- **Автор пишет список полей схемы с ошибкой** — вероятность средняя. Форма называет причину под полем и ничего не отправляет; формат тот же, что видит автор в раскрытии на карточке.
- **Существующий интеграционный тест вкладки читает прежний блок сравнения** — он ломается при удалении `Comparison`. Тест переписывается в той же фазе на список попыток.
- **Три чтения `TrainingView` на событие беседы** — вкладка, последняя карточка и низ беседы ([trainer-continue design-web.md](../trainer-continue/design-web.md), Risks). Принято ради простоты, как и раньше.

## Open Questions

Нет.

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-14 | Первая версия: окно старта с целью, итог раунда и попытки на вкладке «Обучение» по одной функции сводки, окно включения с проверкой и скиллами, баллы ответа в обучении и проверке, изменения версии со скиллами, схемы скрипта списками полей, четыре настройки, строка карточки обучения |
| 1.2 | 2026-12-14 | Схему скрипта проверяет форма до отправки; отказ сервера по полю схемы не ставит ошибку под полем, любой отказ сервера показывается общим текстом `describeLibraryError` |
| 1.1 | 2026-12-14 | Открытых вопросов нет: недостающие значения добавили части `training` (`attemptLimit`, `openAttempt`, `model` и `servers`, `threshold` и `drop`, `solved`, `attempt`, `baseVersion`, `roundEnd`) и `components` (`baseContent`); строки итога, меток, моделей, серверов и блок «Было» строятся по ним |
| 1.3 | 2026-12-24 | Старт шлёт язык страницы `language` вместе с целью (окно старта) |
| 1.4 | 2026-12-24 | По коду: экономию стоимости считает `costSaving` из `contracts`; экономии токенов и ускорения нет (KD-1, Building-block Inventory) |
| 1.5 | 2026-12-26 | По коду: повторы и запуски открываются вкладками сабагентов в правой панели |
| 1.6 | 2026-12-31 | По коду: ответ включения версии |
