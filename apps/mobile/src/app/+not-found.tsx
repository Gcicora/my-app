import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { EmptyState, Screen } from '@/components/ui';

export default function NotFoundScreen(): React.JSX.Element {
  const router = useRouter();
  const { t } = useTranslation();
  return (
    <Screen>
      <EmptyState
        title={t('errors.notFound')}
        body={t('errors.screenNotFound')}
        glyph="⊘"
        action={{ label: t('common.back'), onPress: () => router.replace('/') }}
      />
    </Screen>
  );
}
