import { beforeEach, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@/i18n';
import { PhotoSlots } from '@/components/PhotoSlots';
import { shrinkPicture } from '@/lib/photos';
import { fileOf } from '@/test/files';
import { renderPage } from '@/test/renderPage';

vi.mock('@/lib/photos', async (original) => ({
  ...(await original<typeof import('@/lib/photos')>()),
  shrinkPicture: vi.fn(async () => 'data:image/jpeg;base64,AAAA'),
}));

const save = vi.fn(async (_slot: number, _content: string | null) => undefined);

beforeEach(() => {
  vi.clearAllMocks();
});

it('takes no photo larger than the firm allows, and says so until one is', async () => {
  const user = userEvent.setup();
  renderPage(
    <PhotoSlots
      place="productPhotos"
      queryKey={['photos', 'p1']}
      load={async () => [null, null, null]}
      save={save}
      canEdit
    />,
  );
  await screen.findByText('Photo 2');
  expect(screen.getByText('Up to 20 MB')).toBeTruthy();

  const second = document.querySelectorAll<HTMLInputElement>('input[type=file]')[1]!;
  await user.upload(second, fileOf('shelf.jpg', 24, 'image/jpeg'));
  const refusal = 'shelf.jpg is 24 MB. The largest file allowed here is 20 MB.';
  expect(screen.getByText(refusal)).toBeTruthy();
  expect(shrinkPicture).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();

  await user.upload(second, fileOf('shelf.jpg', 8, 'image/jpeg'));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(2, 'data:image/jpeg;base64,AAAA'),
  );
  expect(screen.queryByText(refusal)).toBeNull();
});
