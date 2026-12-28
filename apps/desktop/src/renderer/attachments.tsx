import {
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type RefObject,
} from 'react';
import {
  FilePanelContext,
  FileTarget,
  useFileImage,
  useDownloadFile,
} from './conversation-files';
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
  FeedImage,
  MessageAttachments as AttachmentList,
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
  const { src, failed } = useFileImage(file);
  const panel = useContext(FilePanelContext);
  return (
    <FeedImage
      size={size}
      file={file}
      src={src}
      download={download}
      error={failed ? 'imageFailed' : undefined}
      onOpen={
        panel
          ? (opener) =>
              panel.open(
                {
                  kind: 'file',
                  fileId: file.id,
                  threadId: panel.threadId,
                  name: file.name,
                },
                opener,
              )
          : undefined
      }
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
  const download = useDownloadFile();
  return (
    <AttachmentList
      files={files}
      renderImage={(file) => (
        <AttachmentImage file={file} size={size} download={download} />
      )}
      renderFile={(file, props) => <FileTarget {...props} file={file} />}
    />
  );
}
