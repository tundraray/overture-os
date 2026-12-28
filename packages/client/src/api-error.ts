import { z } from 'zod';
import {
  AnswersInvalidErrorSchema,
  ApiErrorSchema,
  ExportTooLargeErrorSchema,
  FileTooLargeErrorSchema,
  ImportFileTooLargeErrorSchema,
  TestRunRunningErrorSchema,
} from '@overture-os/contracts';

const ErrorModelSchema = z.object({ model: z.string().nullable() });
const SizeRefusalSchema = z.union([
  FileTooLargeErrorSchema,
  ExportTooLargeErrorSchema,
  ImportFileTooLargeErrorSchema,
]);

/** Fields both clients read from an HTTP error response. */
export function apiErrorFields(data: unknown) {
  const parsed = ApiErrorSchema.safeParse(data);
  if (!parsed.success) return undefined;
  const { errorCode: code, reason, message } = parsed.data;
  const model = ErrorModelSchema.safeParse(data);
  const size = SizeRefusalSchema.safeParse(data);
  const running = TestRunRunningErrorSchema.safeParse(data);
  const invalid = AnswersInvalidErrorSchema.safeParse(data);
  return {
    code,
    reason,
    bodyMessage: Array.isArray(message) ? message.join('; ') : message,
    ...(model.success && { model: model.data.model }),
    ...(size.success && { limitMb: size.data.limitMb }),
    ...(size.success &&
      'fileName' in size.data && { fileName: size.data.fileName }),
    ...(running.success && {
      testRun: { id: running.data.threadId, title: running.data.threadTitle },
    }),
    ...(invalid.success && { violations: invalid.data.violations }),
  };
}

/** Only fields needed to explain a refusal cross the desktop bridge. */
const ThreadRefusalSchema = z.object({
  code: ApiErrorSchema.shape.errorCode.unwrap(),
  reason: ApiErrorSchema.shape.reason,
  model: ErrorModelSchema.shape.model.optional(),
  limitMb: FileTooLargeErrorSchema.shape.limitMb.optional(),
  fileName: ImportFileTooLargeErrorSchema.shape.fileName.optional(),
  violations: AnswersInvalidErrorSchema.shape.violations.optional(),
  testRun: z
    .object({
      id: TestRunRunningErrorSchema.shape.threadId,
      title: TestRunRunningErrorSchema.shape.threadTitle,
    })
    .optional(),
});

export type ThreadRefusal = z.infer<typeof ThreadRefusalSchema>;

export function threadRefusal(error: unknown): ThreadRefusal | undefined {
  return ThreadRefusalSchema.safeParse(error).data;
}
