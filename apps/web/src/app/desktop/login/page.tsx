import { DesktopLoginQuerySchema } from '@overture-os/contracts';

import { DesktopLogin } from '@/features/auth/desktop-login';
import { LoginLayout } from '@/features/auth/login-layout';

type DesktopQuery = Pick<PageProps<'/desktop/login'>, 'searchParams'>;

export default function DesktopLoginPage({ searchParams }: DesktopQuery) {
  return (
    <LoginLayout heading="desktop.heading">
      <DesktopLoginFromQuery searchParams={searchParams} />
    </LoginLayout>
  );
}

async function DesktopLoginFromQuery({ searchParams }: DesktopQuery) {
  const query = await searchParams;

  const port =
    typeof query.port === 'string' && /^\d+$/.test(query.port)
      ? Number(query.port)
      : undefined;

  const request = DesktopLoginQuerySchema.safeParse({ ...query, port });
  return <DesktopLogin request={request.data ?? null} />;
}
