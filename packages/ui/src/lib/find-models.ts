import {
  byProvider,
  providerTitle,
  type MenuProvider,
  type ModelMenu,
} from '@overture-os/client';

import { foldForMatch } from './fold-for-match';

/** The models the menu's search finds, by provider: the query is in the name, the id or the provider's title. */
export function findModels(
  { broken, recommended, providers }: ModelMenu,
  query: string,
): MenuProvider[] {
  const folded = foldForMatch(query.trim());

  const all =
    providers.length === 0
      ? recommended
      : providers.flatMap((provider) => provider.models);

  return byProvider(
    (broken === null ? all : [...all, broken]).filter(({ model }) =>
      [model.name, model.model, providerTitle(model.model)].some((text) =>
        foldForMatch(text).includes(folded),
      ),
    ),
  );
}
