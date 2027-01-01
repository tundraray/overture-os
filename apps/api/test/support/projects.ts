import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';

import { NotepadDocuments } from '@overture-os/agents';
import {
  ItemAudienceSchema,
  ProjectSchema,
  type ItemAudience,
  type ItemAudienceBody,
  type Project,
} from '@overture-os/contracts';
import { Db } from '@overture-os/db';

import { expectBody, type ChatApi } from './api';

/** Projects and the documents of their conversations, as the tests make them. */

/** `POST /projects`, 201: the user of `api` owns the project. */
export function createProject(api: ChatApi, name: string): Promise<Project> {
  return expectBody(api.raw('post', '/projects', { name }), 201, ProjectSchema);
}

/** `PUT /projects/:id/shares`, 200: the project is open to these holders and nobody else. */
export function openProjectTo(
  owner: ChatApi,
  projectId: string,
  holders: Partial<ItemAudienceBody>,
): Promise<ItemAudience> {
  return expectBody(
    owner.raw('put', `/projects/${projectId}/shares`, {
      everyone: null,
      roles: [],
      users: [],
      ...holders,
    }),
    200,
    ItemAudienceSchema,
  );
}

/** Writes a document as the agent `agentId` does; its number. */
export async function agentDocument(
  app: INestApplication<App>,
  agentId: string,
  title: string,
  text = 'First text.',
): Promise<string> {
  const { id } = await app.get(Db).transaction(() =>
    app.get(NotepadDocuments).create({
      conversationId: agentId,
      title,
      description: `About ${title}`,
      report: false,
      text,
      authorId: agentId,
    }),
  );

  return String(id);
}
