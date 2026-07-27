/**
 * Photo capture and extraction.
 *
 * Pipeline: capture or pick → confirm the image → compress and resize → send to
 * the secure backend → route to the confirmation screen.
 *
 * Privacy handling, which is the point of this screen:
 *  - The image is resized and re-encoded before upload, which also strips EXIF
 *    (and therefore GPS) metadata as a side effect of re-encoding.
 *  - The local temporary file is deleted as soon as the upload completes,
 *    regardless of the outcome.
 *  - Nothing is written to permanent storage unless the user explicitly saves.
 */

import { useState } from 'react';
import { Image } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as FileSystem from 'expo-file-system';
import { LIMITS } from '@borderworth/config';
import { hasValue, type VisionExtraction } from '@borderworth/shared';
import { useTheme } from '@/theme/ThemeProvider';
import {
  AppText,
  Button,
  Card,
  LoadingState,
  Notice,
  OptionPicker,
  Screen,
} from '@/components/ui';
import { useProviders } from '@/hooks/use-providers';
import { useExtractionStore } from '@/state/extraction-store';

type Hint = 'product' | 'shelf_label' | 'price_tag' | 'sale_sign' | 'unknown';
type Stage = 'choose' | 'confirm-image' | 'processing';

export default function PhotoScreen(): React.JSX.Element {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const providers = useProviders();
  const setExtraction = useExtractionStore((state) => state.setExtraction);

  const [stage, setStage] = useState<Stage>('choose');
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [hint, setHint] = useState<Hint>('shelf_label');
  const [error, setError] = useState<string | null>(null);

  async function capture(source: 'camera' | 'library'): Promise<void> {
    setError(null);

    const permission =
      source === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      setError(
        source === 'camera' ? t('photo.permissionBody') : t('photo.libraryPermissionBody'),
      );
      return;
    }

    const result =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync({ quality: 0.9, exif: false })
        : await ImagePicker.launchImageLibraryAsync({
            quality: 0.9,
            exif: false,
            mediaTypes: ['images'],
          });

    if (result.canceled || result.assets.length === 0) return;
    setImageUri(result.assets[0].uri);
    setStage('confirm-image');
  }

  async function process(): Promise<void> {
    if (!imageUri) return;
    setStage('processing');
    setError(null);

    let compressedUri: string | null = null;
    try {
      // Resize + re-encode. Beyond cutting upload size, re-encoding drops all
      // EXIF metadata, so no GPS coordinates leave the device.
      const context = ImageManipulator.ImageManipulator.manipulate(imageUri);
      context.resize({ width: LIMITS.maxImageEdgePx });
      const rendered = await context.renderAsync();
      const compressed = await rendered.saveAsync({
        compress: LIMITS.imageCompressionQuality,
        format: ImageManipulator.SaveFormat.JPEG,
        base64: true,
      });
      compressedUri = compressed.uri;

      if (!compressed.base64) {
        setError(t('photo.error.malformedResponse', { fields: 'image' }));
        setStage('confirm-image');
        return;
      }

      const result = await providers.vision.extractProduct({
        imageBase64: compressed.base64,
        mimeType: 'image/jpeg',
        hint,
      });

      if (!hasValue(result)) {
        setError(
          result.status === 'unsupported'
            ? t('photo.notConfiguredBody')
            : t(`photo.${result.reason.code.replace('vision.', '')}`, {
                ...result.reason.params,
                defaultValue: t('errors.genericBody'),
              }),
        );
        setStage('confirm-image');
        return;
      }

      setExtraction(result.value as VisionExtraction, result.meta.isDemoData);
      router.replace('/scan/confirm');
    } catch {
      setError(t('errors.genericBody'));
      setStage('confirm-image');
    } finally {
      // Delete both the original pick and the compressed copy. This runs on
      // every path, including failures — a failed extraction must not leave an
      // image lying around.
      await Promise.all([
        deleteTempFile(imageUri),
        compressedUri ? deleteTempFile(compressedUri) : Promise.resolve(),
      ]);
    }
  }

  return (
    <Screen>
      <AppText variant="title2" weight="bold" accessibilityRole="header">
        {t('photo.title')}
      </AppText>

      {error ? <Notice body={error} tone="warning" /> : null}

      {stage === 'processing' ? (
        <LoadingState label={t('photo.processing')} />
      ) : stage === 'confirm-image' && imageUri ? (
        <>
          <Card style={{ gap: theme.spacing.md }}>
            <AppText variant="callout" weight="semibold">
              {t('photo.cropTitle')}
            </AppText>
            <AppText variant="footnote" color={theme.colors.textSecondary}>
              {t('photo.cropInstruction')}
            </AppText>
            <Image
              source={{ uri: imageUri }}
              accessibilityLabel={t('photo.cropTitle')}
              style={{
                width: '100%',
                height: 280,
                borderRadius: theme.radius.md,
                backgroundColor: theme.colors.surfaceSunken,
              }}
              resizeMode="contain"
            />
            <OptionPicker
              label={t('photo.hintLabel')}
              value={hint}
              options={(
                ['shelf_label', 'price_tag', 'product', 'sale_sign', 'unknown'] as const
              ).map((value) => ({ value, label: t(`photo.hint.${value}`) }))}
              onChange={setHint}
            />
          </Card>

          <Button label={t('photo.usePhoto')} onPress={() => void process()} size="large" />
          <Button
            label={t('photo.retake')}
            onPress={() => {
              setStage('choose');
              setImageUri(null);
            }}
            variant="secondary"
          />
        </>
      ) : (
        <>
          <AppText variant="footnote" color={theme.colors.textSecondary}>
            {t('photo.instruction')}
          </AppText>
          <Button
            testID="button-take-picture"
            label={t('photo.takePicture')}
            onPress={() => void capture('camera')}
            size="large"
          />
          <Button
            label={t('photo.chooseFromLibrary')}
            onPress={() => void capture('library')}
            variant="secondary"
          />
          <Notice body={t('photo.imageDeleted')} tone="info" />
        </>
      )}

      <Button
        label={t('scan.enterManually')}
        onPress={() => router.replace('/scan/manual')}
        variant="ghost"
      />
    </Screen>
  );
}

/** Best-effort temp-file removal. Never surfaces an error to the user. */
async function deleteTempFile(uri: string): Promise<void> {
  try {
    const file = new FileSystem.File(uri);
    if (file.exists) file.delete();
  } catch {
    // The OS clears its own cache directory; nothing more to do here.
  }
}
