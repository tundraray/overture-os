'use client';

import { useId, useState } from 'react';
import { BrainIcon, ChevronDownIcon } from 'lucide-react';
import { useTranslations } from 'use-intl';
import {
  ModelReasoningLevelSchema,
  type CliChoice,
  type CliModel,
} from '@overture-os/contracts';
import { Button } from './button';
import { MenuCheckItem } from './model-list';
import { BackRow, focusCheckedLevel, MODEL_BUTTON } from './model-picker';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './dropdown-menu';

/** The menu's value of "as the program is set": no model and no level has an empty id. */
const AS_SET = '';

/** The level's name; a level the product does not know is shown as the program calls it. */
function useLevelName(): (level: string) => string {
  const t = useTranslations('chat.composer.model.levels');
  return (level) => {
    const known = ModelReasoningLevelSchema.safeParse(level);
    return known.success ? t(known.data) : level;
  };
}

/**
 * The model and level of a conversation with a CLI: the program's own settings first, then the models it reported, in
 * one list. Without models only the settings can be chosen.
 */
export function CliModelMenu({
  cli,
  models,
  value,
  onChoose,
}: {
  /** The CLI's name. */
  cli: string;
  models: readonly CliModel[];
  value: CliChoice;
  onChoose: (choice: CliChoice) => void;
}) {
  const t = useTranslations('chat.composer.model');
  const tCli = useTranslations('chat.cli.model');
  const levelName = useLevelName();
  const [depthOpen, setDepthOpen] = useState(false);
  const hintId = useId();
  const asSet = tCli('asSet', { cli });
  const chosen = models.find((model) => model.id === value.model);
  const name = value.model === null ? asSet : (chosen?.name ?? value.model);
  const level = value.effort === null ? null : levelName(value.effort);
  const efforts = chosen?.efforts ?? [];

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) setDepthOpen(false);
      }}
    >
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            aria-label={t('name', {
              model: name,
              level: level ?? 'none',
              down: 'no',
            })}
            className={MODEL_BUTTON}
          />
        }
      >
        <span className="max-w-40 truncate @max-[30rem]:max-w-24">{name}</span>
        {level !== null && (
          <span className="inline-flex items-center gap-1">
            <span aria-hidden className="@max-[30rem]:hidden">
              ·
            </span>
            <BrainIcon className="size-3.5" aria-hidden />
            <span className="@max-[30rem]:hidden">{level}</span>
          </span>
        )}
        <ChevronDownIcon className="size-3" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="end"
        // Below 768 px the submenu takes the sheet's place.
        className="w-80 max-w-[calc(100vw-2rem)] max-md:has-data-popup-open:invisible"
        aria-describedby={hintId}
      >
        <DropdownMenuRadioGroup
          value={value.model ?? AS_SET}
          onValueChange={(model: string) =>
            // Each model has levels of its own.
            onChoose({ model: model === AS_SET ? null : model, effort: null })
          }
        >
          <MenuCheckItem
            value={AS_SET}
            disabled={false}
            pending={false}
            name={asSet}
          />
          {models.map((model) => (
            <MenuCheckItem
              key={model.id}
              value={model.id}
              disabled={false}
              pending={false}
              name={model.name}
            />
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        {efforts.length > 0 && (
          <>
            <DropdownMenuSub open={depthOpen} onOpenChange={setDepthOpen}>
              <DropdownMenuSubTrigger
                aria-label={t('depthItem', { depth: level ?? asSet })}
              >
                <span className="flex-1">{t('depth')}</span>
                <span className="max-w-40 truncate text-caption text-muted-foreground">
                  {level ?? asSet}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent
                ref={focusCheckedLevel}
                className="w-72"
                aria-label={t('depth')}
              >
                <BackRow
                  title={t('depth')}
                  onBack={() => setDepthOpen(false)}
                />
                <DropdownMenuRadioGroup
                  value={value.effort ?? AS_SET}
                  onValueChange={(effort: string) =>
                    onChoose({
                      model: value.model,
                      effort: effort === AS_SET ? null : effort,
                    })
                  }
                >
                  {[AS_SET, ...efforts].map((effort) => (
                    <MenuCheckItem
                      key={effort}
                      value={effort}
                      disabled={false}
                      pending={false}
                      name={effort === AS_SET ? asSet : levelName(effort)}
                    />
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
          </>
        )}
        <p
          id={hintId}
          className="px-2 py-[0.3125rem] text-caption text-muted-foreground"
        >
          {models.length > 0 && `${tCli('payer', { cli })} `}
          {tCli('next')}
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
