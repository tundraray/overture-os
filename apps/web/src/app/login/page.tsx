import { LoginForm } from '@/features/auth/login-form';
import { LoginLayout } from '@/features/auth/login-layout';

type LoginQuery = PageProps<'/login'>['searchParams'];

const firstOf = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

/** uxrd Screen 1: a page of its own, outside the (chat) shell. */
export default function LoginPage({ searchParams }: PageProps<'/login'>) {
  return (
    <LoginLayout heading="heading">
      <LoginFormFromQuery searchParams={searchParams} />
    </LoginLayout>
  );
}

async function LoginFormFromQuery({
  searchParams,
}: {
  searchParams: LoginQuery;
}) {
  const query = await searchParams;
  return (
    <LoginForm
      reason={firstOf(query.reason)}
      error={firstOf(query.error)}
      provider={firstOf(query.provider)}
      next={firstOf(query.next)}
    />
  );
}
