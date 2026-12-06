import { Inject, Injectable } from '@nestjs/common';
import { LOGGER, type Logger } from '@overture-os/common';
import type { Section } from '@overture-os/contracts';
import { ConversationSectionsRepository, Db } from '@overture-os/db';
import { isUuid } from '../../common/is-uuid';
import { sectionOrder } from './section-order';
import { httpError } from '../../common/api-error';

/**
 * The employee's sections of his conversation list (history-organisation design-server.md, KD-2, «Разделы»;
 * owner-ordered-list.md): create, rename, delete and reorder. Each goes by the employee of the session, so a missing,
 * another's and a malformed id answer the same 404 `SECTION_NOT_FOUND`. No live event is sent (KD-4); the log
 * carries ids and counts, never a name.
 */
@Injectable()
export class SectionsService {
  private readonly logger: Logger;

  constructor(
    private readonly db: Db,
    @Inject(ConversationSectionsRepository)
    private readonly sections: ConversationSectionsRepository,
    @Inject(LOGGER) logger: Logger,
  ) {
    this.logger = logger.child({ service: 'chat.sections' });
  }

  /** A new section, last in the employee's order. */
  async create(ownerId: string, name: string): Promise<Section> {
    const section = await this.sections.create(ownerId, name);
    this.logger.info('section created', { ownerId, sectionId: section.id });
    return section;
  }

  async rename(
    sectionId: string,
    ownerId: string,
    name: string,
  ): Promise<Section> {
    const section = isUuid(sectionId)
      ? await this.sections.rename(sectionId, ownerId, name)
      : undefined;
    if (section === undefined) throw httpError('SECTION_NOT_FOUND');
    this.logger.info('section renamed', { ownerId, sectionId });
    return section;
  }

  /** Deletes the section; its conversations, archived ones included, go to the dates groups by the key. */
  async remove(sectionId: string, ownerId: string): Promise<void> {
    const deleted =
      isUuid(sectionId) && (await this.sections.delete(sectionId, ownerId));
    if (!deleted) throw httpError('SECTION_NOT_FOUND');
    this.logger.info('section deleted', { ownerId, sectionId });
  }

  /**
   * Rewrites the positions of every section of the employee in one transaction: the listed first in the sent order,
   * the rest after them in their former order; another's and unknown ids are skipped (DC-3).
   */
  async reorder(ownerId: string, sectionIds: readonly string[]): Promise<void> {
    const order = await this.db.transaction(async () => {
      const current = await this.sections.list(ownerId);
      const next = sectionOrder(
        current.map((section) => section.id),
        sectionIds,
      );
      await this.sections.writeOrder(ownerId, next);
      return next;
    });
    this.logger.info('sections reordered', {
      ownerId,
      sections: order.length,
      requested: sectionIds.length,
    });
  }
}
