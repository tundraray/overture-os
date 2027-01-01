import { net, type Session } from 'electron';

const PROGRESS_INTERVAL_MS = 200;

/**
 * Sends a request with a file. `net.request`, not `fetch`: only it tells how much of the body has left the computer.
 * The answer to an upload is a short JSON, so it is read whole.
 */
export async function sendUpload(
  api: Session,
  upload: Request,
  {
    headers,
    signal,
    onProgress,
  }: {
    headers: Headers;
    signal: AbortSignal;
    onProgress: (percent: number) => void;
  },
): Promise<Response> {
  const body = Buffer.from(await upload.arrayBuffer());
  signal.throwIfAborted();

  const request = net.request({
    session: api,
    url: upload.url,
    method: upload.method,
    redirect: 'error',
    credentials: 'include',
  });

  for (const [name, value] of headers) request.setHeader(name, value);
  const abort = () => request.abort();
  signal.addEventListener('abort', abort);
  let shown = 0;

  const timer = setInterval(() => {
    const { started, current, total } = request.getUploadProgress();
    const percent = started ? Math.floor((current / total) * 100) : 0;
    if (percent <= shown) return;

    shown = percent;
    onProgress(percent);
  }, PROGRESS_INTERVAL_MS);

  try {
    return await new Promise((resolve, reject) => {
      request.on('error', reject);
      request.on('abort', () => reject(signal.reason));

      request.on('response', (answer) => {
        const chunks: Buffer[] = [];
        answer.on('data', (chunk) => chunks.push(chunk));
        answer.on('error', reject);
        answer.on('aborted', () => reject(new Error('The answer was cut off')));

        answer.on('end', () => {
          const answered = new Headers();

          for (const [name, value] of Object.entries(answer.headers)) {
            for (const item of [value].flat()) answered.append(name, item);
          }

          resolve(
            new Response(Buffer.concat(chunks), {
              status: answer.statusCode,
              statusText: answer.statusMessage,
              headers: answered,
            }),
          );
        });
      });

      request.end(body);
    });
  } finally {
    clearInterval(timer);
    signal.removeEventListener('abort', abort);
  }
}
