'use client';

import { useAuiState } from '@assistant-ui/react';
import { useEffect, useState, type FC, type ReactNode } from 'react';
import { useFormatter, useTranslations } from 'use-intl';
import { useStore } from 'zustand';

import {
  cliNameOf,
  isActionChip,
  isCliChip,
  isNewChatTarget,
  isRecordChip,
  type Pill,
  type SeedChip,
  type SeedTarget,
} from '@overture-os/client';

import { useLogger } from '../../../app-platform';
import { Chip } from '../../../chip';
import { CLI_ICON, TEST_RUN_ICON } from '../../../composer-records';
import { focusShellTarget } from '../../../focus';
import {
  useBesideTab,
  useComposerFocusTarget,
} from '../../../lib/shell/beside-tab';
import { selectMainItem } from '../../../lib/shell/main-thread';
import { useThreadTaken } from '../../../lib/shell/main-view-state';
import { useShellServices } from '../../../lib/shell/shell-services';
import { FieldPill, mentionKey } from '../../../mention-pill';
import { RecordLabel } from '../../library/record-label';
import {
  CliBlocked,
  CliFolder,
  CliPicker,
  CliStart,
  useCliBlocked,
} from '../cli/cli-composer';
import { useCli } from '../cli/use-cli';

import { useAgentMention } from './agent-mention';
import { ComposerActions } from './composer-actions';
import { NO_FILES } from './composer-field';
import {
  ComposerFileLines,
  ComposerFileRow,
  useAttachFiles,
} from './composer-file-row';
import { Composer, NO_PILLS } from './composer.aui';
import { ConversationMeter } from './conversation-meter';
import { ModelPicker } from './model-picker';
import {
  isSent,
  MaterialPill,
  useMaterialNote,
  useOpenMaterial,
} from './open-material';
import { PlanToggle, usePlanMode } from './plan-toggle';
import { QuotaLine } from './quota-line';

const NO_CHIPS: readonly SeedChip[] = [];

/**
 * The row's right group and the quota line of a conversation's field (EL-04, EL-05): the conversation's numbers before
 * the model picker, and the quota line whose «Choose another model» opens that picker's menu.
 */
function useModelNodes(target: SeedTarget): {
  picker: ReactNode;
  quota: ReactNode;
} {
  const [menuOpen, setMenuOpen] = useState(false);
  return {
    picker: (
      <>
        <ConversationMeter target={target} />
        <ModelPicker
          target={target}
          open={menuOpen}
          onOpenChange={setMenuOpen}
        />
      </>
    ),
    quota: (
      <QuotaLine target={target} onChooseModel={() => setMenuOpen(true)} />
    ),
  };
}

/** Chips already announced (MC-19): a remounted composer, or the chip following a new conversation, stays quiet. */
const announcedChips = new WeakSet<SeedChip>();

/**
 * custom-agents KD-5, CH-01: the composer of a conversation takes its target's template text once and
 * shows its chips until an accepted send or «✕»; a new chip is announced (MC-19), and a record that stands alone
 * puts its hint in the field (MC-20). Focus is put in the field by whoever put the seed (`useInChat`).
 */
export const SeededComposer: FC<{
  sendBlocked: boolean;
  placeholder: string;
  target: SeedTarget;
}> = ({ sendBlocked, placeholder, target }) => {
  const t = useTranslations('chat');
  const format = useFormatter();
  const { composerSeed, announcer, status, currentUser, panel } =
    useShellServices();
  const newThreadFailure = useStore(status, ({ newThreadSendFailure }) =>
    newThreadSendFailure?.target === target ? newThreadSendFailure : null,
  );
  const chips = useStore(
    composerSeed,
    (state) => state.chips.get(target) ?? NO_CHIPS,
  );
  const files = useStore(
    composerSeed,
    (state) => state.files.get(target) ?? NO_FILES,
  );
  const pills = useStore(
    composerSeed,
    (state) => state.pills.get(target) ?? NO_PILLS,
  );
  const cliChip = chips.find(isCliChip);
  const feedCli = useCli().executor;
  // The CLI the message goes to: the one a new chat starts with, or the conversation's own.
  const executor = cliChip?.cli ?? feedCli;
  const blocked = useCliBlocked(cliChip?.cli);
  const openMaterial = useOpenMaterial(target);
  const material = executor === null ? openMaterial : null;
  const materialNote = useMaterialNote(material);
  const action = chips.find(isActionChip) ?? null;
  const records = chips.filter(isRecordChip);
  const onlyRecord = records.length === 1 ? records[0] : undefined;
  const capUsd = useStore(
    currentUser,
    (state) => state.user?.trainingCapUsd ?? null,
  );
  const attach = useAttachFiles(target);
  const mention = useAgentMention(target, executor !== null);
  const focusTarget = useComposerFocusTarget();
  const logger = useLogger();
  // The target follows the URL at once, the runtime's field follows it later: on a reload or a switch the field still
  // shown is the placeholder's or the previous conversation's. Only the target's own field is saved and restored. The
  // beside conversation's tab mounts its runtime and field anew for each conversation: its field is always its own.
  const beside = useBesideTab() !== null;
  const ownsField = useAuiState((s) => {
    const item = selectMainItem(s);
    if (item?.remoteId !== undefined) return item.remoteId === target;
    // While a page's first message creates its conversation, the runtime keeps that field for the new chat opened next.
    return isNewChatTarget(target);
  });
  const threadTaken = useThreadTaken(target);
  const model = useModelNodes(target);
  // turn-context KD-2: the action chip's message goes to the trainer, so plan mode does not apply to it.
  const plan = usePlanMode(target) && action === null;
  useEffect(() => {
    const { announce } = announcer.getState();
    for (const chip of chips) {
      if (announcedChips.has(chip) || composerSeed.isSavedChip(chip)) continue;
      announcedChips.add(chip);
      if (isActionChip(chip)) announce('announce.testRunInComposer');
      else
        announce('announce.chipInComposer', {
          kind: isCliChip(chip) ? 'agent' : chip.kind,
          name: chip.name,
        });
    }
  }, [announcer, chips, composerSeed]);

  const removeChip = (chip: SeedChip): void => {
    composerSeed.removeChip(target, chip);
    // The live region must not keep announcing a chip that is gone.
    announcer.setState({ queue: [] });
    focusShellTarget(focusTarget, logger);
  };
  const removePill = (pill: Pill): void => {
    composerSeed.removePill(target, pill.ref);
    focusShellTarget(focusTarget, logger);
  };
  const dismissMaterial = (): void => {
    panel.dismissMaterial();
    focusShellTarget(focusTarget, logger);
  };
  // MN-02: Backspace in the empty field removes the last pill, and the last chip once no pill is left.
  const lastPill = pills.at(-1);
  const lastChip = chips.at(-1);
  const removeLast =
    lastPill === undefined
      ? isSent(material)
        ? dismissMaterial
        : lastChip === undefined
          ? undefined
          : () => removeChip(lastChip)
      : () => removePill(lastPill);

  return (
    <Composer
      sendBlocked={
        sendBlocked ||
        blocked !== null ||
        (!beside && (!ownsField || threadTaken))
      }
      placeholder={
        action === null
          ? plan
            ? t('composer.plan.placeholder')
            : onlyRecord === undefined
              ? cliChip === undefined
                ? placeholder
                : t('chipPlaceholder', { kind: 'agent', name: cliChip.name })
              : t('chipPlaceholder', {
                  kind: onlyRecord.kind,
                  name: onlyRecord.name,
                })
          : t(
              isNewChatTarget(target)
                ? 'composer.testRun.placeholderNew'
                : 'composer.testRun.placeholderThread',
            )
      }
      newThreadFailure={newThreadFailure}
      textTarget={target}
      savedTarget={beside || ownsField ? target : undefined}
      actions={
        <>
          <ComposerActions target={target} cli={executor !== null} />
          {action === null && executor === null && (
            <PlanToggle target={target} />
          )}
        </>
      }
      picker={
        executor === null ? (
          model.picker
        ) : (
          <CliPicker executor={executor} target={target} />
        )
      }
      mention={mention}
      chip={
        chips.length === 0 && pills.length === 0 && !isSent(material) ? null : (
          <>
            {action !== null && (
              <Chip
                icon={TEST_RUN_ICON}
                name={t('composer.testRun.name')}
                onRemove={() => removeChip(action)}
              />
            )}
            {cliChip !== undefined && (
              <Chip
                icon={CLI_ICON}
                name={cliNameOf(cliChip.cli)}
                onRemove={() => removeChip(cliChip)}
              />
            )}
            {records.map((record) => (
              <RecordLabel
                key={record.id}
                chip={record}
                variant="chip"
                onRemove={() => removeChip(record)}
              />
            ))}
            <MaterialPill
              material={material}
              onRemove={() => focusShellTarget(focusTarget, logger)}
            />
            {pills.map((pill) => (
              <FieldPill
                key={mentionKey(pill.ref)}
                pill={pill}
                onRemove={() => removePill(pill)}
              />
            ))}
          </>
        )
      }
      onEmptyBackspace={removeLast}
      materialNote={materialNote}
      note={
        action === null || capUsd === null
          ? undefined
          : t('composer.testRun.note', { cap: format.number(capUsd, 'usd') })
      }
      below={
        executor === null ? (
          model.quota
        ) : cliChip === undefined ? (
          <CliFolder target={target} />
        ) : (
          <>
            {blocked !== null && (
              <CliBlocked chip={cliChip} unavailable={blocked} />
            )}
            <CliStart executor={executor} target={target} />
          </>
        )
      }
      files={files}
      fileRow={
        <ComposerFileRow target={target} files={files} className="order-2" />
      }
      fileLines={<ComposerFileLines target={target} files={files} />}
      onAttach={attach}
    />
  );
};

/**
 * The composer of a trainer's conversation (trainer-continue KD-2, TN-01): the message goes to the trainer with its
 * files, as in the main chat — tiles, «+» with «Attach files», paste and drop — and the model picker; without a chip,
 * plan mode or the `@` list.
 */
export const TrainerComposer: FC<{
  sendBlocked: boolean;
  placeholder: string;
  target: SeedTarget;
}> = ({ sendBlocked, placeholder, target }) => {
  const { composerSeed } = useShellServices();
  const files = useStore(
    composerSeed,
    (state) => state.files.get(target) ?? NO_FILES,
  );
  const attach = useAttachFiles(target);
  const model = useModelNodes(target);
  return (
    <Composer
      sendBlocked={sendBlocked}
      placeholder={placeholder}
      chip={null}
      actions={<ComposerActions target={target} cli={false} />}
      picker={model.picker}
      below={model.quota}
      files={files}
      fileRow={
        <ComposerFileRow target={target} files={files} className="order-2" />
      }
      fileLines={<ComposerFileLines target={target} files={files} />}
      onAttach={attach}
    />
  );
};
