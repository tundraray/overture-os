import { isDeepStrictEqual } from 'node:util';
import { Injectable } from '@nestjs/common';

import { rememberSecret } from '@overture-os/common';
import type {
  SelfLearningSettings,
  UpdateSelfLearningSettingsBody,
  VectorStoreBody,
  VectorStoreSettings,
  VectorStoreView,
} from '@overture-os/contracts';

import {
  settingsResponse,
  SettingsService,
  type StoredSettings,
} from '../settings/settings.service';

const SELF_LEARNING_SETTINGS = 'self_learning_settings';
const VECTOR_STORE_SETTINGS = 'vector_store_settings';

/**
 * The stored vector store after a save: Postgres changes only the choice, Qdrant takes the address of the body and
 * keeps the saved key unless the body names a new one or `null`.
 */
function mergedVectorStore(
  stored: VectorStoreSettings,
  body: VectorStoreBody,
): VectorStoreSettings {
  if (body.store === 'postgres') {
    return { store: 'postgres', qdrant: stored.qdrant };
  }

  const { url, apiKey } = body.qdrant;
  return {
    store: 'qdrant',
    qdrant: {
      url,
      apiKey: apiKey === undefined ? (stored.qdrant?.apiKey ?? null) : apiKey,
    },
  };
}

/** The vector store for the admin: whether a key is set and its last four characters, never its value. */
function vectorStoreView({
  store,
  qdrant,
}: VectorStoreSettings): VectorStoreView {
  return {
    store,
    qdrant:
      qdrant === null
        ? null
        : {
            url: qdrant.url,
            apiKeySet: qdrant.apiKey !== null,
            apiKeyLast4: qdrant.apiKey?.slice(-4) ?? null,
          },
  };
}

/**
 * The self-learning settings of the admin panel: the key `self_learning_settings` and the vector store of memory
 * search, the key `vector_store_settings`, read and saved by one form. The Qdrant key is write-only: no answer
 * carries its value, and every value read or accepted goes to the secret memory of the process at once.
 */
@Injectable()
export class SelfLearningSettingsService {
  constructor(private readonly settings: SettingsService) {}

  /** GET /api/admin/self-learning/settings. */
  async get(): Promise<SelfLearningSettings> {
    return this.response(
      await this.settings.read(SELF_LEARNING_SETTINGS),
      await this.storedVectorStore(),
    );
  }

  /**
   * PUT /api/admin/self-learning/settings: the body is already checked by its schema. The vector store is written
   * first and only when the save changes it, the self-learning settings on every save; each write carries its own
   * `admin_change`.
   */
  async update(
    actorId: string,
    { vectorStore: body, ...selfLearning }: UpdateSelfLearningSettingsBody,
  ): Promise<SelfLearningSettings> {
    if (body.store === 'qdrant' && typeof body.qdrant.apiKey === 'string') {
      rememberSecret(body.qdrant.apiKey);
    }

    const stored = await this.storedVectorStore();
    const vectorStore = mergedVectorStore(stored, body);
    if (!isDeepStrictEqual(vectorStore, stored)) {
      await this.settings.write(VECTOR_STORE_SETTINGS, vectorStore, actorId);
    }

    const { after } = await this.settings.write(
      SELF_LEARNING_SETTINGS,
      selfLearning,
      actorId,
    );

    return this.response(after, vectorStore);
  }

  private async storedVectorStore(): Promise<VectorStoreSettings> {
    const { value } = await this.settings.read(VECTOR_STORE_SETTINGS);
    const key = value.qdrant?.apiKey;
    if (typeof key === 'string') rememberSecret(key);

    return value;
  }

  private async response(
    stored: StoredSettings<typeof SELF_LEARNING_SETTINGS>,
    vectorStore: VectorStoreSettings,
  ): Promise<SelfLearningSettings> {
    const state = await this.settings.read('nightly_review_state');
    return {
      ...settingsResponse(stored),
      lastReviewStartedAt: state.value.lastStartedAt,
      vectorStore: vectorStoreView(vectorStore),
    };
  }
}
