import { useTranslation } from 'react-i18next';
import { useSettings, type AppSettings, type UploadPlace } from '@/stores/settings';

/*
  How large a file may be. A firm chooses it in Settings › General, once for every module
  and, where it likes, otherwise for one purpose.

  It is the file a person picks that is measured. A picture is made smaller before it is
  sent, and the server keeps none over about half a megabyte whatever a firm has chosen,
  which is why no firm can choose less than that.
*/

/** The least and the most a firm can choose, in megabytes. */
export const LEAST_UPLOAD = 0.5;
export const MOST_UPLOAD = 500;

const MEGABYTE = 1024 * 1024;

/** The largest file somebody may choose for a purpose, in megabytes. */
export function uploadLimit(
  settings: Pick<AppSettings, 'maxUploadSize' | 'maxUploadSizeFor'>,
  place: UploadPlace,
): number {
  return settings.maxUploadSizeFor[place] ?? settings.maxUploadSize;
}

/** A size as somebody typed it, to a tenth of a megabyte; null where it is none to choose. */
export function readUploadSize(text: string): number | null {
  const size = Math.round(Number(text) * 10) / 10;

  return size >= LEAST_UPLOAD && size <= MOST_UPLOAD ? size : null;
}

/** What a screen that asks for a file says and does about its size. */
export interface UploadLimit {
  /** How large it may be, to say beside the button. */
  readonly note: string;
  /** Why a file is not taken, or null for one that is small enough. */
  readonly refusal: (file: File) => string | null;
}

/** The firm's limit on the files chosen for a purpose. */
export function useUploadLimit(place: UploadPlace): UploadLimit {
  const { t } = useTranslation();
  const limit = useSettings((state) => uploadLimit(state, place));

  return {
    note: t('uploads.upTo', { size: limit }),
    refusal: (file) =>
      file.size <= limit * MEGABYTE
        ? null
        : t('uploads.tooLarge', {
            name: file.name,
            // Rounded up: a file just over never reads as the size it is meant to be under.
            size: Math.ceil((file.size / MEGABYTE) * 10) / 10,
            limit,
          }),
  };
}
