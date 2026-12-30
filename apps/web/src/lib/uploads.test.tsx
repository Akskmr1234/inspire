import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import '@/i18n';
import i18n from '@/i18n';
import { readUploadSize, uploadLimit, useUploadLimit } from '@/lib/uploads';
import { UPLOAD_PLACES, useSettings, type UploadPlace } from '@/stores/settings';
import { fileOf } from '@/test/files';

const limitOn = (place: UploadPlace) =>
  renderHook(() => useUploadLimit(place)).result.current;

afterEach(async () => {
  cleanup();
  useSettings.setState({ maxUploadSize: 20, maxUploadSizeFor: { importFiles: 100 } });
  await i18n.changeLanguage('en');
});

describe('how large a file may be', () => {
  it('is the same for every module, but for a firm’s whole books', () => {
    const settings = useSettings.getState();

    expect(UPLOAD_PLACES.map((place) => [place, uploadLimit(settings, place)])).toEqual([
      ['productPhotos', 20],
      ['partyPhotos', 20],
      ['returnPhotos', 20],
      ['logos', 20],
      ['countSheets', 20],
      ['importFiles', 100],
    ]);
  });

  it('is what the firm chose for the purpose, and otherwise for every module', () => {
    useSettings.setState({ maxUploadSize: 5, maxUploadSizeFor: { logos: 1.5 } });

    expect(limitOn('logos').note).toBe('Up to 1.5 MB');
    expect(limitOn('importFiles').note).toBe('Up to 5 MB');
  });

  it('takes a file of just that size, and says how large one over it is', () => {
    const { refusal } = limitOn('productPhotos');

    expect(refusal(fileOf('fits.jpg', 20, 'image/jpeg'))).toBeNull();
    expect(refusal(fileOf('over.jpg', 20.001, 'image/jpeg'))).toBe(
      'over.jpg is 20.1 MB. The largest file allowed here is 20 MB.',
    );
  });

  it('is said in Arabic too', async () => {
    await i18n.changeLanguage('ar');

    const { note, refusal } = limitOn('productPhotos');
    expect(note).toBe('حتى 20 ميغابايت');
    expect(refusal(fileOf('صورة.jpg', 30, 'image/jpeg'))).toContain('صورة.jpg');
  });
});

it('reads a size to a tenth of a megabyte, within what a firm can choose', () => {
  expect(['0.5', '2.34', '20', '500'].map(readUploadSize)).toEqual([0.5, 2.3, 20, 500]);
  expect(['', '.', '0', '0.4', '500.1', '1.2.3'].map(readUploadSize)).toEqual(
    Array.from({ length: 6 }, () => null),
  );
});
