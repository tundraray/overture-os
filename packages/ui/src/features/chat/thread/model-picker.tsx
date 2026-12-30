'use client';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import { type SeedTarget, isBusy, models } from '@overture-os/client';
import { ChatModelMenu, MODEL_PICKER_SKELETON } from '../../../model-picker';
import { modelChoiceFailureText } from '../../../send-refusal';
import { useFeed, useFeedSelector } from '../feed/feed-context';
import { useShellServices } from '../../../lib/shell/shell-services';
import { useIsUnstarted } from './use-is-unstarted';
import { pickerPlace } from '../model-choice';
import { useResource } from '../../../use-resource';
import { useReadErrors } from '../../../read-errors';
/**
 * TC-01: the conversation's model and reasoning level in the composer's action row, and the menu that changes them
 * (turn-context KD-1, model-picker.md). A started conversation shows only what its view says and saves each choice at
 * once through the feed store; a new one holds the choice in `composerSeed` until its first message takes it. A
 * started conversation's button stands only where the user writes, its skeleton only while the view is unread
 * (trainer-continue KD-4).
 */
export function ModelPicker(props: MenuProps) {
  const place = useFeedSelector(pickerPlace, pickerPlace(null));
  const fresh = useIsUnstarted(props.target);
  if (!fresh && place !== 'button')
    return place === 'skeleton' ? MODEL_PICKER_SKELETON : null;
  return <ModelMenu {...props} fresh={fresh} />;
}

/** The menu opens from its button, or from outside — «Choose another model» of the quota line (EL-05) — when held there. */
type MenuProps = {
  target: SeedTarget;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

function ModelMenu({
  target,
  fresh,
  open: heldOpen,
  onOpenChange,
}: MenuProps & { fresh: boolean }) {
  const tErrors = useTranslations('errors');
  const feed = useFeed();
  const { composerSeed } = useShellServices();
  const chat = useFeedSelector(
    (state) => (state.view?.kind === 'thread' ? state.view.chat : null),
    null,
  );
  const running = useFeedSelector((state) => isBusy(state.view), false);
  // The variant «Trainer's conversation» (trainer-continue KD-4): the root of a training tree.
  const trainer = useFeedSelector(
    (state) =>
      state.view?.kind === 'thread' && state.view.training?.isRoot === true,
    false,
  );
  const seeded = useStore(
    composerSeed,
    (state) => state.choices.get(target) ?? null,
  );
  // read-on-open: read when the composer appears and again on each opening of the menu (KD-1).
  const list = useResource(models, 'access-models', 'chat', useReadErrors());
  return (
    <ChatModelMenu
      list={list}
      fresh={fresh}
      value={
        fresh
          ? seeded
          : chat && { model: chat.model, reasoning: chat.reasoning }
      }
      running={running}
      trainer={trainer}
      open={heldOpen}
      onOpenChange={onOpenChange}
      onChoose={(choice) => {
        if (fresh) composerSeed.choose(target, choice);
        else return feed?.chooseModel(choice);
      }}
      failureText={(error) => modelChoiceFailureText(tErrors, error)}
    />
  );
}
