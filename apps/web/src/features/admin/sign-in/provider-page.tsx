'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useState, type ReactNode } from 'react';

import { adminPath, isApiRequestError } from '@overture-os/client';
import {
  IdentityErrorCode,
  PROVIDER_NAME_MAX_LENGTH,
  type ProviderView,
  type UpdateProviderBody,
} from '@overture-os/contracts';
import {
  AdminForm,
  AdminTextField,
  CAPTION,
  cn,
  PageHeader,
  providerRules,
  StateBadge,
  useAdminTitles,
} from '@overture-os/ui';

import { CopyValue } from '@/components/copy-value';
import { SecretField } from '@/components/secret-field';
import { adminApi } from '@/features/admin/admin-api';
import { useResource } from '@/hooks/use-resource';
import { RecordPage } from '../record-page';

import {
  GoogleWarning,
  PROVIDER_TYPE_LABEL,
  ProviderEnabledSwitch,
} from './providers-table';

/** The standard OAuth/OIDC field names, the same in every language. */
const STANDARD_LABEL = {
  issuer: 'Issuer',
  clientId: 'Client ID',
  clientSecret: 'Client secret',
  scopes: 'Scopes',
} as const;

type ProviderValues = {
  name: string;
  /** Only an `oidc` provider shows the field. */
  issuer: string;
  clientId: string;
  /** The replacement of the client secret; `undefined` while there is none. */
  clientSecret: string | undefined;
};

const valuesOf = ({ name, options }: ProviderView): ProviderValues => ({
  name,
  issuer: options.issuer ?? '',
  clientId: options.clientId ?? '',
  clientSecret: undefined,
});

/**
 * The `PATCH` body: empty fields and a secret without a replacement stay out of it, so a save never clears a
 * stored value and the stored secret is never sent back.
 */
function updateBodyOf(
  type: ProviderView['type'],
  { name, issuer, clientId, clientSecret }: ProviderValues,
): UpdateProviderBody {
  const options: NonNullable<UpdateProviderBody['options']> = {};
  if (type === 'oidc' && issuer.trim() !== '') options.issuer = issuer.trim();
  if (clientId.trim() !== '') options.clientId = clientId.trim();
  if (clientSecret !== undefined && clientSecret !== '') {
    options.clientSecret = clientSecret;
  }

  return Object.keys(options).length === 0
    ? { name: name.trim() }
    : { name: name.trim(), options };
}

const isPublicUrlRequired = (error: unknown): boolean =>
  isApiRequestError(error) &&
  error.code === IdentityErrorCode.PUBLIC_URL_REQUIRED;

/**
 * A provider's page: the switch, the button's name, the settings of the provider's type with the client secret as a
 * `SecretField`, and the values to copy into the app at the provider.
 */
export function ProviderPage({ id }: { id: string }) {
  const titles = useAdminTitles();
  const t = useTranslations('admin.signIn');
  const tErrors = useTranslations('errors.admin.code');
  const router = useRouter();

  const provider = useResource(
    () => adminApi.providers.get(id),
    `provider:${id}`,
  );

  /** Counts the saved settings: each one gives the switch a fresh start, without the refusal of an older enable. */
  const [saves, setSaves] = useState(0);

  return (
    <RecordPage
      section="sign-in"
      record={provider}
      // the provider's data are built from the public address, which cannot be derived here.
      loadFailed={
        isPublicUrlRequired(provider.error)
          ? tErrors('PUBLIC_URL_REQUIRED')
          : t('provider.loadFailed')
      }
    >
      {(data) => {
        const isOidc = data.type === 'oidc';

        return (
          <>
            <PageHeader
              area={titles.panel}
              title={data.name}
              parents={[titles.parent('sign-in')]}
              badge={
                <StateBadge state={data.enabled ? 'ok' : 'off'}>
                  {data.enabled ? t('enabled') : t('disabled')}
                </StateBadge>
              }
            />
            <div className="flex flex-col gap-6 text-ui">
              <ProviderEnabledSwitch
                key={saves}
                provider={data}
                inTable={false}
                onChanged={provider.reload}
              />
              {data.type === 'google' && <GoogleWarning />}

              <AdminForm
                variant="page"
                initialValues={valuesOf(data)}
                validate={({ name, issuer }) =>
                  providerRules({
                    name,
                    issuer: isOidc && issuer.trim() !== '' ? issuer : undefined,
                  })
                }
                onSubmit={async (values) => {
                  await adminApi.providers.update(
                    id,
                    updateBodyOf(data.type, values),
                  );
                }}
                submitLabel={t('provider.save')}
                onSaved={() => {
                  setSaves((count) => count + 1);
                  provider.reload();
                }}
                onCancel={() => router.push(adminPath('sign-in'))}
                secretFields={['clientSecret']}
                logEvent="admin: provider save"
              >
                {(form) => (
                  <>
                    <ReadOnlyValue label={t('type')}>
                      {PROVIDER_TYPE_LABEL[data.type]}
                    </ReadOnlyValue>
                    <AdminTextField
                      {...form.field('name')}
                      label={t('name')}
                      hint={t('nameHint', { name: form.values.name.trim() })}
                      maxLength={PROVIDER_NAME_MAX_LENGTH}
                      value={form.values.name}
                      onChange={(value) => form.set('name', value)}
                    />
                    <Group title={t('provider.settings')}>
                      {isOidc && (
                        <AdminTextField
                          {...form.field('issuer')}
                          label={STANDARD_LABEL.issuer}
                          mono
                          type="url"
                          inputMode="url"
                          value={form.values.issuer}
                          onChange={(value) => form.set('issuer', value)}
                        />
                      )}
                      <AdminTextField
                        {...form.field('clientId')}
                        label={STANDARD_LABEL.clientId}
                        mono
                        value={form.values.clientId}
                        onChange={(value) => form.set('clientId', value)}
                      />
                      <SecretField
                        {...form.field('clientSecret')}
                        label={STANDARD_LABEL.clientSecret}
                        isSet={data.options.clientSecretSet}
                        value={form.values.clientSecret}
                        onChange={(value) => form.set('clientSecret', value)}
                      />
                    </Group>
                  </>
                )}
              </AdminForm>

              <Group
                title={t('provider.providerData')}
                hint={t('provider.providerDataHint')}
              >
                <CopyValue
                  label={t('provider.redirectUri')}
                  value={data.providerData.redirectUri}
                />
                {isOidc && (
                  <CopyValue
                    label={STANDARD_LABEL.scopes}
                    value={data.providerData.scopes}
                  />
                )}
              </Group>
            </div>
          </>
        );
      }}
    </RecordPage>
  );
}

/** settings-form, a group: a Heading over its fields. */
function Group({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4 pt-2">
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="text-heading font-semibold">
          {title}
        </h2>
        {hint !== undefined && (
          <p className={cn(CAPTION, 'text-muted-foreground')}>{hint}</p>
        )}
      </div>
      {children}
    </section>
  );
}

/** "Type" never changes: a label over plain text, no input. */
function ReadOnlyValue({
  label,
  children,
}: {
  label: string;
  children: string;
}) {
  const labelId = useId();
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="flex flex-col gap-1.5"
    >
      <div id={labelId} className="text-ui font-medium text-foreground">
        {label}
      </div>
      <p className="text-ui text-foreground">{children}</p>
    </div>
  );
}
