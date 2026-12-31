import type { FileSummary } from '@overture-os/contracts';

/**
 * What a provider kind takes in one call:
 * the image formats, the largest image and the bytes of all images and PDFs together. Sizes count the base64 the
 * request carries, not the raw bytes. Whether a PDF goes is the model's mark, not the kind's.
 */
export interface FileThresholds {
  readonly imageTypes: readonly string[];
  readonly maxImageBytes: number;
  readonly maxCallBytes: number;
}

/** Why the model gets a file's line without its bytes. */
export type WithheldReason =
  | 'no_vision'
  | 'pdf_not_accepted'
  | 'image_format_not_accepted'
  | 'too_large'
  | 'not_readable';

/** How the model gets one attachment: bytes next to its line, its line with `read_file`, or its line with a reason. */
export type FileDelivery =
  | { readonly kind: 'bytes' }
  | { readonly kind: 'read_file' }
  | { readonly kind: 'withheld'; readonly reason: WithheldReason };

/** The size of `bytes` raw bytes in base64, as the request carries them. */
export function base64Size(bytes: number): number {
  return 4 * Math.ceil(bytes / 3);
}

/** What the rule asks of the call's model: its vision and PDF marks and the thresholds of its provider's kind. */
export interface FileModel {
  readonly vision: boolean;
  readonly pdf: boolean;
  readonly limits: FileThresholds;
}

/** The delivery of one file by its kind, the model's marks and the provider's thresholds, the call total aside. */
function deliveryByKind(file: FileSummary, model: FileModel): FileDelivery {
  const { vision, pdf, limits } = model;

  switch (file.kind) {
    case 'text':
      return { kind: 'read_file' };
    case 'other':
      return { kind: 'withheld', reason: 'not_readable' };
    case 'pdf':
      return pdf
        ? { kind: 'bytes' }
        : { kind: 'withheld', reason: 'pdf_not_accepted' };
    case 'image':
      if (!vision) return { kind: 'withheld', reason: 'no_vision' };
      if (!limits.imageTypes.includes(file.mediaType)) {
        return { kind: 'withheld', reason: 'image_format_not_accepted' };
      }

      return base64Size(file.size) > limits.maxImageBytes
        ? { kind: 'withheld', reason: 'too_large' }
        : { kind: 'bytes' };
  }
}

/**
 * The rule of kind: how the model gets each attachment of a call, `files` in message order, oldest
 * first. Images and PDFs the rule lets through take bytes from the newest message back while the call total lasts;
 * an older one past it is withheld as too large.
 */
export function fileDeliveries(
  files: readonly FileSummary[],
  model: FileModel,
): FileDelivery[] {
  const decided = files.map((file) => ({
    size: base64Size(file.size),
    delivery: deliveryByKind(file, model),
  }));

  let left = model.limits.maxCallBytes;

  for (const one of [...decided].reverse()) {
    if (one.delivery.kind !== 'bytes') continue;
    if (one.size > left) {
      one.delivery = { kind: 'withheld', reason: 'too_large' };
    } else {
      left -= one.size;
    }
  }

  return decided.map((one) => one.delivery);
}

const REASON_TEXT: Readonly<Record<WithheldReason, string>> = {
  no_vision: 'this model does not see images',
  pdf_not_accepted: 'this model does not read PDF',
  image_format_not_accepted: 'the provider does not accept this image format',
  too_large: 'larger than the provider accepts',
  not_readable: 'the file cannot be read',
};

/** How the model gets the file, in the words of its line. */
function deliveryText(delivery: FileDelivery): string {
  if (delivery.kind === 'bytes') return 'its content follows';
  if (delivery.kind === 'read_file') return 'read its text with read_file';

  return `not shown: ${REASON_TEXT[delivery.reason]}`;
}

/** The line the model reads about an attachment: id, name, kind, size and how it gets the file. */
export function fileLine(file: FileSummary, delivery: FileDelivery): string {
  const how = deliveryText(delivery);

  return `[File ${file.id} ${JSON.stringify(file.name)}, ${file.kind}, ${file.size} bytes: ${how}]`;
}
