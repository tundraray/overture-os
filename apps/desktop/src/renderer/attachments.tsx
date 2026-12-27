import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from 'react';
import { useTranslations } from 'use-intl';
import type { FileSummary } from '@overture-os/contracts';
import {
  selectAttachments,
  summariesOf,
  type ComposerAttachment,
  type ComposerFileState,
  type FileRefusal,
} from '@overture-os/client';
import {
  AttachmentLines,
  AttachmentRow,
  ComposerAddMenu,
  FeedImage,
  FileDownload,
  MessageAttachments as AttachmentList,
  useObjectUrl,
} from '@overture-os/ui';

export function useAttachments(
  maxFileMb: number,
  field: RefObject<HTMLTextAreaElement | null>,
  sending: boolean,
) {
  const [files, setFiles] = useState<ComposerAttachment[]>([]);
  const [refusal, setRefusal] = useState<FileRefusal>();
  const reading = useRef(new Set<string>());

  useLayoutEffect(() => {
    const pending = reading.current;
    return () => pending.clear();
  }, []);

  async function upload({ key, file }: ComposerAttachment) {
    reading.current.add(key);
    let result: ComposerFileState;
    try {
      const bytes = await file.arrayBuffer();
      if (!reading.current.delete(key)) return;
      const summary = await window.desktop.uploadFile({
        name: file.name,
        type: file.type,
        bytes,
      });
      result = { status: 'uploaded', summary };
    } catch (error) {
      reading.current.delete(key);
      result = { status: 'failed', error };
    }
    setFiles((current) =>
      current.map((tile) =>
        tile.key === key ? { key, file, ...result } : tile,
      ),
    );
  }

  function attach(selected: readonly File[]) {
    if (sending || selected.length === 0) return;
    const { accepted, refusal } = selectAttachments(selected, maxFileMb);
    setRefusal(refusal ?? undefined);
    const tiles = accepted.map<ComposerAttachment>((file) => ({
      key: crypto.randomUUID(),
      file,
      status: 'uploading',
      progress: null,
    }));
    setFiles((current) => [...current, ...tiles]);
    for (const tile of tiles) void upload(tile);
    field.current?.focus();
  }

  const fileIds = summariesOf(files).map((file) => file.id);
  return {
    attach,
    fileIds,
    blocked: fileIds.length !== files.length,
    uploadFailed: files.some((file) => file.status === 'failed'),
    clear() {
      reading.current.clear();
      setFiles([]);
      setRefusal(undefined);
    },
    actions: (
      <ComposerAddMenu
        maxFileMb={maxFileMb}
        attach={attach}
        field={() => field.current}
        disabled={sending}
      />
    ),
    row: (
      <AttachmentRow
        files={files}
        className="order-2"
        disabled={sending}
        removeFile={(key) => {
          reading.current.delete(key);
          setFiles((current) => current.filter((tile) => tile.key !== key));
        }}
        focusField={() => field.current?.focus()}
      />
    ),
    lines: <AttachmentLines files={files} refusal={refusal} />,
  };
}

type ImageSize = ComponentProps<typeof FeedImage>['size'];

function AttachmentImage({
  file,
  size,
  download,
}: {
  file: FileSummary;
  size: ImageSize;
  download: (file: FileSummary) => void;
}) {
  const [image, setImage] = useState<Blob | null>();
  const src = useObjectUrl(image ?? undefined);
  useEffect(() => {
    let active = true;
    window.desktop.readFile(file.id).then(
      (bytes) => {
        if (active) setImage(new Blob([bytes], { type: file.mediaType }));
      },
      () => {
        if (active) setImage(null);
      },
    );
    return () => {
      active = false;
    };
  }, [file.id, file.mediaType]);
  return (
    <FeedImage
      size={size}
      file={file}
      src={src}
      download={download}
      error={image === null ? 'imageFailed' : undefined}
    />
  );
}

export function MessageAttachments({
  files,
  size,
}: {
  files: readonly FileSummary[];
  size: ImageSize;
}) {
  const t = useTranslations('chat.files');
  const [failedFile, setFailedFile] = useState<string>();

  function download({ id, name }: FileSummary) {
    setFailedFile(undefined);
    window.desktop.saveFile(id).catch(() => setFailedFile(name));
  }

  return (
    <>
      <AttachmentList
        files={files}
        renderImage={(file) => (
          <AttachmentImage file={file} size={size} download={download} />
        )}
        renderFile={(file, props) => (
          <FileDownload {...props} file={file} download={download} />
        )}
      />
      {failedFile && (
        <span role="alert" className="text-caption text-destructive">
          {t('downloadFailed', { name: failedFile })}
        </span>
      )}
    </>
  );
}
