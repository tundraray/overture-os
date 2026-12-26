# UXRD: Space — экраны

| Дата | PRD |
|---|---|
| 2026-12-26 | [prd.md](./prd.md) |

Space собирает всё, что агенты сделали для сотрудника во всех беседах, и то, что ему открыли коллеги. Каждый документ, файл и картинка открывается на своей странице, где его читают, правят, обсуждают и показывают другим. Термины — элемент, владелец, получатель, уровень доступа, цитата — объясняет [space PRD, Terms](./prd.md#terms).

| Экран | Файл |
|---|---|
| Раздел Space; строка об элементах в диалоге удаления беседы | [uxrd-space.md](./uxrd-space.md) |
| Страница документа, файла и картинки; комментарии, «Поделиться», удаление | [uxrd-item.md](./uxrd-item.md) |
| Страница приложения | [app-builder UXRD](../app-builder/uxrd.md), AB-04 |
| Правка документа, предложение агента, версии | [document-coediting UXRD](../document-coediting/uxrd.md) |

## Flow between screens

```mermaid
---
title: "Space · переходы между экранами"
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
---
flowchart TD
    rail(["▶ Space в полосе"])
    chat(["▶ карточка документа"])
    link(["▶ ссылка коллеги"])
    space["Space<br/>«Мои» и «Shared with me»"]
    tab["вкладка документа<br/>в беседе"]
    app["страница приложения"]
    item["страница документа,<br/>файла, картинки"]
    conv["беседа"]
    rail --> space
    link --> item
    chat --> tab
    space --> app
    space --> item
    tab -->|"Открыть на странице"| item
    item -->|"В беседу, у владельца"| conv
    classDef entry fill:#ffffff,stroke:#1f2937,stroke-width:1.5px,color:#1a1a1a
    classDef changed fill:#fde8e8,stroke:#dc2626,stroke-width:2px,color:#1a1a1a
    classDef new fill:#e6f4ea,stroke:#16a34a,stroke-width:2px,color:#1a1a1a
    classDef unchanged fill:#eef1f5,stroke:#4b5563,stroke-width:1.5px,color:#1a1a1a
    class rail,chat,link entry
    class space,item new
    class tab,app changed
    class conv unchanged
```

## Update History

| Version | Date | Change |
|---------|------|--------|
| 1.0 | 2026-12-26 | Первая версия |
| 1.1 | 2026-12-26 | Страница приложения на схеме отмечена изменённой |
